/**
 * Email Worker Processor
 * 
 * Features:
 * - Process jobs from BullMQ queue
 * - Send via SMTPManager
 * - Update database with results
 * - Handle retries and failures
 * - Track metrics
 */

import { Job } from 'bullmq';
import { getSMTPManager, EmailData } from '../services/SMTPManagerFinal';
import { getDatabase } from '../database/connection';
import { logger } from '../utils/logger';
import { recordEmailSent, updateCampaignProgress } from '../utils/metrics';

// ============================================
// Types
// ============================================

export interface EmailJobData {
  emailId: string;
  campaignId: string;
  recipient: string;
  subject: string;
  html?: string;
  text?: string;
  from?: { email: string; name?: string };
  metadata?: Record<string, unknown>;
  attempt: number;
}

export interface SendResult {
  success: boolean;
  messageId?: string;
  smtpId: string;
  responseTime: number;
  error?: string;
}

// ============================================
// Database Operations
// ============================================

const db = getDatabase();

const updateEmailStatus = db.prepare(`
  UPDATE emails
  SET 
    status = ?,
    smtp_id = ?,
    message_id = ?,
    error_message = ?,
    sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END,
    updated_at = datetime('now')
  WHERE id = ?
`);

const incrementCampaignCounter = db.prepare(`
  UPDATE campaigns
  SET sent_count = sent_count + 1
  WHERE id = ?
`);

const getCampaignStats = db.prepare(`
  SELECT total_emails, sent_count
  FROM campaigns
  WHERE id = ?
`);

// ============================================
// Processor Function
// ============================================

export async function processEmailJob(job: Job<EmailJobData>): Promise<SendResult> {
  const { emailId, campaignId, recipient, subject, html, text, from, metadata } = job.data;
  
  logger.debug(`Processing job ${job.id} for email ${emailId}`);

  try {
    // Prepare email data
    const emailData: EmailData = {
      to: { email: recipient },
      subject,
      html,
      text,
      from,
      trackingPixel: metadata?.trackingPixel as string,
    };

    // Send via SMTP
    const smtpManager = getSMTPManager();
    const result = await smtpManager.sendEmail(emailData, emailId);

    if (result.success) {
      // Update database
      updateEmailStatus.run(
        'sent',
        result.smtpId,
        result.messageId,
        null,
        'sent',
        emailId
      );

      // Increment campaign counter
      incrementCampaignCounter.run(campaignId);

      // Record metrics
      recordEmailSent(result.smtpId, campaignId, result.responseTime, true);

      // Update campaign progress
      const stats = getCampaignStats.get(campaignId) as { total_emails: number; sent_count: number };
      if (stats) {
        updateCampaignProgress(campaignId, stats.total_emails, stats.sent_count);
      }

      logger.info(`Email sent: ${emailId} via ${result.smtpId}`);

      return {
        success: true,
        messageId: result.messageId,
        smtpId: result.smtpId,
        responseTime: result.responseTime,
      };
    } else {
      throw new Error(result.error || 'Send failed');
    }
  } catch (error) {
    const errorMessage = (error as Error).message;
    
    logger.error(`Failed to send email ${emailId}:`, error);

    // Update database with failure
    updateEmailStatus.run(
      'failed',
      null,
      null,
      errorMessage,
      'failed',
      emailId
    );

    // Record metrics
    recordEmailSent('none', campaignId, 0, false);

    // Throw to trigger BullMQ retry
    throw error;
  }
}

// ============================================
// Worker Lifecycle Handlers
// ============================================

export function onWorkerCompleted(job: Job, result: SendResult): void {
  logger.debug(`Job ${job.id} completed`, {
    emailId: job.data.emailId,
    messageId: result.messageId,
    smtpId: result.smtpId,
  });
}

export function onWorkerFailed(job: Job | undefined, error: Error): void {
  if (job) {
    logger.error(`Job ${job.id} failed after ${job.attemptsMade} attempts:`, error);

    // Mark as permanently failed if max retries reached
    if (job.attemptsMade >= (job.opts.attempts || 3)) {
      updateEmailStatus.run(
        'failed',
        null,
        null,
        `Permanently failed: ${error.message}`,
        'failed',
        job.data.emailId
      );
    }
  } else {
    logger.error('Job failed (no job data):', error);
  }
}

// ============================================
// Graceful Shutdown Handler
// ============================================

export async function gracefulShutdown(): Promise<void> {
  logger.info('Worker received shutdown signal, finishing current jobs...');
  
  // Close SMTP connections
  const smtpManager = getSMTPManager();
  await smtpManager.close();
  
  logger.info('Worker shutdown complete');
}

export default processEmailJob;
