/**
 * Bloom Filter Service - Ultra-fast blacklist checking
 * 
 * Features:
 * - O(1) lookup time
 * - Constant memory usage regardless of blacklist size
 * - Probabilistic: May have false positives (but no false negatives)
 * - Perfect for filtering before DB lookup
 */

import Redis from 'ioredis';
import { config } from '../config';
import { logger } from '../utils/logger';

// ============================================
// Bloom Filter Implementation using Redis
// ============================================

export class BloomFilterService {
  private redis: Redis;
  private readonly BLOOM_KEY = 'email:blacklist:bloom';
  private readonly BLOOM_SETTINGS = {
    errorRate: 0.001,    // 0.1% false positive rate
    initialSize: 100000, // Initial capacity
  };

  constructor() {
    this.redis = new Redis({
      host: config.redis.host,
      port: config.redis.port,
      password: config.redis.password,
      db: config.redis.db,
    });

    this.initializeBloomFilter();
    logger.info('BloomFilterService initialized');
  }

  // ============================================
  // Initialization
  // ============================================

  private async initializeBloomFilter(): Promise<void> {
    try {
      // Check if RedisBloom module is available
      const result = await this.redis.call('BF.RESERVE', this.BLOOM_KEY, 
        this.BLOOM_SETTINGS.errorRate, 
        this.BLOOM_SETTINGS.initialSize
      ) as string;

      if (result === 'OK') {
        logger.info(`Bloom filter created with error rate ${this.BLOOM_SETTINGS.errorRate}`);
      }
    } catch (error: any) {
      // Filter may already exist
      if (error.message?.includes('item exists')) {
        logger.debug('Bloom filter already exists');
      } else {
        logger.warn('RedisBloom module not available, using fallback:', error.message);
      }
    }
  }

  // ============================================
  // Core Operations
  // ============================================

  /**
   * Add email to bloom filter
   * O(1) time complexity
   */
  async add(email: string): Promise<void> {
    const normalizedEmail = email.toLowerCase().trim();
    
    try {
      await this.redis.call('BF.ADD', this.BLOOM_KEY, normalizedEmail);
    } catch (error) {
      // Fallback: store in Set if Bloom not available
      await this.redis.sadd(`${this.BLOOM_KEY}:fallback`, normalizedEmail);
    }
  }

  /**
   * Add multiple emails at once
   */
  async addMany(emails: string[]): Promise<void> {
    if (emails.length === 0) return;

    const normalizedEmails = emails.map(e => e.toLowerCase().trim());

    try {
      // Use BF.MAdd for batch insert
      const args = [this.BLOOM_KEY, ...normalizedEmails];
      await this.redis.call('BF.MAdd', ...args);
    } catch (error) {
      // Fallback: pipeline SADD
      const pipeline = this.redis.pipeline();
      for (const email of normalizedEmails) {
        pipeline.sadd(`${this.BLOOM_KEY}:fallback`, email);
      }
      await pipeline.exec();
    }
  }

  /**
   * Check if email might be blacklisted
   * O(1) time complexity
   * Returns: { mightBeBlacklisted: boolean, isDefinitive: boolean }
   */
  async check(email: string): Promise<{ 
    mightBeBlacklisted: boolean; 
    isDefinitive: boolean;
    probability: number;
  }> {
    const normalizedEmail = email.toLowerCase().trim();

    try {
      const result = await this.redis.call('BF.EXISTS', this.BLOOM_KEY, normalizedEmail) as number;
      
      return {
        mightBeBlacklisted: result === 1,
        isDefinitive: result === 0, // If 0, definitely NOT in set
        probability: result === 1 ? this.BLOOM_SETTINGS.errorRate : 0,
      };
    } catch (error) {
      // Fallback: Check Set
      const exists = await this.redis.sismember(`${this.BLOOM_KEY}:fallback`, normalizedEmail);
      return {
        mightBeBlacklisted: exists === 1,
        isDefinitive: true,
        probability: 0,
      };
    }
  }

  /**
   * Check multiple emails
   */
  async checkMany(emails: string[]): Promise<Map<string, { 
    mightBeBlacklisted: boolean; 
    isDefinitive: boolean;
  }>> {
    const normalizedEmails = emails.map(e => e.toLowerCase().trim());
    const results = new Map<string, { mightBeBlacklisted: boolean; isDefinitive: boolean }>();

    try {
      // Use BF.MEXISTS for batch check
      const args = [this.BLOOM_KEY, ...normalizedEmails];
      const bloomResults = await this.redis.call('BF.MEXISTS', ...args) as number[];

      normalizedEmails.forEach((email, index) => {
        const exists = bloomResults[index];
        results.set(email, {
          mightBeBlacklisted: exists === 1,
          isDefinitive: exists === 0,
        });
      });
    } catch (error) {
      // Fallback: Pipeline SMISMEMBER
      const pipeline = this.redis.pipeline();
      for (const email of normalizedEmails) {
        pipeline.sismember(`${this.BLOOM_KEY}:fallback`, email);
      }
      const pipelineResults = await pipeline.exec();

      normalizedEmails.forEach((email, index) => {
        const exists = pipelineResults?.[index]?.[1] as number;
        results.set(email, {
          mightBeBlacklisted: exists === 1,
          isDefinitive: true,
        });
      });
    }

    return results;
  }

  // ============================================
  // Advanced Operations
  // ============================================

  /**
   * Get filter info
   */
  async getInfo(): Promise<{
    capacity: number;
    size: number;
    errorRate: number;
    itemsInserted: number;
  } | null> {
    try {
      const info = await this.redis.call('BF.INFO', this.BLOOM_KEY) as string[];
      
      // Parse response array
      const result: any = {};
      for (let i = 0; i < info.length; i += 2) {
        const key = info[i];
        const value = info[i + 1];
        result[key] = value;
      }

      return {
        capacity: parseInt(result.Capacity),
        size: parseInt(result.Size),
        errorRate: parseFloat(result['Error rate']),
        itemsInserted: parseInt(result['Number of items inserted']),
      };
    } catch (error) {
      // Fallback: Get Set info
      const count = await this.redis.scard(`${this.BLOOM_KEY}:fallback`);
      return {
        capacity: count,
        size: count,
        errorRate: 0,
        itemsInserted: count,
      };
    }
  }

  /**
   * Rebuild bloom filter from database
   */
  async rebuildFromDatabase(getBlacklistEmails: () => Promise<string[]>): Promise<void> {
    logger.info('Rebuilding bloom filter from database...');

    // Delete existing
    await this.redis.del(this.BLOOM_KEY);
    await this.redis.del(`${this.BLOOM_KEY}:fallback`);

    // Recreate
    await this.initializeBloomFilter();

    // Get all blacklisted emails
    const emails = await getBlacklistEmails();
    
    // Add in batches
    const BATCH_SIZE = 10000;
    for (let i = 0; i < emails.length; i += BATCH_SIZE) {
      const batch = emails.slice(i, i + BATCH_SIZE);
      await this.addMany(batch);
      
      if ((i + batch.length) % 50000 === 0) {
        logger.info(`Bloom filter rebuild: ${i + batch.length}/${emails.length}`);
      }
    }

    logger.info(`Bloom filter rebuilt with ${emails.length} emails`);
  }

  /**
   * Get approximate count of items
   */
  async count(): Promise<number> {
    try {
      const info = await this.getInfo();
      return info?.itemsInserted || 0;
    } catch (error) {
      return await this.redis.scard(`${this.BLOOM_KEY}:fallback`);
    }
  }

  // ============================================
  // Two-Stage Filter Pattern
  // ============================================

  /**
   * Two-stage filtering:
   * 1. Fast Bloom Filter check (may have false positives)
   * 2. Slow DB check (definitive) only if Bloom says "maybe"
   * 
   * This reduces DB load by 99.9% while maintaining accuracy
   */
  async twoStageCheck(
    email: string,
    dbCheck: (email: string) => Promise<boolean>
  ): Promise<{ blacklisted: boolean; checkedInDB: boolean }> {
    // Stage 1: Fast Bloom check
    const bloomResult = await this.check(email);
    
    if (!bloomResult.mightBeBlacklisted) {
      // Definitely not blacklisted
      return { blacklisted: false, checkedInDB: false };
    }

    // Stage 2: Definitive DB check (only for potential matches)
    const dbResult = await dbCheck(email);
    
    return { blacklisted: dbResult, checkedInDB: true };
  }

  /**
   * Batch two-stage check
   */
  async twoStageCheckMany(
    emails: string[],
    dbCheck: (emails: string[]) => Promise<Map<string, boolean>>
  ): Promise<{
    blacklisted: string[];
    clean: string[];
    dbChecksPerformed: number;
    bloomOnlyChecks: number;
  }> {
    const bloomResults = await this.checkMany(emails);
    
    const potentialMatches: string[] = [];
    const definitelyClean: string[] = [];

    for (const [email, result] of bloomResults.entries()) {
      if (result.mightBeBlacklisted) {
        potentialMatches.push(email);
      } else {
        definitelyClean.push(email);
      }
    }

    // DB check only for potential matches
    const dbResults = potentialMatches.length > 0 
      ? await dbCheck(potentialMatches)
      : new Map<string, boolean>();

    const confirmedBlacklisted: string[] = [];
    for (const [email, isBlacklisted] of dbResults.entries()) {
      if (isBlacklisted) {
        confirmedBlacklisted.push(email);
      } else {
        // False positive from Bloom filter
        definitelyClean.push(email);
      }
    }

    return {
      blacklisted: confirmedBlacklisted,
      clean: definitelyClean,
      dbChecksPerformed: potentialMatches.length,
      bloomOnlyChecks: definitelyClean.length,
    };
  }

  // ============================================
  // Cleanup
  // ============================================

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

// ============================================
// Singleton
// ============================================

let bloomFilterService: BloomFilterService | null = null;

export function getBloomFilterService(): BloomFilterService {
  if (!bloomFilterService) {
    bloomFilterService = new BloomFilterService();
  }
  return bloomFilterService;
}

export default BloomFilterService;
