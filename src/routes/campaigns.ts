/**
 * Campaign Routes - CRUD operations for email campaigns
 */

import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { campaignRepository } from '../database/repositories/CampaignRepository';
import { emailRepository } from '../database/repositories/EmailRepository';
import { getQueueService } from '../services/QueueService';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';
import type { CreateCampaignInput, CampaignStatus } from '../types';

const router = Router();
const queueService = getQueueService();

// ============================================
// Validation Schemas
// ============================================

const createCampaignSchema = z.object({
  name: z.string().min(1, 'Name is required').max(200),
  description: z.string().optional(),
  subject: z.string().min(1, 'Subject is required').max(998), // RFC 2822
  htmlContent: z.string().min(1, 'HTML content is required'),
  textContent: z.string().optional(),
  fromEmail: z.string().email('Invalid from email'),
  fromName: z.string().min(1, 'From name is required'),
  recipients: z.array(z.string().email()).min(1, 'At least one recipient is required'),
  scheduledAt: z.string().datetime().optional(),
});

// ============================================
// Routes
// ============================================

/**
 * GET /api/campaigns
 * List all campaigns
 */
router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const status = req.query.status as CampaignStatus | undefined;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
    const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined;

    const campaigns = campaignRepository.findAll({ status, limit, offset });
    
    res.json({
      success: true,
      data: campaigns,
      meta: { total: campaigns.length },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/campaigns/:id
 * Get a single campaign
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    res.json({
      success: true,
      data: campaign,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/campaigns
 * Create a new campaign
 */
router.post('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Validate input
    const validated = createCampaignSchema.parse(req.body);

    // Create campaign input
    const input: CreateCampaignInput = {
      name: validated.name,
      description: validated.description,
      subject: validated.subject,
      htmlContent: validated.htmlContent,
      textContent: validated.textContent,
      fromEmail: validated.fromEmail,
      fromName: validated.fromName,
      recipients: validated.recipients,
      scheduledAt: validated.scheduledAt ? new Date(validated.scheduledAt) : undefined,
    };

    // Create campaign
    const campaign = campaignRepository.create(input);

    // Create email records for recipients
    emailRepository.createMany(
      campaign.id,
      validated.recipients,
      validated.subject,
      { campaignName: validated.name }
    );

    logger.info(`Campaign created: ${campaign.id} with ${validated.recipients.length} recipients`);

    // If not scheduled, start immediately
    if (!input.scheduledAt) {
      await queueService.startCampaign(campaign);
    }

    res.status(201).json({
      success: true,
      data: campaign,
      message: input.scheduledAt 
        ? 'Campaign scheduled successfully' 
        : 'Campaign created and started',
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      next(createError('Validation failed', 400, 'VALIDATION_ERROR', { 
        errors: error.errors 
      }));
      return;
    }
    next(error);
  }
});

/**
 * POST /api/campaigns/:id/start
 * Start a campaign
 */
router.post('/:id/start', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    if (campaign.status !== 'draft' && campaign.status !== 'paused') {
      throw createError(
        `Cannot start campaign with status: ${campaign.status}`,
        400,
        'INVALID_STATUS'
      );
    }

    await queueService.startCampaign(campaign);

    res.json({
      success: true,
      message: 'Campaign started successfully',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/campaigns/:id/pause
 * Pause a running campaign
 */
router.post('/:id/pause', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    if (campaign.status !== 'running') {
      throw createError(
        `Cannot pause campaign with status: ${campaign.status}`,
        400,
        'INVALID_STATUS'
      );
    }

    await queueService.pause();
    campaignRepository.updateStatus(campaign.id, 'paused');

    res.json({
      success: true,
      message: 'Campaign paused successfully',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/campaigns/:id/resume
 * Resume a paused campaign
 */
router.post('/:id/resume', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    if (campaign.status !== 'paused') {
      throw createError(
        `Cannot resume campaign with status: ${campaign.status}`,
        400,
        'INVALID_STATUS'
      );
    }

    await queueService.resume();

    res.json({
      success: true,
      message: 'Campaign resumed successfully',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/campaigns/:id/cancel
 * Cancel a campaign
 */
router.post('/:id/cancel', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    if (campaign.status === 'completed' || campaign.status === 'cancelled') {
      throw createError(
        `Cannot cancel campaign with status: ${campaign.status}`,
        400,
        'INVALID_STATUS'
      );
    }

    await queueService.stop();

    res.json({
      success: true,
      message: 'Campaign cancelled successfully',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /api/campaigns/:id
 * Delete a campaign
 */
router.delete('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    if (campaign.status === 'running') {
      throw createError(
        'Cannot delete a running campaign. Pause or cancel it first.',
        400,
        'INVALID_STATUS'
      );
    }

    campaignRepository.delete(campaign.id);

    res.json({
      success: true,
      message: 'Campaign deleted successfully',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/campaigns/:id/stats
 * Get campaign statistics
 */
router.get('/:id/stats', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const stats = campaignRepository.getStats(req.params.id);
    
    if (!stats) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/campaigns/:id/emails
 * Get emails for a campaign
 */
router.get('/:id/emails', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const campaign = campaignRepository.findById(req.params.id);
    
    if (!campaign) {
      throw createError('Campaign not found', 404, 'CAMPAIGN_NOT_FOUND');
    }

    const status = req.query.status as any;
    const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : 100;
    const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : 0;

    const emails = emailRepository.findByCampaignId(campaign.id, { status, limit, offset });

    res.json({
      success: true,
      data: emails,
      meta: { total: emails.length, limit, offset },
    });
  } catch (error) {
    next(error);
  }
});

export default router;
