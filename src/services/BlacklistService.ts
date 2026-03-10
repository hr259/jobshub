/**
 * Blacklist Service - Manage suppressed emails (bounces, complaints, unsubscribes)
 * 
 * Features:
 * - Automatic blacklist on hard bounce
 * - Manual blacklist/unblacklist
 * - Reason tracking (bounce, complaint, unsubscribe, manual)
 * - TTL for temporary bounces (soft bounces)
 * - Bulk import/export
 */

import { getDatabase } from '../database/connection';
import { logger } from '../utils/logger';

// ============================================
// Types
// ============================================

export type BlacklistReason = 'hard_bounce' | 'soft_bounce' | 'complaint' | 'unsubscribe' | 'manual';

export interface BlacklistEntry {
  id: number;
  email: string;
  reason: BlacklistReason;
  metadata: string | null; // JSON string
  sourceCampaignId: string | null;
  expiresAt: string | null; // For soft bounces
  createdAt: string;
}

export interface BlacklistStats {
  total: number;
  byReason: Record<BlacklistReason, number>;
  recentAdditions: number; // Last 24 hours
}

// ============================================
// Blacklist Service
// ============================================

export class BlacklistService {
  private db = getDatabase();

  constructor() {
    this.initializeTable();
    logger.info('BlacklistService initialized');
  }

  private initializeTable(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS blacklist (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE,
        reason TEXT NOT NULL CHECK (reason IN ('hard_bounce', 'soft_bounce', 'complaint', 'unsubscribe', 'manual')),
        metadata TEXT,
        source_campaign_id TEXT,
        expires_at DATETIME,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
      );

      CREATE INDEX IF NOT EXISTS idx_blacklist_email ON blacklist(email);
      CREATE INDEX IF NOT EXISTS idx_blacklist_reason ON blacklist(reason);
      CREATE INDEX IF NOT EXISTS idx_blacklist_created ON blacklist(created_at);
    `);
  }

  // ============================================
  // Add to Blacklist
  // ============================================

  /**
   * Add email to blacklist
   */
  add(
    email: string, 
    reason: BlacklistReason,
    options: {
      sourceCampaignId?: string;
      metadata?: Record<string, unknown>;
      ttlHours?: number; // For soft bounces - auto remove after X hours
    } = {}
  ): void {
    const { sourceCampaignId, metadata, ttlHours } = options;
    
    const expiresAt = ttlHours 
      ? new Date(Date.now() + ttlHours * 60 * 60 * 1000).toISOString()
      : null;

    try {
      this.db.prepare(`
        INSERT INTO blacklist (email, reason, metadata, source_campaign_id, expires_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(email) DO UPDATE SET
          reason = excluded.reason,
          metadata = excluded.metadata,
          source_campaign_id = excluded.source_campaign_id,
          expires_at = excluded.expires_at,
          created_at = CURRENT_TIMESTAMP
      `).run(
        email.toLowerCase().trim(),
        reason,
        metadata ? JSON.stringify(metadata) : null,
        sourceCampaignId || null,
        expiresAt
      );

      logger.info(`Email blacklisted: ${email} (${reason})`);
    } catch (error) {
      logger.error(`Failed to blacklist email ${email}:`, error);
      throw error;
    }
  }

  /**
   * Process bounce event
   */
  processBounce(
    email: string,
    bounceType: 'hard' | 'soft',
    options: {
      campaignId?: string;
      smtpResponse?: string;
      bounceCode?: string;
    } = {}
  ): void {
    const reason: BlacklistReason = bounceType === 'hard' ? 'hard_bounce' : 'soft_bounce';
    
    // Soft bounces get a 7-day TTL (might resolve)
    const ttlHours = bounceType === 'soft' ? 24 * 7 : undefined;

    this.add(email, reason, {
      sourceCampaignId: options.campaignId,
      metadata: {
        smtpResponse: options.smtpResponse,
        bounceCode: options.bounceCode,
        bounceType,
      },
      ttlHours,
    });

    logger.warn(`Bounce processed: ${email} (${bounceType})`);
  }

  /**
   * Process complaint (spam report)
   */
  processComplaint(
    email: string,
    options: {
      campaignId?: string;
      complaintType?: string;
      provider?: string;
    } = {}
  ): void {
    this.add(email, 'complaint', {
      sourceCampaignId: options.campaignId,
      metadata: {
        complaintType: options.complaintType,
        provider: options.provider,
      },
    });

    logger.warn(`Complaint processed: ${email}`);
  }

  /**
   * Process unsubscribe request
   */
  processUnsubscribe(
    email: string,
    options: {
      campaignId?: string;
      source?: 'email_link' | 'preference_center' | 'manual';
    } = {}
  ): void {
    this.add(email, 'unsubscribe', {
      sourceCampaignId: options.campaignId,
      metadata: {
        unsubscribeSource: options.source,
      },
    });

    logger.info(`Unsubscribe processed: ${email}`);
  }

  // ============================================
  // Check Blacklist
  // ============================================

  /**
   * Check if email is blacklisted
   */
  isBlacklisted(email: string): { blacklisted: boolean; reason?: BlacklistReason; expiresAt?: string } {
    // Clean up expired entries first
    this.cleanupExpired();

    const row = this.db.prepare(`
      SELECT reason, expires_at FROM blacklist 
      WHERE email = ? AND (expires_at IS NULL OR expires_at > datetime('now'))
    `).get(email.toLowerCase().trim()) as { reason: BlacklistReason; expires_at: string } | undefined;

    if (row) {
      return {
        blacklisted: true,
        reason: row.reason,
        expiresAt: row.expires_at,
      };
    }

    return { blacklisted: false };
  }

  /**
   * Check multiple emails at once
   */
  checkMany(emails: string[]): Map<string, { blacklisted: boolean; reason?: BlacklistReason }> {
    this.cleanupExpired();

    const results = new Map<string, { blacklisted: boolean; reason?: BlacklistReason }>();
    
    // Mark all as not blacklisted initially
    for (const email of emails) {
      results.set(email.toLowerCase().trim(), { blacklisted: false });
    }

    // Query in batches to avoid too many parameters
    const batchSize = 100;
    for (let i = 0; i < emails.length; i += batchSize) {
      const batch = emails.slice(i, i + batchSize);
      const placeholders = batch.map(() => '?').join(',');
      
      const rows = this.db.prepare(`
        SELECT email, reason FROM blacklist 
        WHERE email IN (${placeholders})
          AND (expires_at IS NULL OR expires_at > datetime('now'))
      `).all(...batch.map(e => e.toLowerCase().trim())) as Array<{ email: string; reason: BlacklistReason }>;

      for (const row of rows) {
        results.set(row.email, { blacklisted: true, reason: row.reason });
      }
    }

    return results;
  }

  /**
   * Filter out blacklisted emails from a list
   */
  filterBlacklisted(emails: string[]): {
    valid: string[];
    blacklisted: Array<{ email: string; reason: BlacklistReason }>;
  } {
    const checkResults = this.checkMany(emails);
    
    const valid: string[] = [];
    const blacklisted: Array<{ email: string; reason: BlacklistReason }> = [];

    for (const [email, result] of checkResults.entries()) {
      if (result.blacklisted) {
        blacklisted.push({ email, reason: result.reason! });
      } else {
        valid.push(email);
      }
    }

    return { valid, blacklisted };
  }

  // ============================================
  // Remove from Blacklist
  // ============================================

  /**
   * Remove email from blacklist
   */
  remove(email: string): boolean {
    const result = this.db.prepare(`
      DELETE FROM blacklist WHERE email = ?
    `).run(email.toLowerCase().trim());

    const removed = result.changes > 0;
    if (removed) {
      logger.info(`Email removed from blacklist: ${email}`);
    }
    
    return removed;
  }

  /**
   * Remove multiple emails
   */
  removeMany(emails: string[]): number {
    const placeholders = emails.map(() => '?').join(',');
    const result = this.db.prepare(`
      DELETE FROM blacklist WHERE email IN (${placeholders})
    `).run(...emails.map(e => e.toLowerCase().trim()));

    logger.info(`Removed ${result.changes} emails from blacklist`);
    return result.changes;
  }

  // ============================================
  // Statistics & Reporting
  // ============================================

  getStats(): BlacklistStats {
    const total = this.db.prepare(`
      SELECT COUNT(*) as count FROM blacklist 
      WHERE expires_at IS NULL OR expires_at > datetime('now')
    `).get() as { count: number };

    const byReason = this.db.prepare(`
      SELECT reason, COUNT(*) as count 
      FROM blacklist 
      WHERE expires_at IS NULL OR expires_at > datetime('now')
      GROUP BY reason
    `).all() as Array<{ reason: BlacklistReason; count: number }>;

    const recent = this.db.prepare(`
      SELECT COUNT(*) as count FROM blacklist 
      WHERE created_at > datetime('now', '-1 day')
    `).get() as { count: number };

    const reasonMap: Record<BlacklistReason, number> = {
      hard_bounce: 0,
      soft_bounce: 0,
      complaint: 0,
      unsubscribe: 0,
      manual: 0,
    };

    for (const row of byReason) {
      reasonMap[row.reason] = row.count;
    }

    return {
      total: total.count,
      byReason: reasonMap,
      recentAdditions: recent.count,
    };
  }

  getEntries(options: {
    reason?: BlacklistReason;
    limit?: number;
    offset?: number;
  } = {}): BlacklistEntry[] {
    let sql = `
      SELECT * FROM blacklist 
      WHERE 1=1
    `;
    const params: any[] = [];

    if (options.reason) {
      sql += ' AND reason = ?';
      params.push(options.reason);
    }

    sql += ' AND (expires_at IS NULL OR expires_at > datetime(\'now\'))';
    sql += ' ORDER BY created_at DESC';

    if (options.limit) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }

    if (options.offset) {
      sql += ' OFFSET ?';
      params.push(options.offset);
    }

    const rows = this.db.prepare(sql).all(...params);

    return rows.map((row: any) => ({
      id: row.id,
      email: row.email,
      reason: row.reason,
      metadata: row.metadata,
      sourceCampaignId: row.source_campaign_id,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    }));
  }

  // ============================================
  // Import/Export
  // ============================================

  /**
   * Export blacklist as CSV
   */
  exportCSV(): string {
    const entries = this.getEntries({ limit: 100000 });
    
    const headers = ['email', 'reason', 'created_at', 'source_campaign_id'];
    const rows = entries.map(e => [e.email, e.reason, e.createdAt, e.sourceCampaignId || '']);

    return [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
  }

  /**
   * Import emails to blacklist
   */
  importCSV(csvContent: string, defaultReason: BlacklistReason = 'manual'): {
    imported: number;
    errors: number;
  } {
    const lines = csvContent.split('\n').filter(l => l.trim());
    let imported = 0;
    let errors = 0;

    // Skip header
    const startIndex = lines[0].includes('email') ? 1 : 0;

    for (let i = startIndex; i < lines.length; i++) {
      const email = lines[i].split(',')[0].trim().toLowerCase();
      
      if (!email || !email.includes('@')) {
        errors++;
        continue;
      }

      try {
        this.add(email, defaultReason);
        imported++;
      } catch (error) {
        errors++;
      }
    }

    logger.info(`Blacklist import completed: ${imported} imported, ${errors} errors`);
    return { imported, errors };
  }

  // ============================================
  // Maintenance
  // ============================================

  /**
   * Clean up expired entries (soft bounces)
   */
  cleanupExpired(): number {
    const result = this.db.prepare(`
      DELETE FROM blacklist 
      WHERE expires_at IS NOT NULL AND expires_at < datetime('now')
    `).run();

    if (result.changes > 0) {
      logger.debug(`Cleaned up ${result.changes} expired blacklist entries`);
    }

    return result.changes;
  }

  /**
   * Purge old entries permanently
   */
  purgeOld(days: number = 365): number {
    const result = this.db.prepare(`
      DELETE FROM blacklist 
      WHERE created_at < datetime('now', '-${days} days')
    `).run();

    logger.info(`Purged ${result.changes} old blacklist entries`);
    return result.changes;
  }
}

// ============================================
// Singleton
// ============================================

let blacklistService: BlacklistService | null = null;

export function getBlacklistService(): BlacklistService {
  if (!blacklistService) {
    blacklistService = new BlacklistService();
  }
  return blacklistService;
}

export default BlacklistService;
