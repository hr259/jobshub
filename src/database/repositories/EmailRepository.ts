/**
 * EmailRepo - Streaming Repository with better-sqlite3
 * 
 * Features:
 * - stmt.iterate() for memory-efficient streaming
 * - Async Generators
 * - Bulk operations
 * - No loading entire dataset into memory
 */

import Database from 'better-sqlite3';
import { nanoid } from 'nanoid';
import { logger } from '../../utils/logger';

// ============================================
// Types
// ============================================

export interface Email {
  id: string;
  campaignId: string;
  recipient: string;
  subject: string;
  status: 'pending' | 'queued' | 'sending' | 'sent' | 'failed' | 'bounced';
  smtpId?: string;
  messageId?: string;
  sentAt?: string;
  errorMessage?: string;
  metadata?: string;
  createdAt: string;
}

export interface CreateEmailInput {
  campaignId: string;
  recipient: string;
  subject: string;
  metadata?: Record<string, unknown>;
}

// ============================================
// Email Repository
// ============================================

export class EmailRepo {
  private db: Database.Database;
  private readonly CHUNK_SIZE = 5000;

  constructor(db: Database.Database) {
    this.db = db;
  }

  // ============================================
  // Streaming Query (Memory Efficient)
  // ============================================

  /**
   * Stream emails using stmt.iterate()
   * Memory usage stays constant regardless of dataset size
   */
  *streamByCampaign(campaignId: string, status?: Email['status']): Generator<Email, void, unknown> {
    let sql = `
      SELECT id, campaign_id, recipient, subject, status,
             smtp_id, message_id, sent_at, error_message, metadata, created_at
      FROM emails
      WHERE campaign_id = ?
    `;
    const params: (string | number)[] = [campaignId];

    if (status) {
      sql += ' AND status = ?';
      params.push(status);
    }

    sql += ' ORDER BY created_at ASC';

    const stmt = this.db.prepare(sql);
    
    logger.debug(`Starting email stream for campaign ${campaignId}`);

    for (const row of stmt.iterate(...params)) {
      yield this.mapRowToEmail(row as any);
    }
  }

  /**
   * Stream as batches (for processing)
   */
  *streamBatches(campaignId: string, batchSize: number = 1000, status?: Email['status']): Generator<Email[], void, unknown> {
    const iterator = this.streamByCampaign(campaignId, status);
    let batch: Email[] = [];

    for (const email of iterator) {
      batch.push(email);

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
  // Async Iterator (for async/await loops)
  // ============================================

  async *streamAsync(campaignId: string, status?: Email['status']): AsyncGenerator<Email, void, unknown> {
    for (const email of this.streamByCampaign(campaignId, status)) {
      yield email;
    }
  }

  async *streamBatchesAsync(campaignId: string, batchSize: number = 1000, status?: Email['status']): AsyncGenerator<Email[], void, unknown> {
    for (const batch of this.streamBatches(campaignId, batchSize, status)) {
      yield batch;
    }
  }

  // ============================================
  // CRUD Operations
  // ============================================

  create(input: CreateEmailInput): Email {
    const id = nanoid();
    const now = new Date().toISOString();

    this.db.prepare(`
      INSERT INTO emails (id, campaign_id, recipient, subject, status, metadata, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `).run(
      id,
      input.campaignId,
      input.recipient,
      input.subject,
      input.metadata ? JSON.stringify(input.metadata) : null,
      now
    );

    return {
      id,
      campaignId: input.campaignId,
      recipient: input.recipient,
      subject: input.subject,
      status: 'pending',
      metadata: input.metadata ? JSON.stringify(input.metadata) : undefined,
      createdAt: now,
    };
  }

  createMany(campaignId: string, recipients: string[], subject: string, metadata?: Record<string, unknown>): number {
    const metadataStr = metadata ? JSON.stringify(metadata) : null;
    const now = new Date().toISOString();

    const insert = this.db.prepare(`
      INSERT INTO emails (id, campaign_id, recipient, subject, status, metadata, created_at)
      VALUES (?, ?, ?, ?, 'pending', ?, ?)
    `);

    const insertMany = this.db.transaction(() => {
      for (const recipient of recipients) {
        insert.run(nanoid(), campaignId, recipient, subject, metadataStr, now);
      }
    });

    insertMany();

    logger.info(`Created ${recipients.length} emails for campaign ${campaignId}`);
    return recipients.length;
  }

  // Ultra-fast bulk insert
  createManyBulk(campaignId: string, recipients: string[], subject: string, metadata?: Record<string, unknown>): number {
    const metadataStr = metadata ? JSON.stringify(metadata) : null;
    const now = new Date().toISOString();

    this.db.transaction(() => {
      for (let i = 0; i < recipients.length; i += this.CHUNK_SIZE) {
        const chunk = recipients.slice(i, i + this.CHUNK_SIZE);
        
        // Build multi-value INSERT
        const values = chunk.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
        const params: any[] = [];
        
        for (const recipient of chunk) {
          params.push(nanoid(), campaignId, recipient, subject, 'pending', metadataStr, now);
        }

        this.db.prepare(`
          INSERT INTO emails (id, campaign_id, recipient, subject, status, metadata, created_at)
          VALUES ${values}
        `).run(...params);

        if ((i + chunk.length) % 10000 === 0) {
          logger.debug(`Bulk insert progress: ${i + chunk.length}/${recipients.length}`);
        }
      }
    })();

    logger.info(`Bulk created ${recipients.length} emails for campaign ${campaignId}`);
    return recipients.length;
  }

  findById(id: string): Email | null {
    const row = this.db.prepare(`
      SELECT id, campaign_id, recipient, subject, status,
             smtp_id, message_id, sent_at, error_message, metadata, created_at
      FROM emails
      WHERE id = ?
    `).get(id);

    return row ? this.mapRowToEmail(row as any) : null;
  }

  findByCampaign(campaignId: string, options: { status?: Email['status']; limit?: number; offset?: number } = {}): Email[] {
    let sql = `
      SELECT id, campaign_id, recipient, subject, status,
             smtp_id, message_id, sent_at, error_message, metadata, created_at
      FROM emails
      WHERE campaign_id = ?
    `;
    const params: any[] = [campaignId];

    if (options.status) {
      sql += ' AND status = ?';
      params.push(options.status);
    }

    sql += ' ORDER BY created_at ASC';

    if (options.limit) {
      sql += ' LIMIT ?';
      params.push(options.limit);
    }

    if (options.offset) {
      sql += ' OFFSET ?';
      params.push(options.offset);
    }

    const rows = this.db.prepare(sql).all(...params);
    return rows.map(row => this.mapRowToEmail(row as any));
  }

  updateStatus(id: string, status: Email['status'], options: { smtpId?: string; messageId?: string; errorMessage?: string } = {}): void {
    this.db.prepare(`
      UPDATE emails
      SET status = ?,
          smtp_id = COALESCE(?, smtp_id),
          message_id = COALESCE(?, message_id),
          error_message = COALESCE(?, error_message),
          sent_at = CASE WHEN ? = 'sent' THEN datetime('now') ELSE sent_at END,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      status,
      options.smtpId ?? null,
      options.messageId ?? null,
      options.errorMessage ?? null,
      status,
      id
    );
  }

  // ============================================
  // Statistics
  // ============================================

  countByCampaign(campaignId: string): Record<Email['status'], number> {
    const rows = this.db.prepare(`
      SELECT status, COUNT(*) as count
      FROM emails
      WHERE campaign_id = ?
      GROUP BY status
    `).all(campaignId) as Array<{ status: Email['status']; count: number }>;

    const counts: Record<string, number> = {
      pending: 0,
      queued: 0,
      sending: 0,
      sent: 0,
      failed: 0,
      bounced: 0,
    };

    for (const row of rows) {
      counts[row.status] = row.count;
    }

    return counts as Record<Email['status'], number>;
  }

  // ============================================
  // Helper
  // ============================================

  private mapRowToEmail(row: any): Email {
    return {
      id: row.id,
      campaignId: row.campaign_id,
      recipient: row.recipient,
      subject: row.subject,
      status: row.status,
      smtpId: row.smtp_id,
      messageId: row.message_id,
      sentAt: row.sent_at,
      errorMessage: row.error_message,
      metadata: row.metadata,
      createdAt: row.created_at,
    };
  }
}

// ============================================
// Factory
// ============================================

export function createEmailRepo(db: Database.Database): EmailRepo {
  return new EmailRepo(db);
}

export default EmailRepo;
