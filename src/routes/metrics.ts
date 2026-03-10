/**
 * Metrics Routes - Prometheus endpoints
 */

import { Router } from 'express';
import { getMetrics, getMetricsContentType } from '../utils/metrics';
import { getQueueService } from '../services/QueueService';
import { getSMTPManagerV2 } from '../services/SMTPManagerV2';
import { getBlacklistService } from '../services/BlacklistService';
import { 
  updateQueueSize, 
  updateSMTPReputation,
  updateBlacklistMetrics,
  activeWorkers 
} from '../utils/metrics';

const router = Router();

// ============================================
// Prometheus Metrics Endpoint
// ============================================

router.get('/metrics', async (req, res) => {
  try {
    // Update dynamic metrics before serving
    await updateDynamicMetrics();

    const metrics = await getMetrics();
    res.set('Content-Type', getMetricsContentType());
    res.send(metrics);
  } catch (error) {
    res.status(500).send('Error collecting metrics');
  }
});

// ============================================
// Health Metrics
// ============================================

router.get('/health/detailed', async (req, res) => {
  try {
    const queueService = getQueueService();
    const smtpManager = getSMTPManagerV2();
    const blacklistService = getBlacklistService();

    const [queueStats, smtpReputations, blacklistStats] = await Promise.all([
      queueService.getStats(),
      Promise.resolve(smtpManager.getAllReputations()),
      Promise.resolve(blacklistService.getStats()),
    ]);

    // Memory usage
    const memUsage = process.memoryUsage();

    res.json({
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      pid: process.pid,
      memory: {
        heapUsed: Math.round(memUsage.heapUsed / 1024 / 1024) + 'MB',
        heapTotal: Math.round(memUsage.heapTotal / 1024 / 1024) + 'MB',
        rss: Math.round(memUsage.rss / 1024 / 1024) + 'MB',
        external: Math.round(memUsage.external / 1024 / 1024) + 'MB',
      },
      queue: queueStats,
      smtp: smtpReputations.map(r => ({
        id: r.smtpId,
        score: Math.round(r.reputationScore),
        status: r.status,
        sent: r.totalSent,
        delivered: r.totalDelivered,
        bounced: r.totalBounced,
      })),
      blacklist: blacklistStats,
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get health metrics' });
  }
});

// ============================================
// Performance Metrics
// ============================================

router.get('/performance', async (req, res) => {
  try {
    const queueService = getQueueService();
    const queueStats = await queueService.getStats();

    // Calculate throughput
    const completed = queueStats.completed;
    const uptime = process.uptime();
    const throughputPerSecond = completed / uptime;
    const throughputPerMinute = throughputPerSecond * 60;

    res.json({
      throughput: {
        emailsPerSecond: Math.round(throughputPerSecond * 100) / 100,
        emailsPerMinute: Math.round(throughputPerMinute * 100) / 100,
        totalCompleted: completed,
        uptimeSeconds: Math.round(uptime),
      },
      queue: queueStats,
      eventLoop: {
        // Note: Would need event-loop-lag package for real lag measurement
        suggestion: 'Install event-loop-lag package for accurate measurements',
      },
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get performance metrics' });
  }
});

// ============================================
// Database Metrics
// ============================================

router.get('/database', async (req, res) => {
  try {
    const db = (await import('../database/connection')).getDatabase();
    
    // Get table sizes
    const tables = db.prepare(`
      SELECT name FROM sqlite_master WHERE type='table'
    `).all() as Array<{ name: string }>;

    const tableStats = tables.map(table => {
      const count = db.prepare(`SELECT COUNT(*) as count FROM ${table.name}`).get() as { count: number };
      return {
        name: table.name,
        rowCount: count.count,
      };
    });

    // Get index info
    const indexes = db.prepare(`
      SELECT name, tbl_name FROM sqlite_master WHERE type='index'
    `).all() as Array<{ name: string; tbl_name: string }>;

    res.json({
      tables: tableStats,
      totalIndexes: indexes.length,
      indexes: indexes.map(i => ({ name: i.name, table: i.tbl_name })),
    });
  } catch (error) {
    res.status(500).json({ error: 'Failed to get database metrics' });
  }
});

// ============================================
// Update Dynamic Metrics
// ============================================

async function updateDynamicMetrics(): Promise<void> {
  try {
    // Queue metrics
    const queueService = getQueueService();
    const queueStats = await queueService.getStats();
    
    updateQueueSize('email-sending', 'waiting', queueStats.waiting);
    updateQueueSize('email-sending', 'active', queueStats.active);
    updateQueueSize('email-sending', 'completed', queueStats.completed);
    updateQueueSize('email-sending', 'failed', queueStats.failed);

    // SMTP metrics
    const smtpManager = getSMTPManagerV2();
    const reputations = smtpManager.getAllReputations();
    
    for (const rep of reputations) {
      updateSMTPReputation(rep.smtpId, rep.reputationScore);
    }

    // Blacklist metrics
    const blacklistService = getBlacklistService();
    const blacklistStats = blacklistService.getStats();
    updateBlacklistMetrics(blacklistStats.byReason);

    // Worker count (in cluster mode)
    const cluster = await import('cluster');
    if (cluster.default.isPrimary) {
      activeWorkers.set(Object.keys(cluster.default.workers || {}).length);
    } else {
      activeWorkers.set(1);
    }
  } catch (error) {
    // Silently fail - metrics should not break the app
  }
}

export default router;
