/**
 * Queue Service - BullMQ implementation with rate limiting
 * 
 * Features:
 * - Rate limiting (X emails per minute)
 * - Persistent state with Redis
 * - Pause/Resume capability
 * - Progress tracking
 * - Automatic retries with backoff
 */

import { Queue, Worker, Job, QueueScheduler } from 'bullmq';
import Redis from 'ioredis';
import { config } from '../config';
import { logger, logQueueEvent, logEmailEvent, logCampaignEvent } from '../utils/logger';
import type { EmailJobData, EmailData, QueueStats, Campaign } from '../types';
import { getSMTPManager } from './SMTPManager';
import { emailRepository } from '../database/repositories/EmailRepository';
import { campaignRepository } from '../database/repositories/CampaignRepository';

// ============================================
// Constants
// ============================================

const QUEUE_NAME = 'email-sending';

// Rate limit: Calculate delay between jobs
const RATE_LIMIT_DELAY_MS = Math.ceil(60000 / config.email.emailsPerMinute);

// ============================================
// Redis Connection
// ============================================

const redisConnection = new Redis({
  host: config.redis.host,
  port: config.redis.port,
  password: config.redis.password,
  db: config.redis.db,
  maxRetriesPerRequest: null,
  enableReadyCheck: false,
});

redisConnection.on('connect', () => {
  logger.info('Connected to Redis');
});

redisConnection.on('error', (error) => {
  logger.error('Redis connection error:', error);
});

// ============================================
// Queue Service Class
// ============================================

export class QueueService {
  private queue: Queue<EmailJobData>;
  private worker: Worker<EmailJobData>;
  private isPaused: boolean = false;
  private campaignId: string | null = null;
  private totalJobs: number = 0;
  private processedJobs: number = 0;
  private startTime: Date | null = null;

  constructor() {
    // Initialize queue with rate limiting
    this.queue = new Queue<EmailJobData>(QUEUE_NAME, {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: config.email.maxRetries,
        backoff: {
          type: 'exponential',
          delay: config.email.retryDelayMs,
        },
        removeOnComplete: {
          count: 1000,
          age: 24 * 3600, // Keep for 24 hours
        },
        removeOnFail: {
          count: 5000,
        },
      },
      limiter: {
        max: config.email.emailsPerMinute,
        duration: 60000, // 1 minute
      },
    });

    // Initialize worker
    this.worker = new Worker<EmailJobData>(
      QUEUE_NAME,
      this.processJob.bind(this),
      {
        connection: redisConnection,
        concurrency: 1, // Process one at a time for rate limiting
        limiter: {
          max: config.email.emailsPerMinute,
          duration: 60000,
        },
      }
    );

    this.setupEventHandlers();
    logger.info('Queue service initialized');
  }

  // ============================================
  // Job Processing
  // ============================================

  private async processJob(job: Job<EmailJobData>): Promise<{ success: boolean; messageId?: string }> {
    const { emailId, campaignId, emailData } = job.data;

    try {
      logger.debug(`Processing job ${job.id} for email ${emailId}`);

      // Update email status to sending
      emailRepository.updateStatus(emailId, 'sending');

      // Send email via SMTP Manager
      const smtpManager = getSMTPManager();
      const result = await smtpManager.sendEmail(emailData, emailId);

      if (result.success) {
        // Update email as sent
        emailRepository.updateStatus(emailId, 'sent', {
          smtpId: result.smtpId,
          messageId: result.messageId,
        });

        // Increment campaign sent count
        if (campaignId) {
          campaignRepository.incrementCount(campaignId, 'sent');
        }

        // Record tracking event
        emailRepository.recordEvent(emailId, 'sent', {
          messageId: result.messageId,
          smtpId: result.smtpId,
        });

        logEmailEvent('sent', emailId, {
          jobId: job.id,
          smtpId: result.smtpId,
          messageId: result.messageId,
        });

        this.processedJobs++;
        this.logProgress();

        return { success: true, messageId: result.messageId };
      } else {
        throw new Error(result.error || 'Unknown error');
      }
    } catch (error) {
      const errorMessage = (error as Error).message;
      
      logger.error(`Failed to send email ${emailId}:`, error);

      // Update email as failed
      emailRepository.updateStatus(emailId, 'failed', {
        errorMessage,
      });

      // Increment retry count
      emailRepository.incrementRetry(emailId);

      if (campaignId) {
        campaignRepository.incrementCount(campaignId, 'failed');
      }

      logEmailEvent('failed', emailId, {
        jobId: job.id,
        error: errorMessage,
        attempt: job.attemptsMade + 1,
      });

      // Throw error to trigger BullMQ retry
      throw error;
    }
  }

  // ============================================
  // Event Handlers
  // ============================================

  private setupEventHandlers(): void {
    // Worker events
    this.worker.on('completed', (job) => {
      logQueueEvent('job_completed', job.id!.toString(), {
        emailId: job.data.emailId,
        duration: Date.now() - job.timestamp,
      });
    });

    this.worker.on('failed', (job, error) => {
      if (job) {
        logQueueEvent('job_failed', job.id!.toString(), {
          emailId: job.data.emailId,
          error: error.message,
          attempts: job.attemptsMade,
        });

        // If max retries reached, mark as permanently failed
        if (job.attemptsMade >= (job.opts.attempts || 1)) {
          logger.error(`Job ${job.id} permanently failed after ${job.attemptsMade} attempts`);
        }
      }
    });

    this.worker.on('progress', (job, progress) => {
      logger.debug(`Job ${job.id} progress: ${progress}%`);
    });

    // Queue events
    this.queue.on('waiting', (jobId) => {
      logger.debug(`Job ${jobId} is waiting`);
    });

    this.queue.on('stalled', (jobId) => {
      logger.warn(`Job ${jobId} stalled`);
    });
  }

  // ============================================
  // Campaign Management
  // ============================================

  /**
   * Start a new campaign
   */
  async startCampaign(campaign: Campaign): Promise<void> {
    this.campaignId = campaign.id;
    this.totalJobs = campaign.totalEmails;
    this.processedJobs = 0;
    this.startTime = new Date();
    this.isPaused = false;

    // Get all pending emails for this campaign
    const emails = emailRepository.findByCampaignId(campaign.id, { status: 'pending' });

    logger.info(`Starting campaign ${campaign.id} with ${emails.length} emails`);
    logCampaignEvent('started', campaign.id, {
      totalEmails: emails.length,
      rateLimit: config.email.emailsPerMinute,
    });

    // Update campaign status
    campaignRepository.updateStatus(campaign.id, 'running');

    // Add jobs to queue in batches
    const batchSize = config.email.batchSize;
    for (let i = 0; i < emails.length; i += batchSize) {
      const batch = emails.slice(i, i + batchSize);
      
      const jobs = batch.map((email) => ({
        name: 'send-email',
        data: {
          emailId: email.id,
          campaignId: campaign.id,
          emailData: {
            to: { email: email.recipient },
            subject: email.subject,
            html: campaign.templateId || '', // Template would be fetched from DB
            from: { email: campaign.fromEmail, name: campaign.fromName },
            metadata: { emailId: email.id, campaignId: campaign.id },
          },
          attempt: 0,
          maxRetries: config.email.maxRetries,
          createdAt: new Date().toISOString(),
        } as EmailJobData,
        opts: {
          jobId: `email-${email.id}`, // Deduplication
        },
      }));

      await this.queue.addBulk(jobs);

      // Mark emails as queued
      for (const email of batch) {
        emailRepository.markAsQueued(email.id);
      }

      logger.debug(`Queued batch ${Math.floor(i / batchSize) + 1}/${Math.ceil(emails.length / batchSize)}`);
    }

    logger.info(`Campaign ${campaign.id} queued successfully`);
  }

  /**
   * Add a single email to the queue
   */
  async addEmail(emailData: EmailData, campaignId?: string): Promise<string> {
    // Create email record in database
    const to = Array.isArray(emailData.to) ? emailData.to[0].email : emailData.to.email;
    const email = emailRepository.createSingle({
      campaignId,
      recipient: to,
      subject: emailData.subject,
      metadata: emailData.metadata,
    });

    // Add to queue
    const job = await this.queue.add(
      'send-email',
      {
        emailId: email.id,
        campaignId,
        emailData: {
          ...emailData,
          metadata: { emailId: email.id, campaignId },
        },
        attempt: 0,
        maxRetries: config.email.maxRetries,
        createdAt: new Date().toISOString(),
      },
      {
        jobId: `email-${email.id}`,
      }
    );

    // Mark as queued
    emailRepository.markAsQueued(email.id);

    logQueueEvent('job_added', job.id!.toString(), {
      emailId: email.id,
      campaignId,
    });

    return email.id;
  }

  // ============================================
  // Queue Control
  // ============================================

  async pause(): Promise<void> {
    if (this.isPaused) return;
    
    await this.worker.pause();
    this.isPaused = true;
    
    if (this.campaignId) {
      campaignRepository.updateStatus(this.campaignId, 'paused');
      logCampaignEvent('paused', this.campaignId, {
        processedJobs: this.processedJobs,
        totalJobs: this.totalJobs,
      });
    }
    
    logger.info('Queue paused');
  }

  async resume(): Promise<void> {
    if (!this.isPaused) return;
    
    await this.worker.resume();
    this.isPaused = false;
    
    if (this.campaignId) {
      campaignRepository.updateStatus(this.campaignId, 'running');
      logCampaignEvent('resumed', this.campaignId, {});
    }
    
    logger.info('Queue resumed');
  }

  async stop(): Promise<void> {
    await this.worker.pause();
    await this.queue.pause();
    
    if (this.campaignId) {
      campaignRepository.updateStatus(this.campaignId, 'cancelled');
      logCampaignEvent('cancelled', this.campaignId, {});
    }
    
    logger.info('Queue stopped');
  }

  // ============================================
  // Status & Statistics
  // ============================================

  async getStats(): Promise<QueueStats> {
    const [waiting, active, completed, failed, delayed] = await Promise.all([
      this.queue.getWaitingCount(),
      this.queue.getActiveCount(),
      this.queue.getCompletedCount(),
      this.queue.getFailedCount(),
      this.queue.getDelayedCount(),
    ]);

    return {
      waiting,
      active,
      completed,
      failed,
      delayed,
      paused: this.isPaused,
    };
  }

  async getJobStatus(jobId: string): Promise<{ status: string; progress?: number } | null> {
    const job = await this.queue.getJob(jobId);
    if (!job) return null;

    const state = await job.getState();
    return {
      status: state,
      progress: job.progress as number,
    };
  }

  // ============================================
  // Progress Logging
  // ============================================

  private logProgress(): void {
    if (!this.startTime || this.totalJobs === 0) return;

    const elapsed = Date.now() - this.startTime.getTime();
    const rate = this.processedJobs / (elapsed / 60000); // emails per minute
    const remaining = this.totalJobs - this.processedJobs;
    const eta = rate > 0 ? Math.ceil(remaining / rate) : 0;

    const progress = Math.round((this.processedJobs / this.totalJobs) * 100);

    // Log progress every 100 emails or at completion
    if (this.processedJobs % 100 === 0 || this.processedJobs === this.totalJobs) {
      logger.info(`Campaign Progress: ${progress}% (${this.processedJobs}/${this.totalJobs}) | Rate: ${rate.toFixed(1)} emails/min | ETA: ${eta}min`);
    }

    // Check if campaign is complete
    if (this.processedJobs >= this.totalJobs && this.campaignId) {
      this.completeCampaign();
    }
  }

  private completeCampaign(): void {
    if (!this.campaignId) return;

    campaignRepository.updateStatus(this.campaignId, 'completed');
    
    const elapsed = this.startTime 
      ? Math.round((Date.now() - this.startTime.getTime()) / 60000)
      : 0;

    logCampaignEvent('completed', this.campaignId, {
      totalJobs: this.totalJobs,
      elapsedMinutes: elapsed,
    });

    logger.info(`Campaign ${this.campaignId} completed in ${elapsed} minutes`);
    
    // Reset campaign state
    this.campaignId = null;
    this.totalJobs = 0;
    this.processedJobs = 0;
    this.startTime = null;
  }

  // ============================================
  // Cleanup
  // ============================================

  async close(): Promise<void> {
    logger.info('Closing queue service...');
    
    await this.worker.close();
    await this.queue.close();
    await redisConnection.quit();
    
    logger.info('Queue service closed');
  }

  // ============================================
  // Retry Failed Jobs
  // ============================================

  async retryFailed(campaignId?: string): Promise<number> {
    let count = 0;
    
    if (campaignId) {
      // Get failed emails for specific campaign
      const failed = emailRepository.findByCampaignId(campaignId, { status: 'failed' });
      
      for (const email of failed) {
        if (email.retryCount < config.email.maxRetries) {
          await this.queue.add(
            'send-email',
            {
              emailId: email.id,
              campaignId,
              emailData: {
                to: { email: email.recipient },
                subject: email.subject,
              },
              attempt: email.retryCount + 1,
              maxRetries: config.email.maxRetries,
              createdAt: new Date().toISOString(),
            },
            { jobId: `email-retry-${email.id}-${Date.now()}` }
          );
          
          emailRepository.updateStatus(email.id, 'pending');
          count++;
        }
      }
    } else {
      // Retry all failed jobs in queue
      const failedJobs = await this.queue.getFailed();
      for (const job of failedJobs) {
        await job.retry();
        count++;
      }
    }

    logger.info(`Retried ${count} failed jobs`);
    return count;
  }
}

// ============================================
// Singleton Instance
// ============================================

let queueService: QueueService | null = null;

export function getQueueService(): QueueService {
  if (!queueService) {
    queueService = new QueueService();
  }
  return queueService;
}

export async function closeQueueService(): Promise<void> {
  if (queueService) {
    await queueService.close();
    queueService = null;
  }
}

export default QueueService;
