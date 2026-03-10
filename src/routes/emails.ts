/**
 * Email Routes - Send single emails and get email information
 */

import { Router, Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { emailRepository } from '../database/repositories/EmailRepository';
import { getQueueService } from '../services/QueueService';
import { getSMTPManager } from '../services/SMTPManager';
import { createError } from '../middleware/errorHandler';
import { logger } from '../utils/logger';
import type { EmailData } from '../types';

const router = Router();
const queueService = getQueueService();
const smtpManager = getSMTPManager();

// ============================================
// Validation Schemas
// ============================================

const sendEmailSchema = z.object({
  to: z.union([
    z.string().email(),
    z.object({ email: z.string().email(), name: z.string().optional() }),
    z.array(z.object({ email: z.string().email(), name: z.string().optional() })),
  ]),
  subject: z.string().min(1).max(998),
  html: z.string().optional(),
  text: z.string().optional(),
  from: z.object({ email: z.string().email(), name: z.string().optional() }).optional(),
  replyTo: z.object({ email: z.string().email(), name: z.string().optional() }).optional(),
  attachments: z.array(z.object({
    filename: z.string(),
    content: z.string(), // base64 encoded
    contentType: z.string().optional(),
  })).optional(),
  metadata: z.record(z.unknown()).optional(),
});

// ============================================
// Routes
// ============================================

/**
 * POST /api/emails/send
 * Send a single email immediately
 */
router.post('/send', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const validated = sendEmailSchema.parse(req.body);

    // Convert to EmailData format
    const emailData: EmailData = {
      to: typeof validated.to === 'string' 
        ? { email: validated.to }
        : Array.isArray(validated.to)
          ? validated.to
          : validated.to,
      subject: validated.subject,
      html: validated.html,
      text: validated.text,
      from: validated.from,
      replyTo: validated.replyTo,
      attachments: validated.attachments?.map(att => ({
        filename: att.filename,
        content: Buffer.from(att.content, 'base64'),
        contentType: att.contentType,
      })),
      metadata: validated.metadata,
    };

    // Add to queue
    const emailId = await queueService.addEmail(emailData);

    logger.info(`Single email queued: ${emailId}`);

    res.json({
      success: true,
      data: { emailId },
      message: 'Email queued for sending',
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
 * POST /api/emails/send-now
 * Send a single email immediately (bypass queue)
 */
router.post('/send-now', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const validated = sendEmailSchema.parse(req.body);

    // Convert to EmailData format
    const emailData: EmailData = {
      to: typeof validated.to === 'string' 
        ? { email: validated.to }
        : Array.isArray(validated.to)
          ? validated.to
          : validated.to,
      subject: validated.subject,
      html: validated.html,
      text: validated.text,
      from: validated.from,
      replyTo: validated.replyTo,
      attachments: validated.attachments?.map(att => ({
        filename: att.filename,
        content: Buffer.from(att.content, 'base64'),
        contentType: att.contentType,
      })),
      metadata: validated.metadata,
    };

    // Send immediately via SMTP Manager
    const result = await smtpManager.sendEmail(emailData, 'immediate');

    if (result.success) {
      logger.info(`Immediate email sent: ${result.messageId}`);
      
      res.json({
        success: true,
        data: {
          messageId: result.messageId,
          smtpId: result.smtpId,
        },
        message: 'Email sent successfully',
      });
    } else {
      throw createError(result.error || 'Failed to send email', 500, 'SEND_FAILED');
    }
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
 * GET /api/emails/:id
 * Get email details
 */
router.get('/:id', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = emailRepository.findById(req.params.id);
    
    if (!email) {
      throw createError('Email not found', 404, 'EMAIL_NOT_FOUND');
    }

    res.json({
      success: true,
      data: email,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/emails/:id/status
 * Get email status
 */
router.get('/:id/status', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = emailRepository.findById(req.params.id);
    
    if (!email) {
      throw createError('Email not found', 404, 'EMAIL_NOT_FOUND');
    }

    // Also get queue status if available
    const jobStatus = await queueService.getJobStatus(`email-${email.id}`);

    res.json({
      success: true,
      data: {
        id: email.id,
        status: email.status,
        queueStatus: jobStatus?.status || null,
        retryCount: email.retryCount,
        sentAt: email.sentAt,
        deliveredAt: email.deliveredAt,
        openedAt: email.openedAt,
        errorMessage: email.errorMessage,
      },
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/emails/:id/retry
 * Retry a failed email
 */
router.post('/:id/retry', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const email = emailRepository.findById(req.params.id);
    
    if (!email) {
      throw createError('Email not found', 404, 'EMAIL_NOT_FOUND');
    }

    if (email.status !== 'failed') {
      throw createError(
        `Cannot retry email with status: ${email.status}`,
        400,
        'INVALID_STATUS'
      );
    }

    // Reset status to pending
    emailRepository.updateStatus(email.id, 'pending');
    emailRepository.incrementRetry(email.id);

    // Add back to queue
    await queueService.addEmail(
      {
        to: { email: email.recipient },
        subject: email.subject,
      },
      email.campaignId || undefined
    );

    res.json({
      success: true,
      message: 'Email queued for retry',
    });
  } catch (error) {
    next(error);
  }
});

export default router;
