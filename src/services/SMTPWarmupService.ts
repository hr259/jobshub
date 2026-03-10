/**
 * SMTP Warm-up Service
 * 
 * Features:
 * - Gradual volume increase for new SMTP servers
 * - Auto-escalation based on health score
 * - Daily limits with progressive increments
 * - Warm-up schedule tracking
 */

import { logger } from '../utils/logger';
import { getDatabase } from '../database/connection';

// ============================================
// Types
// ============================================

export interface WarmupConfig {
  smtpId: string;
  currentLimit: number;      // Current daily limit
  targetLimit: number;       // Target daily limit
  currentDay: number;        // Day in warm-up sequence
  healthScore: number;       // Current health (0-100)
  status: 'warming' | 'active' | 'paused' | 'failed';
  history: WarmupDay[];
}

export interface WarmupDay {
  day: number;
  limit: number;
  sent: number;
  failed: number;
  healthScore: number;
  date: string;
}

// ============================================
// Constants
// ============================================

const WARMUP_SCHEDULE = [
  { day: 1, limit: 50 },
  { day: 2, limit: 100 },
  { day: 3, limit: 250 },
  { day: 4, limit: 500 },
  { day: 5, limit: 1000 },
  { day: 6, limit: 2000 },
  { day: 7, limit: 4000 },
  { day: 8, limit: 6000 },
  { day: 9, limit: 8000 },
  { day: 10, limit: 10000 },
  { day: 11, limit: 15000 },
  { day: 12, limit: 20000 },
  { day: 13, limit: 30000 },
  { day: 14, limit: 50000 },
];

const HEALTH_THRESHOLD_GOOD = 90;
const HEALTH_THRESHOLD_ACCEPTABLE = 70;
const HEALTH_THRESHOLD_POOR = 50;

// ============================================
// Warm-up Service
// ============================================

export class SMTPWarmupService {
  private db = getDatabase();
  private warmupState: Map<string, WarmupConfig> = new Map();

  constructor() {
    this.initializeTable();
    this.loadWarmupStates();
    logger.info('SMTPWarmupService initialized');
  }

  private initializeTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS smtp_warmup (
        smtp_id TEXT PRIMARY KEY,
        current_limit INTEGER NOT NULL DEFAULT 50,
        target_limit INTEGER NOT NULL DEFAULT 50000,
        current_day INTEGER NOT NULL DEFAULT 1,
        health_score INTEGER NOT NULL DEFAULT 100,
        status TEXT NOT NULL DEFAULT 'warming',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE TABLE IF NOT EXISTS smtp_warmup_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        smtp_id TEXT NOT NULL,
        day INTEGER NOT NULL,
        limit_reached INTEGER NOT NULL,
        sent INTEGER NOT NULL DEFAULT 0,
        failed INTEGER NOT NULL DEFAULT 0,
        health_score INTEGER NOT NULL,
        date DATE NOT NULL,
        FOREIGN KEY (smtp_id) REFERENCES smtp_warmup(smtp_id)
      );
    `);
  }

  private loadWarmupStates(): void {
    const rows = this.db.prepare(`
      SELECT * FROM smtp_warmup
    `).all() as any[];

    for (const row of rows) {
      this.warmupState.set(row.smtp_id, {
        smtpId: row.smtp_id,
        currentLimit: row.current_limit,
        targetLimit: row.target_limit,
        currentDay: row.current_day,
        healthScore: row.health_score,
        status: row.status,
        history: this.loadHistory(row.smtp_id),
      });
    }
  }

  private loadHistory(smtpId: string): WarmupDay[] {
    return this.db.prepare(`
      SELECT day, limit_reached as limit, sent, failed, health_score, date
      FROM smtp_warmup_history
      WHERE smtp_id = ?
      ORDER BY day ASC
    `).all(smtpId) as WarmupDay[];
  }

  // ============================================
  // Core Logic
  // ============================================

  /**
   * Start warm-up for new SMTP server
   */
  startWarmup(smtpId: string, targetLimit: number = 50000): WarmupConfig {
    const existing = this.warmupState.get(smtpId);
    if (existing) {
      logger.warn(`SMTP ${smtpId} already in warm-up`);
      return existing;
    }

    const config: WarmupConfig = {
      smtpId,
      currentLimit: WARMUP_SCHEDULE[0].limit,
      targetLimit,
      currentDay: 1,
      healthScore: 100,
      status: 'warming',
      history: [],
    };

    this.warmupState.set(smtpId, config);

    this.db.prepare(`
      INSERT INTO smtp_warmup (smtp_id, current_limit, target_limit, current_day, health_score, status)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(smtpId, config.currentLimit, targetLimit, 1, 100, 'warming');

    logger.info(`Started warm-up for ${smtpId}: Day 1, Limit ${config.currentLimit}`);
    return config;
  }

  /**
   * Get current send limit for SMTP
   */
  getCurrentLimit(smtpId: string): number {
    const config = this.warmupState.get(smtpId);
    if (!config) return 0;
    if (config.status !== 'warming' && config.status !== 'active') return 0;
    
    return config.currentLimit;
  }

  /**
   * Record sent email and check if limit reached
   */
  recordSent(smtpId: string, success: boolean): void {
    const config = this.warmupState.get(smtpId);
    if (!config) return;

    const today = new Date().toISOString().split('T')[0];
    const todayHistory = config.history.find(h => h.date === today);

    if (todayHistory) {
      if (success) {
        todayHistory.sent++;
      } else {
        todayHistory.failed++;
      }
    } else {
      config.history.push({
        day: config.currentDay,
        limit: config.currentLimit,
        sent: success ? 1 : 0,
        failed: success ? 0 : 1,
        healthScore: config.healthScore,
        date: today,
      });
    }
  }

  /**
   * Progress to next day (called by cron job)
   */
  progressDay(smtpId: string): WarmupConfig | null {
    const config = this.warmupState.get(smtpId);
    if (!config || config.status !== 'warming') return null;

    // Save current day history
    const today = new Date().toISOString().split('T')[0];
    const todayStats = config.history.find(h => h.date === today);

    if (todayStats) {
      this.db.prepare(`
        INSERT INTO smtp_warmup_history (smtp_id, day, limit_reached, sent, failed, health_score, date)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(smtpId, config.currentDay, config.currentLimit, todayStats.sent, todayStats.failed, config.healthScore, today);
    }

    // Determine next day limit based on health
    config.currentDay++;
    
    if (config.currentDay > WARMUP_SCHEDULE.length) {
      // Warm-up complete
      config.status = 'active';
      config.currentLimit = config.targetLimit;
      logger.info(`Warm-up complete for ${smtpId}! Limit: ${config.targetLimit}`);
    } else {
      const schedule = WARMUP_SCHEDULE[config.currentDay - 1];
      
      // Adjust based on health score
      if (config.healthScore >= HEALTH_THRESHOLD_GOOD) {
        // Good health - can accelerate
        config.currentLimit = Math.min(schedule.limit * 1.2, config.targetLimit);
      } else if (config.healthScore >= HEALTH_THRESHOLD_ACCEPTABLE) {
        // Normal - follow schedule
        config.currentLimit = Math.min(schedule.limit, config.targetLimit);
      } else if (config.healthScore >= HEALTH_THRESHOLD_POOR) {
        // Poor - stay at current or reduce
        config.currentLimit = Math.min(config.currentLimit, schedule.limit);
      } else {
        // Very poor - pause warm-up
        config.status = 'paused';
        config.currentDay--; // Retry same day
        logger.warn(`Warm-up paused for ${smtpId} due to poor health: ${config.healthScore}`);
      }
    }

    // Update database
    this.db.prepare(`
      UPDATE smtp_warmup
      SET current_limit = ?, current_day = ?, status = ?, updated_at = CURRENT_TIMESTAMP
      WHERE smtp_id = ?
    `).run(config.currentLimit, config.currentDay, config.status, smtpId);

    this.warmupState.set(smtpId, config);

    logger.info(`Warm-up Day ${config.currentDay} for ${smtpId}: Limit ${config.currentLimit} (${config.status})`);
    return config;
  }

  /**
   * Update health score and adjust if needed
   */
  updateHealth(smtpId: string, healthScore: number): void {
    const config = this.warmupState.get(smtpId);
    if (!config) return;

    config.healthScore = healthScore;

    // Auto-pause if health drops significantly
    if (healthScore < HEALTH_THRESHOLD_POOR && config.status === 'warming') {
      config.status = 'paused';
      logger.warn(`Auto-paused warm-up for ${smtpId} due to low health: ${healthScore}`);
    }

    // Resume if health recovers
    if (healthScore >= HEALTH_THRESHOLD_ACCEPTABLE && config.status === 'paused') {
      config.status = 'warming';
      logger.info(`Resumed warm-up for ${smtpId}, health recovered: ${healthScore}`);
    }

    this.db.prepare(`
      UPDATE smtp_warmup SET health_score = ?, status = ? WHERE smtp_id = ?
    `).run(healthScore, config.status, smtpId);

    this.warmupState.set(smtpId, config);
  }

  /**
   * Mark as failed (permanent)
   */
  markFailed(smtpId: string): void {
    const config = this.warmupState.get(smtpId);
    if (!config) return;

    config.status = 'failed';
    this.db.prepare(`UPDATE smtp_warmup SET status = 'failed' WHERE smtp_id = ?`).run(smtpId);
    
    logger.error(`Warm-up failed for ${smtpId}`);
  }

  // ============================================
  // Queries
  // ============================================

  getWarmupStatus(smtpId: string): WarmupConfig | null {
    return this.warmupState.get(smtpId) || null;
  }

  getAllWarmupStatuses(): WarmupConfig[] {
    return Array.from(this.warmupState.values());
  }

  /**
   * Check if SMTP is ready for production use
   */
  isReady(smtpId: string): boolean {
    const config = this.warmupState.get(smtpId);
    if (!config) return false;
    return config.status === 'active';
  }

  /**
   * Get recommended wait time before next email
   */
  getRecommendedDelay(smtpId: string): number {
    const config = this.warmupState.get(smtpId);
    if (!config) return 1000;

    // Calculate based on daily limit
    const emailsPerSecond = config.currentLimit / 86400; // Spread across day
    const delayMs = Math.ceil(1000 / emailsPerSecond);

    return Math.max(delayMs, 100); // Minimum 100ms
  }
}

// ============================================
// Singleton
// ============================================

let warmupService: SMTPWarmupService | null = null;

export function getSMTPWarmupService(): SMTPWarmupService {
  if (!warmupService) {
    warmupService = new SMTPWarmupService();
  }
  return warmupService;
}

export default SMTPWarmupService;
