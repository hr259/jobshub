/**
 * Campaign Repository - Database operations for campaigns
 */

import { getDatabase } from '../connection';
import type { Campaign, CreateCampaignInput, CampaignStatus, CampaignStats } from '../../types';
import { nanoid } from 'nanoid';

export class CampaignRepository {
  private db = getDatabase();

  // ============================================
  // Create
  // ============================================

  create(data: CreateCampaignInput): Campaign {
    const id = nanoid();
    
    const stmt = this.db.prepare(`
      INSERT INTO campaigns (
        id, name, description, subject, html_content, text_content,
        from_email, from_name, status, total_emails, scheduled_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      data.name,
      data.description || null,
      data.subject,
      data.htmlContent,
      data.textContent || null,
      data.fromEmail,
      data.fromName,
      data.scheduledAt ? 'scheduled' : 'draft',
      data.recipients.length,
      data.scheduledAt?.toISOString() || null
    );

    return this.findById(id)!;
  }

  // ============================================
  // Read
  // ============================================

  findById(id: string): Campaign | null {
    const row = this.db.prepare('SELECT * FROM campaigns WHERE id = ?').get(id);
    return row ? this.mapRowToCampaign(row) : null;
  }

  findAll(options: { limit?: number; offset?: number; status?: CampaignStatus } = {}): Campaign[] {
    let sql = 'SELECT * FROM campaigns';
    const params: any[] = [];

    if (options.status) {
      sql += ' WHERE status = ?';
      params.push(options.status);
    }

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
    return rows.map(row => this.mapRowToCampaign(row));
  }

  // ============================================
  // Update
  // ============================================

  updateStatus(id: string, status: CampaignStatus): void {
    const updates: Record<string, string | null> = { status };

    if (status === 'running') {
      updates.started_at = new Date().toISOString();
    } else if (status === 'completed' || status === 'cancelled') {
      updates.completed_at = new Date().toISOString();
    }

    const fields = Object.keys(updates).map(k => `${k} = ?`).join(', ');
    const values = Object.values(updates);

    this.db.prepare(`UPDATE campaigns SET ${fields} WHERE id = ?`).run(...values, id);
  }

  updateCounts(id: string, counts: Partial<Pick<Campaign, 'sentCount' | 'deliveredCount' | 'openedCount' | 'clickedCount' | 'bouncedCount' | 'failedCount'>>): void {
    const current = this.findById(id);
    if (!current) return;

    const stmt = this.db.prepare(`
      UPDATE campaigns SET
        sent_count = ?,
        delivered_count = ?,
        opened_count = ?,
        clicked_count = ?,
        bounced_count = ?,
        failed_count = ?
      WHERE id = ?
    `);

    stmt.run(
      counts.sentCount ?? current.sentCount,
      counts.deliveredCount ?? current.deliveredCount,
      counts.openedCount ?? current.openedCount,
      counts.clickedCount ?? current.clickedCount,
      counts.bouncedCount ?? current.bouncedCount,
      counts.failedCount ?? current.failedCount,
      id
    );
  }

  incrementCount(id: string, field: 'sent' | 'delivered' | 'opened' | 'clicked' | 'bounced' | 'failed'): void {
    const fieldMap = {
      sent: 'sent_count',
      delivered: 'delivered_count',
      opened: 'opened_count',
      clicked: 'clicked_count',
      bounced: 'bounced_count',
      failed: 'failed_count',
    };

    this.db.prepare(`
      UPDATE campaigns SET ${fieldMap[field]} = ${fieldMap[field]} + 1 WHERE id = ?
    `).run(id);
  }

  // ============================================
  // Delete
  // ============================================

  delete(id: string): void {
    this.db.prepare('DELETE FROM campaigns WHERE id = ?').run(id);
  }

  // ============================================
  // Statistics
  // ============================================

  getStats(campaignId: string): CampaignStats | null {
    const campaign = this.findById(campaignId);
    if (!campaign) return null;

    const total = campaign.totalEmails;
    const pending = total - campaign.sentCount;
    const delivered = campaign.deliveredCount;
    const opened = campaign.openedCount;
    const clicked = campaign.clickedCount;
    const bounced = campaign.bouncedCount;
    const failed = campaign.failedCount;
    const sent = campaign.sentCount;

    return {
      campaignId,
      total,
      pending,
      sent,
      delivered,
      opened,
      clicked,
      bounced,
      failed,
      deliveryRate: sent > 0 ? Math.round((delivered / sent) * 100) : 0,
      openRate: delivered > 0 ? Math.round((opened / delivered) * 100) : 0,
      clickRate: delivered > 0 ? Math.round((clicked / delivered) * 100) : 0,
      bounceRate: sent > 0 ? Math.round((bounced / sent) * 100) : 0,
    };
  }

  getDashboardStats(): {
    totalCampaigns: number;
    totalEmails: number;
    emailsToday: number;
    averageDeliveryRate: number;
  } {
    const totalCampaigns = this.db.prepare('SELECT COUNT(*) as count FROM campaigns').get() as { count: number };
    const totalEmails = this.db.prepare('SELECT SUM(total_emails) as count FROM campaigns').get() as { count: number };
    
    const emailsToday = this.db.prepare(`
      SELECT COUNT(*) as count FROM emails 
      WHERE DATE(created_at) = DATE('now')
    `).get() as { count: number };

    const deliveryRate = this.db.prepare(`
      SELECT 
        CASE 
          WHEN SUM(sent_count) > 0 
          THEN ROUND((SUM(delivered_count) * 100.0) / SUM(sent_count), 2)
          ELSE 0 
        END as rate
      FROM campaigns
    `).get() as { rate: number };

    return {
      totalCampaigns: totalCampaigns.count || 0,
      totalEmails: totalEmails.count || 0,
      emailsToday: emailsToday.count || 0,
      averageDeliveryRate: deliveryRate.rate || 0,
    };
  }

  // ============================================
  // Helper Methods
  // ============================================

  private mapRowToCampaign(row: any): Campaign {
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      subject: row.subject,
      templateId: row.template_id,
      fromEmail: row.from_email,
      fromName: row.from_name,
      status: row.status as CampaignStatus,
      totalEmails: row.total_emails,
      sentCount: row.sent_count,
      deliveredCount: row.delivered_count,
      openedCount: row.opened_count,
      clickedCount: row.clicked_count,
      bouncedCount: row.bounced_count,
      failedCount: row.failed_count,
      scheduledAt: row.scheduled_at,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

export const campaignRepository = new CampaignRepository();
