/**
 * BatchService - Connects Stream to Queue with Backpressure
 * 
 * Features:
 * - Async Generator consumption from better-sqlite3
 * - Backpressure: Pause when queue > 2000 jobs
 * - Bulk add to BullMQ (addBulk for performance)
 * - Progress tracking and graceful pause
 */

import Database from 'better-sqlite3';
import { Queue } from 'bullmq';
import Redis from 'ioredis';
import { logger } from '../utils/logger';
import { config } from '../config';

// ============================================
// Types
// ============================================

export interface BatchOptions {
  batchSize?: number;
  highWaterMark?: number;     // Pause when queue exceeds this
  lowWaterMark?: number;      // Resume when queue drops below this
  pauseMs?: number;           // Pause duration between checks
  onProgress?: (progress: BatchProgress) => void;
}

export interface BatchProgress {
  totalQueued: number;
  currentBatch: number;
  queueDepth: number;
  isPaused: boolean;
  memoryUsageMB: number;
  elapsedMs: number;
}

export interface EmailRecord {
  id: string;
  campaignId: string;
  recipient: string;
  subject: string;
  status: string;
  metadata?: string;
}

// ============================================
// Constants
// ============================================

const DEFAULT_BATCH_SIZE = 1000;
const DEFAULT_HIGH_WATER_MARK = 2000;
const DEFAULT_LOW_WATER_MARK = 1000;
const DEFAULT_PAUSE_MS = 1000;

// ============================================
// Batch Service
// ============================================

export class BatchService {
  private db: Database.Database;
  private queue: Queue;
  private redis: Redis;
  private isRunning: boolean = false;
  private isPaused: boolean = false;

  constructor(db: Database.Database, queue: Queue) {
    this.db = db;
    this.queue = queue;
    this.redis = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db,
    });

    logger.info('BatchService initialized');
  }

  // ============================================
  // Core Stream Processing
  // ============================================

  /**
   * Stream emails from database and queue them
   * Uses AsyncGenerator for memory efficiency
   */
  async streamToQueue(
    campaignId: string,
    options: BatchOptions = {}
  ): Promise<{ totalQueued: number; durationMs: number }> {
    const startTime = Date.now();
    const {
      batchSize = DEFAULT_BATCH_SIZE,
      highWaterMark = DEFAULT_HIGH_WATER_MARK,
      lowWaterMark = DEFAULT_LOW_WATER_MARK,
      pauseMs = DEFAULT_PAUSE_MS,
      onProgress,
    } = options;

    this.isRunning = true;
    let totalQueued = 0;
    let batchNumber = 0;

    logger.info(`Starting batch stream for campaign ${campaignId}`);

    try {
      // Use better-sqlite3's iterate() for streaming
      const stmt = this.db.prepare(`
        SELECT id, campaign_id, recipient, subject, status, metadata
        FROM emails
        WHERE campaign_id = ? AND status = 'pending'
        ORDER BY created_at ASC
      `);

      const iterator = stmt.iterate(campaignId) as IterableIterator<EmailRecord>;
      let currentBatch: EmailRecord[] = [];

      for (const record of iterator) {
        if (!this.isRunning) {
          logger.info('Batch processing stopped gracefully');
          break;
        }

        // Check backpressure
        const queueDepth = await this.getQueueDepth();
        
        if (queueDepth >= highWaterMark) {
          this.isPaused = true;
          logger.warn(`Backpressure: Queue at ${queueDepth}, pausing...`);

          // Wait for queue to drain
          while (queueDepth >= lowWaterMark) {
            await this.sleep(pauseMs);
            
            if (!this.isRunning) break;
            
            const newDepth = await this.getQueueDepth();
            if (newDepth < lowWaterMark) {
              this.isPaused = false;
              logger.info(`Resuming: Queue at ${newDepth}`);
              break;
            }
          }
        }

        if (!this.isRunning) break;

        // Add to current batch
        currentBatch.push(record);

        // Process batch when full
        if (currentBatch.length >= batchSize) {
          await this.processBatch(currentBatch, campaignId);
          totalQueued += currentBatch.length;
          batchNumber++;

          // Report progress
          const progress: BatchProgress = {
            totalQueued,
            currentBatch: batchNumber,
            queueDepth: await this.getQueueDepth(),
            isPaused: this.isPaused,
            memoryUsageMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
            elapsedMs: Date.now() - startTime,
          };

          if (onProgress) {
            onProgress(progress);
          }

          // Log every 10k
          if (totalQueued % 10000 === 0) {
            logger.info(`Progress: ${totalQueued} emails queued, Memory: ${progress.memoryUsageMB}MB`);
          }

          currentBatch = [];
        }
      }

      // Process remaining records
      if (currentBatch.length > 0) {
        await this.processBatch(currentBatch, campaignId);
        totalQueued += currentBatch.length;
      }

      const durationMs = Date.now() - startTime;
      logger.info(`Batch stream completed: ${totalQueued} emails in ${durationMs}ms`);

      return { totalQueued, durationMs };
    } catch (error) {
      logger.error('Batch stream failed:', error);
      throw error;
    } finally {
      this.isRunning = false;
      this.isPaused = false;
    }
  }

  // ============================================
  // Alternative: Async Generator Approach
  // ============================================

  /**
   * Create an async generator for external consumption
   * Caller is responsible for backpressure handling
   */
  async *streamEmails(
    campaignId: string,
    batchSize: number = 1000
  ): AsyncGenerator<EmailRecord[], void, unknown> {
    const stmt = this.db.prepare(`
      SELECT id, campaign_id, recipient, subject, status, metadata
      FROM emails
      WHERE campaign_id = ? AND status = 'pending'
      ORDER BY created_at ASC
    `);

    const iterator = stmt.iterate(campaignId) as IterableIterator<EmailRecord>;
    let batch: EmailRecord[] = [];

    for (const record of iterator) {
      batch.push(record);

      if (batch.length >= batchSize) {
        yield batch;
        batch = [];
      }
    }

    if (batch.length > 0) {
      yield batch;
    }
  }

  // ============================================
  // Batch Processing
  // ============================================

  private async processBatch(
    records: EmailRecord[],
    campaignId: string
  ): Promise<void> {
    // Prepare jobs for BullMQ
    const jobs = records.map(record => ({
      name: 'send-email',
      data: {
        emailId: record.id,
        campaignId,
        recipient: record.recipient,
        subject: record.subject,
        metadata: record.metadata ? JSON.parse(record.metadata) : undefined,
      },
      opts: {
        jobId: `email-${record.id}`,
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
      },
    }));

    // Use addBulk for better performance
    await this.queue.addBulk(jobs);

    // Mark as queued in database
    this.markAsQueued(records.map(r => r.id));
  }

  private markAsQueued(emailIds: string[]): void {
    // Use chunked update for performance
    const CHUNK_SIZE = 1000;
    
    for (let i = 0; i < emailIds.length; i += CHUNK_SIZE) {
      const chunk = emailIds.slice(i, i + CHUNK_SIZE);
      const placeholders = chunk.map(() => '?').join(',');
      
      this.db.prepare(`
        UPDATE emails
        SET status = 'queued', updated_at = datetime('now')
        WHERE id IN (${placeholders}) AND status = 'pending'
      `).run(...chunk);
    }
  }

  // ============================================
  // Queue Management
  // ============================================

  private async getQueueDepth(): Promise<number> {
    const waiting = await this.queue.getWaitingCount();
    const delayed = await this.queue.getDelayedCount();
    return waiting + delayed;
  }

  async waitForQueueDrain(timeoutMs: number = 60000): Promise<void> {
    const startTime = Date.now();
    
    while (true) {
      const depth = await this.getQueueDepth();
      
      if (depth === 0) {
        return;
      }

      if (Date.now() - startTime > timeoutMs) {
        throw new Error('Timeout waiting for queue drain');
      }

      await this.sleep(1000);
    }
  }

  // ============================================
  // Control Methods
  // ============================================

  stop(): void {
    logger.info('Stopping batch service...');
    this.isRunning = false;
  }

  pause(): void {
    this.isPaused = true;
    logger.info('Batch service paused');
  }

  resume(): void {
    this.isPaused = false;
    logger.info('Batch service resumed');
  }

  getStatus(): { isRunning: boolean; isPaused: boolean } {
    return {
      isRunning: this.isRunning,
      isPaused: this.isPaused,
    };
  }

  // ============================================
  // Utilities
  // ============================================

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ============================================
  // Cleanup
  // ============================================

  async close(): Promise<void> {
    this.stop();
    await this.redis.quit();
    logger.info('BatchService closed');
  }
}

// ============================================
// Factory
// ============================================

export function createBatchService(db: Database.Database, queue: Queue): BatchService {
  return new BatchService(db, queue);
}

export default BatchService;
