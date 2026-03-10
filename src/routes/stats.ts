/**
 * Stats Routes - Dashboard and analytics endpoints
 */

import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { getTrackingService } from '../services/TrackingService';
import { campaignRepository } from '../database/repositories/CampaignRepository';
import { getQueueService } from '../services/QueueService';
import { getSMTPManager } from '../services/SMTPManager';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';

const router = Router();
const trackingService = getTrackingService();
const queueService = getQueueService();
const smtpManager = getSMTPManager();

// ============================================
// Dashboard Routes
// ============================================

/**
 * GET /api/stats/dashboard
 * Get dashboard overview statistics
 */
router.get('/dashboard', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const [dashboardStats, queueStats, smtpStatuses] = await Promise.all([
      // Dashboard stats
      Promise.resolve(trackingService.getDashboardStats()),
      // Queue stats
      queueService.getStats(),
      // SMTP statuses
      Promise.resolve(smtpManager.getAllStatuses()),
    ]);

    res.json({
      success: true,
      data: {
        ...dashboardStats,
        queue: queueStats,
        smtp: smtpStatuses.map(s => ({
          id: s.config.id,
          host: s.config.host,
          isActive: s.isActive,
          failureCount: s.failureCount,
          consecutiveFailures: s.consecutiveFailures,
          totalSent: s.totalSent,
          totalFailed: s.totalFailed,
          lastUsed: s.lastUsed,
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/stats/queue
 * Get queue statistics
 */
router.get('/queue', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stats = await queueService.getStats();

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/stats/smtp
 * Get SMTP server statuses
 */
router.get('/smtp', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const statuses = smtpManager.getAllStatuses();

    res.json({
      success: true,
      data: statuses.map(s => ({
        id: s.config.id,
        host: s.config.host,
        port: s.config.port,
        from: s.config.from,
        rateLimit: s.config.rateLimit,
        isActive: s.isActive,
        failureCount: s.failureCount,
        consecutiveFailures: s.consecutiveFailures,
        totalSent: s.totalSent,
        totalFailed: s.totalFailed,
        lastUsed: s.lastUsed,
        lastFailed: s.lastFailed,
      })),
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/stats/smtp/:id/toggle
 * Enable/disable an SMTP server
 */
router.post('/smtp/:id/toggle', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = smtpManager.getStatus(req.params.id);
    
    if (!status) {
      throw createError('SMTP server not found', 404, 'SMTP_NOT_FOUND');
    }

    const newState = !status.isActive;
    smtpManager.setServerActive(req.params.id, newState);

    res.json({
      success: true,
      data: { id: req.params.id, isActive: newState },
      message: `SMTP server ${newState ? 'enabled' : 'disabled'}`,
    });
  } catch (error) {
    next(error);
  }
});

// ============================================
// Campaign Stats Routes
// ============================================

/**
 * GET /api/stats/campaigns/:id
 * Get detailed campaign statistics
 */
router.get('/campaigns/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stats = campaignRepository.getStats(req.params.id);
    
    if (!stats) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    // Get hourly stats
    const hourlyStats = trackingService.getHourlyStats(req.params.id);

    res.json({
      success: true,
      data: {
        ...stats,
        hourly: hourlyStats,
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/stats/campaigns/:id/timeline
 * Get event timeline for a campaign
 */
router.get('/campaigns/:id/timeline', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 50;
    const timeline = trackingService.getEmailTimeline(req.params.id, limit);

    res.json({
      success: true,
      data: timeline,
    });
  } catch (error) {
    next(error);
  }
});

// ============================================
// Reports Routes
// ============================================

/**
 * GET /api/stats/reports/campaign/:id
 * Generate report for a campaign
 */
router.get('/reports/campaign/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    const format = (req.query.format as string) || 'json';
    
    const report = trackingService.generateReport({
      campaignId: req.params.id,
      startDate: req.query.startDate ? new Date(req.query.startDate as string) : undefined,
      endDate: req.query.endDate ? new Date(req.query.endDate as string) : undefined,
      status: req.query.status as any,
      smtpId: req.query.smtpId as string,
    });

    if (format === 'csv') {
      const csv = trackingService.generateCSVReport({
        campaignId: req.params.id,
        startDate: req.query.startDate ? new Date(req.query.startDate as string) : undefined,
        endDate: req.query.endDate ? new Date(req.query.endDate as string) : undefined,
        status: req.query.status as any,
        smtpId: req.query.smtpId as string,
      });

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="campaign-${req.params.id}-report.csv"`);
      res.send(csv);
      return;
    }

    res.json({
      success: true,
      data: report,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/stats/reports/general
 * Generate general report
 */
router.get('/reports/general', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const format = (req.query.format as string) || 'json';
    
    const report = trackingService.generateReport({
      startDate: req.query.startDate ? new Date(req.query.startDate as string) : undefined,
      endDate: req.query.endDate ? new Date(req.query.endDate as string) : undefined,
      status: req.query.status as any,
      smtpId: req.query.smtpId as string,
    });

    if (format === 'csv') {
      const csv = trackingService.generateCSVReport({
        startDate: req.query.startDate ? new Date(req.query.startDate as string) : undefined,
        endDate: req.query.endDate ? new Date(req.query.endDate as string) : undefined,
        status: req.query.status as any,
        smtpId: req.query.smtpId as string,
      });

      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="general-report-${Date.now()}.csv"`);
      res.send(csv);
      return;
    }

    res.json({
      success: true,
      data: report,
    });
  } catch (error) {
    next(error);
  }
});

export default router;
