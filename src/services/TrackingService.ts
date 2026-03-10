/**
 * TrackingService - Email tracking and analytics
 * 
 * Features:
 * - 1x1 tracking pixel injection
 * - Link wrapping for click tracking
 * - Webhook endpoint for events
 * - Real-time statistics
 */

import { getDatabase } from '../database/connection';
import { logger } from '../utils/logger';
import { nanoid } from 'nanoid';

// ============================================
// Types
// ============================================

export type TrackingEventType = 'open' | 'click' | 'bounce' | 'deliver' | 'complaint';

export interface TrackingEvent {
  id: string;
  emailId: string;
  campaignId: string;
  type: TrackingEventType;
  url?: string;
  ipAddress?: string;
  userAgent?: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

export interface WebhookPayload {
  event: TrackingEventType;
  emailId: string;
  campaignId: string;
  timestamp: string;
  metadata?: Record<string, unknown>;
}

// ============================================
// Database Queries
// ============================================

const db = getDatabase();

const recordEventQuery = db.prepare(`
  INSERT INTO tracking_events (id, email_id, campaign_id, event_type, url, ip_address, user_agent, occurred_at, metadata)
  VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?)
`);

const updateEmailStatusQuery = db.prepare(`
  UPDATE emails
  SET opened_at = CASE WHEN ? = 'open' THEN datetime('now') ELSE opened_at END,
      clicked_at = CASE WHEN ? = 'click' THEN datetime('now') ELSE clicked_at END,
      bounced_at = CASE WHEN ? = 'bounce' THEN datetime('now') ELSE bounced_at END,
      status = CASE 
        WHEN ? = 'open' THEN 'opened'
        WHEN ? = 'click' THEN 'clicked'
        WHEN ? = 'bounce' THEN 'bounced'
        ELSE status
      END,
      updated_at = datetime('now')
  WHERE id = ?
`);

const incrementCampaignStatQuery = db.prepare(`
  UPDATE campaigns
  SET opened_count = opened_count + CASE WHEN ? = 'open' THEN 1 ELSE 0 END,
      clicked_count = clicked_count + CASE WHEN ? = 'click' THEN 1 ELSE 0 END,
      bounced_count = bounced_count + CASE WHEN ? = 'bounce' THEN 1 ELSE 0 END,
      updated_at = datetime('now')
  WHERE id = ?
`);

// ============================================
// Tracking Service
// ============================================

export class TrackingService {
  private trackingDomain: string;

  constructor(trackingDomain: string = 'http://localhost:3000') {
    this.trackingDomain = trackingDomain;
  }

  // ============================================
  // Pixel & Link Injection
  // ============================================

  /**
   * Generate tracking pixel URL
   */
  generatePixelUrl(emailId: string): string {
    return `${this.trackingDomain}/track/open/${emailId}`;
  }

  /**
   * Generate tracking link URL
   */
  generateTrackingLink(emailId: string, originalUrl: string): string {
    const encodedUrl = encodeURIComponent(originalUrl);
    return `${this.trackingDomain}/track/click/${emailId}?url=${encodedUrl}`;
  }

  /**
   * Inject tracking pixel into HTML
   */
  injectPixel(html: string, emailId: string): string {
    const pixelUrl = this.generatePixelUrl(emailId);
    const pixel = `<img src="${pixelUrl}" width="1" height="1" alt="" style="display:none;" />`;

    if (html.includes('</body>')) {
      return html.replace('</body>', `${pixel}</body>`);
    }

    return html + pixel;
  }

  /**
   * Wrap all links in HTML for click tracking
   */
  wrapLinks(html: string, emailId: string): string {
    const linkRegex = /<a\s+([^>]*?)href=["']([^"']+)["']([^>]*)>/gi;

    return html.replace(linkRegex, (match, before, url, after) => {
      // Skip tracking links and anchors
      if (url.startsWith('#') || url.includes('/track/')) {
        return match;
      }

      const trackingUrl = this.generateTrackingLink(emailId, url);
      return `<a ${before}href="${trackingUrl}"${after}>`;
    });
  }

  /**
   * Process email HTML with all tracking
   */
  processEmail(html: string, emailId: string): string {
    let processed = this.injectPixel(html, emailId);
    processed = this.wrapLinks(processed, emailId);
    return processed;
  }

  // ============================================
  // Event Recording
  // ============================================

  /**
   * Record tracking event
   */
  recordEvent(event: Omit<TrackingEvent, 'id' | 'timestamp'>): void {
    const id = nanoid();

    try {
      // Insert tracking event
      recordEventQuery.run(
        id,
        event.emailId,
        event.campaignId,
        event.type,
        event.url ?? null,
        event.ipAddress ?? null,
        event.userAgent ?? null,
        event.metadata ? JSON.stringify(event.metadata) : null
      );

      // Update email status
      updateEmailStatusQuery.run(
        event.type,
        event.type,
        event.type,
        event.type,
        event.type,
        event.type,
        event.emailId
      );

      // Update campaign stats
      incrementCampaignStatQuery.run(
        event.type,
        event.type,
        event.type,
        event.campaignId
      );

      logger.debug(`Tracking event recorded: ${event.type} for email ${event.emailId}`);
    } catch (error) {
      logger.error('Failed to record tracking event:', error);
    }
  }

  /**
   * Process webhook payload
   */
  processWebhook(payload: WebhookPayload): void {
    this.recordEvent({
      emailId: payload.emailId,
      campaignId: payload.campaignId,
      type: payload.event,
      metadata: payload.metadata,
    });

    logger.info(`Webhook processed: ${payload.event} for ${payload.emailId}`);
  }

  // ============================================
  // Statistics
  // ============================================

  getCampaignStats(campaignId: string): {
    total: number;
    sent: number;
    opened: number;
    clicked: number;
    bounced: number;
    openRate: number;
    clickRate: number;
  } {
    const result = db.prepare(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status IN ('sent', 'opened', 'clicked') THEN 1 ELSE 0 END) as sent,
        SUM(CASE WHEN status IN ('opened', 'clicked') THEN 1 ELSE 0 END) as opened,
        SUM(CASE WHEN status = 'clicked' THEN 1 ELSE 0 END) as clicked,
        SUM(CASE WHEN status = 'bounced' THEN 1 ELSE 0 END) as bounced
      FROM emails
      WHERE campaign_id = ?
    `).get(campaignId) as {
      total: number;
      sent: number;
      opened: number;
      clicked: number;
      bounced: number;
    };

    return {
      total: result.total,
      sent: result.sent,
      opened: result.opened,
      clicked: result.clicked,
      bounced: result.bounced,
      openRate: result.sent > 0 ? Math.round((result.opened / result.sent) * 100) : 0,
      clickRate: result.sent > 0 ? Math.round((result.clicked / result.sent) * 100) : 0,
    };
  }

  getEventTimeline(campaignId: string, limit: number = 100): TrackingEvent[] {
    const rows = db.prepare(`
      SELECT id, email_id, campaign_id, event_type as type, url, ip_address, user_agent, occurred_at as timestamp, metadata
      FROM tracking_events
      WHERE campaign_id = ?
      ORDER BY occurred_at DESC
      LIMIT ?
    `).all(campaignId, limit) as any[];

    return rows.map(row => ({
      id: row.id,
      emailId: row.email_id,
      campaignId: row.campaign_id,
      type: row.type,
      url: row.url,
      ipAddress: row.ip_address,
      userAgent: row.user_agent,
      timestamp: row.timestamp,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
    }));
  }
}

// ============================================
// Singleton
// ============================================

let trackingService: TrackingService | null = null;

export function getTrackingService(trackingDomain?: string): TrackingService {
  if (!trackingService) {
    trackingService = new TrackingService(trackingDomain);
  }
  return trackingService;
}

export default TrackingService;
