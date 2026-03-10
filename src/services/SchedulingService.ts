/**
 * Scheduling Service - Campaign scheduling with timezone support
 * 
 * Features:
 * - Schedule campaigns for future dates
 * - Timezone-aware scheduling
 * - Recurring campaigns (daily, weekly, monthly)
 * - Smart scheduling (optimal send time per recipient)
 */

import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { config } from '../config';
import { logger } from '../utils/logger';
import { campaignRepository } from '../database/repositories/CampaignRepository';
import type { Campaign } from '../types';

// ============================================
// Types
// ============================================

export interface ScheduleConfig {
  type: 'once' | 'recurring';
  scheduledAt: Date;
  timezone?: string; // e.g., 'America/New_York'
  recurring?: {
    frequency: 'daily' | 'weekly' | 'monthly';
    interval?: number; // Every N days/weeks/months
    endDate?: Date;
    maxOccurrences?: number;
  };
}

export interface OptimalTimeConfig {
  enabled: boolean;
  preferredHour?: number; // 0-23
  preferredDay?: number; // 0-6 (Sunday-Saturday)
  avoidWeekends?: boolean;
}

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

// ============================================
// Scheduling Service
// ============================================

export class SchedulingService {
  private scheduleQueue: Queue<{ campaignId: string; scheduledAt: string }>;

  constructor() {
    this.scheduleQueue = new Queue('campaign-scheduler', {
      connection: redisConnection,
      defaultJobOptions: {
        removeOnComplete: true,
        removeOnFail: 5,
      },
    });

    logger.info('SchedulingService initialized');
  }

  // ============================================
  // Campaign Scheduling
  // ============================================

  /**
   * Schedule a campaign for future execution
   */
  async scheduleCampaign(campaignId: string, scheduledAt: Date): Promise<void> {
    const campaign = campaignRepository.findById(campaignId);
    
    if (!campaign) {
      throw new Error(`Campaign not found: ${campaignId}`);
    }

    if (campaign.status !== 'draft' && campaign.status !== 'scheduled') {
      throw new Error(`Cannot schedule campaign with status: ${campaign.status}`);
    }

    const delayMs = scheduledAt.getTime() - Date.now();

    if (delayMs < 0) {
      throw new Error('Scheduled time must be in the future');
    }

    // Add to scheduler queue
    await this.scheduleQueue.add(
      'start-campaign',
      { campaignId, scheduledAt: scheduledAt.toISOString() },
      {
        delay: delayMs,
        jobId: `schedule-${campaignId}`, // Prevent duplicates
      }
    );

    // Update campaign status
    campaignRepository.updateStatus(campaignId, 'scheduled');

    logger.info(`Campaign ${campaignId} scheduled for ${scheduledAt.toISOString()}`);
  }

  /**
   * Cancel scheduled campaign
   */
  async cancelSchedule(campaignId: string): Promise<boolean> {
    const jobId = `schedule-${campaignId}`;
    const job = await this.scheduleQueue.getJob(jobId);

    if (job) {
      await job.remove();
      campaignRepository.updateStatus(campaignId, 'draft');
      logger.info(`Schedule cancelled for campaign ${campaignId}`);
      return true;
    }

    return false;
  }

  /**
   * Reschedule campaign
   */
  async rescheduleCampaign(campaignId: string, newScheduledAt: Date): Promise<void> {
    // Cancel existing schedule
    await this.cancelSchedule(campaignId);
    
    // Schedule with new time
    await this.scheduleCampaign(campaignId, newScheduledAt);
  }

  // ============================================
  // Optimal Time Calculation
  // ============================================

  /**
   * Calculate optimal send time for a recipient
   */
  calculateOptimalTime(
    recipientTimezone: string,
    config: OptimalTimeConfig
  ): Date {
    const now = new Date();
    let optimalTime = new Date(now);

    // Convert to recipient's timezone
    const recipientOffset = this.getTimezoneOffset(recipientTimezone);
    const localOffset = now.getTimezoneOffset() * -60 * 1000; // Convert to ms
    
    // Adjust to preferred hour in recipient's timezone
    if (config.preferredHour !== undefined) {
      const currentHour = parseInt(
        optimalTime.toLocaleTimeString('en-US', { 
          timeZone: recipientTimezone,
          hour: '2-digit',
          hour12: false,
        })
      );
      
      const hourDiff = config.preferredHour - currentHour;
      optimalTime.setHours(optimalTime.getHours() + hourDiff);
    }

    // Avoid weekends if configured
    if (config.avoidWeekends) {
      const day = optimalTime.getDay();
      if (day === 0) { // Sunday
        optimalTime.setDate(optimalTime.getDate() + 1);
      } else if (day === 6) { // Saturday
        optimalTime.setDate(optimalTime.getDate() + 2);
      }
    }

    // Preferred day of week
    if (config.preferredDay !== undefined) {
      const currentDay = optimalTime.getDay();
      const dayDiff = config.preferredDay - currentDay;
      optimalTime.setDate(optimalTime.getDate() + dayDiff);
    }

    // If time has passed, move to next occurrence
    if (optimalTime <= now) {
      optimalTime.setDate(optimalTime.getDate() + 1);
    }

    return optimalTime;
  }

  private getTimezoneOffset(timezone: string): number {
    // Simplified - in production use a library like moment-timezone
    const offsets: Record<string, number> = {
      'America/New_York': -5,
      'America/Chicago': -6,
      'America/Denver': -7,
      'America/Los_Angeles': -8,
      'Europe/London': 0,
      'Europe/Paris': 1,
      'Europe/Berlin': 1,
      'Asia/Dubai': 4,
      'Asia/Singapore': 8,
      'Asia/Tokyo': 9,
      'Australia/Sydney': 11,
    };

    return offsets[timezone] || 0;
  }

  // ============================================
  // Batch Scheduling
  // ============================================

  /**
   * Schedule staggered sending for large campaigns
   * Distributes emails over time to avoid overwhelming servers
   */
  async scheduleStaggered(
    campaignId: string,
    options: {
      startAt: Date;
      endAt: Date;
      batchSize: number;
    }
  ): Promise<void> {
    const { startAt, endAt, batchSize } = options;
    const campaign = campaignRepository.findById(campaignId);
    
    if (!campaign) {
      throw new Error(`Campaign not found: ${campaignId}`);
    }

    const totalEmails = campaign.totalEmails;
    const durationMs = endAt.getTime() - startAt.getTime();
    const numBatches = Math.ceil(totalEmails / batchSize);
    const intervalMs = durationMs / numBatches;

    logger.info(`Scheduling staggered send: ${numBatches} batches over ${durationMs / 60000} minutes`);

    for (let i = 0; i < numBatches; i++) {
      const batchDelay = i * intervalMs;
      const batchStartAt = new Date(startAt.getTime() + batchDelay);

      await this.scheduleQueue.add(
        'start-batch',
        {
          campaignId,
          batchIndex: i,
          batchSize,
          startAt: batchStartAt.toISOString(),
        },
        {
          delay: batchStartAt.getTime() - Date.now(),
          jobId: `staggered-${campaignId}-${i}`,
        }
      );
    }
  }

  // ============================================
  // Recurring Campaigns
  // ============================================

  /**
   * Setup recurring campaign
   */
  async setupRecurring(
    baseCampaignId: string,
    config: ScheduleConfig
  ): Promise<string> {
    if (config.type !== 'recurring' || !config.recurring) {
      throw new Error('Invalid recurring config');
    }

    const jobId = `recurring-${baseCampaignId}`;

    // Calculate next run time
    const nextRun = this.calculateNextRun(config);

    await this.scheduleQueue.add(
      'recurring-campaign',
      {
        campaignId: baseCampaignId,
        config,
        occurrence: 1,
      },
      {
        delay: nextRun.getTime() - Date.now(),
        jobId,
      }
    );

    logger.info(`Recurring campaign setup: ${baseCampaignId}`);
    return jobId;
  }

  private calculateNextRun(config: ScheduleConfig, fromDate: Date = new Date()): Date {
    const { recurring } = config;
    if (!recurring) return config.scheduledAt;

    const next = new Date(fromDate);
    const interval = recurring.interval || 1;

    switch (recurring.frequency) {
      case 'daily':
        next.setDate(next.getDate() + interval);
        break;
      case 'weekly':
        next.setDate(next.getDate() + (7 * interval));
        break;
      case 'monthly':
        next.setMonth(next.getMonth() + interval);
        break;
    }

    // Set to preferred time
    next.setHours(
      config.scheduledAt.getHours(),
      config.scheduledAt.getMinutes(),
      0,
      0
    );

    return next;
  }

  // ============================================
  // Queries
  // ============================================

  /**
   * Get scheduled campaigns
   */
  async getScheduledCampaigns(): Promise<Array<{
    campaignId: string;
    scheduledAt: Date;
    jobId: string;
  }>> {
    const jobs = await this.scheduleQueue.getJobs(['delayed']);
    
    return jobs.map(job => ({
      campaignId: job.data.campaignId,
      scheduledAt: new Date(job.data.scheduledAt),
      jobId: job.id as string,
    }));
  }

  /**
   * Get upcoming schedules (next 24 hours)
   */
  async getUpcomingSchedules(): Promise<Array<{
    campaignId: string;
    scheduledAt: Date;
  }>> {
    const jobs = await this.scheduleQueue.getJobs(['delayed']);
    const now = Date.now();
    const tomorrow = now + (24 * 60 * 60 * 1000);

    return jobs
      .filter(job => {
        const delay = job.delay;
        const scheduledTime = now + delay;
        return scheduledTime <= tomorrow;
      })
      .map(job => ({
        campaignId: job.data.campaignId,
        scheduledAt: new Date(now + job.delay),
      }));
  }

  // ============================================
  // Cleanup
  // ============================================

  async close(): Promise<void> {
    await this.scheduleQueue.close();
  }
}

// ============================================
// Singleton
// ============================================

let schedulingService: SchedulingService | null = null;

export function getSchedulingService(): SchedulingService {
  if (!schedulingService) {
    schedulingService = new SchedulingService();
  }
  return schedulingService;
}

export default SchedulingService;
