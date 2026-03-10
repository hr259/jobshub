/**
 * Bull Board Route - Visual Queue Monitoring Dashboard
 * 
 * Features:
 * - Real-time queue monitoring
 * - Retry failed jobs
 * - Clean completed/failed jobs
 * - Queue metrics and statistics
 */

import { Router } from 'express';
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { config } from '../config';
import { apiKeyAuth } from '../middleware/auth';

const router = Router();

// ============================================
// Redis Connection for Bull Board
// ============================================

const redisConnection = new Redis({
  host: config.redis.host,
  port: config.redis.port,
  password: config.redis.password,
  db: config.redis.db,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

// ============================================
// Create Queue Adapters
// ============================================

const emailQueue = new Queue('email-sending', { connection: redisConnection });
const scheduleQueue = new Queue('campaign-scheduler', { connection: redisConnection });

const serverAdapter = new ExpressAdapter();

// ============================================
// Setup Bull Board
// ============================================

createBullBoard({
  queues: [
    new BullMQAdapter(emailQueue),
    new BullMQAdapter(scheduleQueue),
  ],
  serverAdapter,
  options: {
    uiConfig: {
      boardTitle: 'Email Sender Queue Dashboard',
      boardLogo: {
        path: 'https://cdn-icons-png.flaticon.com/512/561/561188.png',
        width: '50px',
      },
      favIcon: {
        default: 'https://cdn-icons-png.flaticon.com/512/561/561188.png',
        alternative: 'https://cdn-icons-png.flaticon.com/512/561/561188.png',
      },
    },
  },
});

// ============================================
// Mount Bull Board UI
// ============================================

// Protect Bull Board with authentication
serverAdapter.setBasePath('/admin/queues');
router.use('/admin/queues', apiKeyAuth, serverAdapter.getRouter());

// ============================================
// Queue API Endpoints
// ============================================

/**
 * GET /api/admin/queues/stats
 * Get queue statistics
 */
router.get('/api/admin/queues/stats', apiKeyAuth, async (req, res) => {
  try {
    const [emailStats, scheduleStats] = await Promise.all([
      emailQueue.getJobCounts('wait', 'active', 'completed', 'failed', 'delayed', 'paused'),
      scheduleQueue.getJobCounts('wait', 'active', 'completed', 'failed', 'delayed', 'paused'),
    ]);

    res.json({
      success: true,
      data: {
        emailQueue: emailStats,
        scheduleQueue: scheduleStats,
        redis: {
          host: config.redis.host,
          port: config.redis.port,
        },
      },
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Failed to get queue stats',
    });
  }
});

/**
 * POST /api/admin/queues/clean
 * Clean completed/failed jobs
 */
router.post('/api/admin/queues/clean', apiKeyAuth, async (req, res) => {
  try {
    const { queue: queueName, status, count = 1000 } = req.body;

    const targetQueue = queueName === 'schedule' ? scheduleQueue : emailQueue;
    
    let cleaned = 0;
    if (status === 'completed') {
      cleaned = await targetQueue.clean(count, 0, 'completed');
    } else if (status === 'failed') {
      cleaned = await targetQueue.clean(count, 0, 'failed');
    } else if (status === 'all') {
      const completed = await targetQueue.clean(count, 0, 'completed');
      const failed = await targetQueue.clean(count, 0, 'failed');
      cleaned = completed + failed;
    }

    res.json({
      success: true,
      data: { cleaned },
      message: `Cleaned ${cleaned} jobs from ${queueName} queue`,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Failed to clean queue',
    });
  }
});

/**
 * POST /api/admin/queues/retry-all
 * Retry all failed jobs
 */
router.post('/api/admin/queues/retry-all', apiKeyAuth, async (req, res) => {
  try {
    const { queue: queueName } = req.body;
    const targetQueue = queueName === 'schedule' ? scheduleQueue : emailQueue;

    const failedJobs = await targetQueue.getFailed();
    let retried = 0;

    for (const job of failedJobs) {
      await job.retry();
      retried++;
    }

    res.json({
      success: true,
      data: { retried },
      message: `Retried ${retried} failed jobs`,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Failed to retry jobs',
    });
  }
});

/**
 * POST /api/admin/queues/pause
 * Pause a queue
 */
router.post('/api/admin/queues/pause', apiKeyAuth, async (req, res) => {
  try {
    const { queue: queueName } = req.body;
    const targetQueue = queueName === 'schedule' ? scheduleQueue : emailQueue;

    await targetQueue.pause();

    res.json({
      success: true,
      message: `${queueName} queue paused`,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Failed to pause queue',
    });
  }
});

/**
 * POST /api/admin/queues/resume
 * Resume a queue
 */
router.post('/api/admin/queues/resume', apiKeyAuth, async (req, res) => {
  try {
    const { queue: queueName } = req.body;
    const targetQueue = queueName === 'schedule' ? scheduleQueue : emailQueue;

    await targetQueue.resume();

    res.json({
      success: true,
      message: `${queueName} queue resumed`,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      error: 'Failed to resume queue',
    });
  }
});

export default router;
