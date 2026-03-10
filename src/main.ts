/**
 * Main Entry Point - Ultimate Bulk Email Engine
 * 
 * Architecture:
 * - SMTPManager: Rotation + Health Score + Cooldown
 * - BatchService: Stream + Backpressure (pause at queue > 2000)
 * - EmailRepo: better-sqlite3 iterate() for memory efficiency
 * - Worker: Process queue with retries + metrics
 * - Tracking: Pixel + Link wrapping + Webhooks
 * - GracefulShutdown: Clean exit with timeout
 */

import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';

import { config } from './config';
import { initDatabase, runMigrations } from './database/connection';
import { EmailRepo } from './database/repositories/EmailRepo';
import { SMTPManager } from './services/SMTPManagerFinal';
import { BatchService } from './services/BatchService';
import { TrackingService } from './services/TrackingServiceFinal';
import { processEmailJob, gracefulShutdown as workerShutdown } from './queue/email.processor';
import { setupGracefulShutdown } from './utils/shutdown';
import { logger, createRequestLogger } from './utils/logger';
import { getMetrics } from './utils/metrics';

// ============================================
// Initialize Services
// ============================================

const app = express();
const redis = new Redis({
  host: config.redis.host,
  port: config.redis.port,
  password: config.redis.password,
  db: config.redis.db,
  maxRetriesPerRequest: null,
});

// Initialize database
initDatabase();
runMigrations();

const db = initDatabase();
const emailRepo = new EmailRepo(db);

// Initialize SMTP Manager
const smtpManager = new SMTPManager(config.smtp.servers);

// Initialize Queue
const emailQueue = new Queue('email-sending', {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 2000,
    },
    removeOnComplete: { count: 1000 },
    removeOnFail: { count: 5000 },
  },
});

// Initialize Batch Service
const batchService = new BatchService(db, emailQueue);

// Initialize Tracking
const trackingService = new TrackingService(config.tracking.trackingDomain);

// ============================================
// Worker Setup
// ============================================

const worker = new Worker('email-sending', processEmailJob, {
  connection: redis,
  concurrency: 10,
  limiter: {
    max: config.email.emailsPerMinute,
    duration: 60000,
  },
});

worker.on('completed', (job, result) => {
  logger.debug(`Job ${job.id} completed: ${result.messageId}`);
});

worker.on('failed', (job, error) => {
  logger.error(`Job ${job?.id} failed:`, error);
});

// ============================================
// Express Middleware
// ============================================

app.use(helmet());
app.use(cors());
app.use(compression());
app.use(rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 100,
}));
app.use(express.json({ limit: '10mb' }));
app.use(createRequestLogger());

// ============================================
// Routes
// ============================================

// Health Check
app.get('/health', async (req, res) => {
  const smtpStats = smtpManager.getStats();
  const queueStats = await emailQueue.getJobCounts('wait', 'active', 'completed', 'failed');
  
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    smtp: smtpStats,
    queue: queueStats,
    memory: process.memoryUsage(),
  });
});

// Metrics
app.get('/metrics', async (req, res) => {
  res.set('Content-Type', 'text/plain');
  res.send(await getMetrics());
});

// Create Campaign + Stream to Queue
app.post('/api/campaigns', async (req, res) => {
  try {
    const { name, subject, html, recipients, from } = req.body;

    // Create campaign
    const campaignId = `campaign-${Date.now()}`;
    db.prepare(`
      INSERT INTO campaigns (id, name, subject, total_emails, from_email, from_name, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'processing', datetime('now'))
    `).run(campaignId, name, subject, recipients.length, from.email, from.name || '');

    // Process HTML with tracking
    const trackedHtml = trackingService.processEmail(html, campaignId);

    // Bulk insert emails
    emailRepo.createManyBulk(campaignId, recipients, subject, {
      html: trackedHtml,
      from,
    });

    // Stream to queue with backpressure
    const { totalQueued, durationMs } = await batchService.streamToQueue(campaignId, {
      batchSize: 1000,
      highWaterMark: 2000,  // Pause if queue > 2000
      lowWaterMark: 1000,   // Resume when < 1000
      pauseMs: 1000,
      onProgress: (progress) => {
        logger.info(`Progress: ${progress.totalQueued} queued, ${progress.memoryUsageMB}MB RAM`);
      },
    });

    res.json({
      success: true,
      campaignId,
      totalQueued,
      durationMs,
      message: 'Campaign created and queued',
    });
  } catch (error) {
    logger.error('Failed to create campaign:', error);
    res.status(500).json({ error: 'Failed to create campaign' });
  }
});

// Get Campaign Stats
app.get('/api/campaigns/:id/stats', (req, res) => {
  const stats = trackingService.getCampaignStats(req.params.id);
  res.json(stats);
});

// Tracking Pixel
app.get('/track/open/:emailId', async (req, res) => {
  try {
    const { emailId } = req.params;
    const email = emailRepo.findById(emailId);
    
    if (email) {
      trackingService.recordEvent({
        emailId,
        campaignId: email.campaignId,
        type: 'open',
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }

    // Return 1x1 transparent GIF
    const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
    res.set('Content-Type', 'image/gif');
    res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.send(pixel);
  } catch (error) {
    res.status(200).end();
  }
});

// Click Tracking
app.get('/track/click/:emailId', async (req, res) => {
  try {
    const { emailId } = req.params;
    const url = req.query.url as string;
    const email = emailRepo.findById(emailId);

    if (email && url) {
      trackingService.recordEvent({
        emailId,
        campaignId: email.campaignId,
        type: 'click',
        url,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
      });
    }

    res.redirect(url || '/');
  } catch (error) {
    res.redirect(req.query.url as string || '/');
  }
});

// Webhook
app.post('/webhooks/email-events', express.json(), (req, res) => {
  try {
    const events = Array.isArray(req.body) ? req.body : [req.body];
    
    for (const event of events) {
      trackingService.processWebhook(event);
    }

    res.json({ processed: events.length });
  } catch (error) {
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

// ============================================
// Graceful Shutdown
// ============================================

const shutdownManager = setupGracefulShutdown({
  timeoutMs: 30000,
});

// Custom cleanup tasks
shutdownManager.register(async () => {
  logger.info('Closing worker...');
  await worker.close();
});

shutdownManager.register(async () => {
  logger.info('Closing queue...');
  await emailQueue.close();
});

shutdownManager.register(async () => {
  logger.info('Closing SMTP...');
  await smtpManager.close();
});

shutdownManager.register(async () => {
  logger.info('Closing Redis...');
  await redis.quit();
});

// ============================================
// Start Server
// ============================================

const PORT = config.port || 3000;

app.listen(PORT, () => {
  logger.info('╔════════════════════════════════════════════════════════╗');
  logger.info('║     Ultimate Bulk Email Engine - Ready! 🚀             ║');
  logger.info('╠════════════════════════════════════════════════════════╣');
  logger.info(`║  Port:        ${PORT}                                    ║`);
  logger.info(`║  SMTP Servers: ${config.smtp.servers.length}                                    ║`);
  logger.info(`║  Rate Limit:  ${config.email.emailsPerMinute}/min                               ║`);
  logger.info('║  Features:                                             ║');
  logger.info('║    ✓ Stream Processing (stmt.iterate)                  ║');
  logger.info('║    ✓ Backpressure (pause at >2000)                     ║');
  logger.info('║    ✓ SMTP Health Score + Cooldown                      ║');
  logger.info('║    ✓ Tracking Pixel + Link Wrapping                    ║');
  logger.info('║    ✓ Graceful Shutdown                                 ║');
  logger.info('╚════════════════════════════════════════════════════════╝');
});

export default app;
