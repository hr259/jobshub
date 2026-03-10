/**
 * Zapmail Deliverability Service 2025
 * Implements Google & Yahoo Email Sender Requirements (Feb 2024)
 */

import nodemailer from 'nodemailer';
import { zapmailConfig2025 } from '../config/zapmail-2025.config';
import { logger } from '../utils/logger';

export interface SendResult {
  success: boolean;
  messageId?: string;
  delayed?: boolean;
  error?: string;
}

export class ZapmailDeliverabilityService {
  private transporter: nodemailer.Transporter;
  private stats = {
    sentToday: 0,
    sentThisHour: 0,
    lastReset: new Date(),
    bounces: 0,
    spamComplaints: 0,
    totalSent: 0,
  };

  constructor() {
    this.transporter = nodemailer.createTransport(zapmailConfig2025.smtp);
    this.resetCounters();
    logger.info('ZapmailDeliverabilityService initialized (2025 standards)');
  }

  private resetCounters(): void {
    setInterval(() => {
      const now = new Date();
      this.stats.sentThisHour = 0;
      
      if (now.getDate() !== this.stats.lastReset.getDate()) {
        this.stats.sentToday = 0;
        this.stats.lastReset = now;
        logger.info('📊 Daily counters reset');
      }
    }, 3600000);
  }

  /**
   * Send email with 2025 compliance checks
   */
  async send(emailData: {
    to: string;
    subject: string;
    html: string;
    text?: string;
    from: string;
    replyTo?: string;
    listUnsubscribeUrl?: string;
    campaignId?: string;
  }): Promise<SendResult> {
    
    // 1. Rate limiting check
    const rateCheck = await this.checkRateLimits();
    if (!rateCheck.allowed) {
      logger.warn(`⏸️ Rate limit reached: ${rateCheck.reason}`);
      if (rateCheck.retryAfter) {
        await this.delay(rateCheck.retryAfter);
        return { success: false, delayed: true };
      }
      return { success: false, error: rateCheck.reason };
    }

    // 2. Content validation (2025 requirements)
    const validation = this.validateContent(emailData);
    if (!validation.valid) {
      logger.error(`❌ Content validation failed: ${validation.errors.join(', ')}`);
      return { success: false, error: validation.errors.join(', ') };
    }

    try {
      // 3. Build headers (2025 compliant)
      const headers: Record<string, string> = {
        'X-Mailer': 'BulkEmailEngine/3.0',
        'X-Campaign-ID': emailData.campaignId || 'none',
        'Precedence': 'bulk',
      };

      // Mandatory List-Unsubscribe for 2025
      if (emailData.listUnsubscribeUrl) {
        headers['List-Unsubscribe'] = `<${emailData.listUnsubscribeUrl}>`;
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
      }

      // 4. Send email
      const result = await this.transporter.sendMail({
        from: emailData.from,
        to: emailData.to,
        replyTo: emailData.replyTo,
        subject: emailData.subject,
        html: emailData.html,
        text: emailData.text || this.htmlToText(emailData.html),
        headers,
      });

      // 5. Update stats
      this.stats.sentToday++;
      this.stats.sentThisHour++;
      this.stats.totalSent++;
      
      logger.info(`✉️ Zapmail sent: ${result.messageId} | Daily: ${this.stats.sentToday}/50 | Hourly: ${this.stats.sentThisHour}/20`);
      
      return { success: true, messageId: result.messageId };
      
    } catch (error: any) {
      logger.error('Zapmail send failed:', error);
      
      // Track bounces
      if (error.responseCode >= 500) {
        this.stats.bounces++;
        this.checkBounceRate();
      }
      
      return { success: false, error: error.message };
    }
  }

  /**
   * Check rate limits
   */
  private async checkRateLimits(): Promise<{
    allowed: boolean;
    reason?: string;
    retryAfter?: number;
  }> {
    const limits = zapmailConfig2025.rateLimits.perMailbox;

    if (this.stats.sentThisHour >= limits.hourly) {
      return { allowed: false, reason: 'Hourly limit reached (20/hour)', retryAfter: 60000 };
    }

    if (this.stats.sentToday >= limits.daily) {
      return { allowed: false, reason: 'Daily limit reached (50/day)' };
    }

    return { allowed: true };
  }

  /**
   * Validate content for 2025 compliance
   */
  private validateContent(emailData: any): { valid: boolean; errors: string[] } {
    const errors: string[] = [];
    const html = emailData.html.toLowerCase();
    const config = zapmailConfig2025.content;

    // Check required unsubscribe
    if (config.requireUnsubscribe && !emailData.listUnsubscribeUrl) {
      errors.push('List-Unsubscribe URL required for 2025 compliance');
    }

    // Check spam keywords
    const foundSpamWords = config.spamKeywords.filter(kw => 
      html.includes(kw.toLowerCase())
    );
    
    if (foundSpamWords.length > 2) {
      errors.push(`Too many spam keywords: ${foundSpamWords.join(', ')}`);
    }

    // Check link count
    const linkCount = (html.match(/href=/g) || []).length;
    if (linkCount > config.maxLinks) {
      errors.push(`Too many links (${linkCount}/${config.maxLinks})`);
    }

    return { valid: errors.length === 0, errors };
  }

  /**
   * Check bounce rate and alert if high
   */
  private checkBounceRate(): void {
    const bounceRate = this.stats.bounces / this.stats.totalSent;
    const threshold = zapmailConfig2025.monitoring.alertThreshold.bounceRate;

    if (bounceRate > threshold) {
      logger.error(`🚨 HIGH BOUNCE RATE: ${(bounceRate * 100).toFixed(2)}% (threshold: ${threshold * 100}%)`);
      logger.error('   Action: Clean your email list immediately!');
    }
  }

  /**
   * Convert HTML to plain text
   */
  private htmlToText(html: string): string {
    return html
      .replace(/<style[^>]*>.*?<\/style>/gi, '')
      .replace(/<script[^>]*>.*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .substring(0, 500);
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  /**
   * Get health status
   */
  getHealth(): {
    status: 'HEALTHY' | 'WARNING' | 'CRITICAL';
    stats: typeof this.stats;
    recommendations: string[];
  } {
    const bounceRate = this.stats.totalSent > 0 ? this.stats.bounces / this.stats.totalSent : 0;
    const recommendations: string[] = [];

    if (bounceRate > 0.05) {
      recommendations.push('🚨 Bounce rate too high - clean your list');
    }
    if (this.stats.sentToday > 40) {
      recommendations.push('⚠️ Approaching daily limit - add more mailboxes');
    }
    if (this.stats.spamComplaints > 2) {
      recommendations.push('⚠️ Spam complaints detected - review content');
    }

    const status = bounceRate > 0.1 || this.stats.spamComplaints > 5 
      ? 'CRITICAL' 
      : bounceRate > 0.05 || recommendations.length > 0 
        ? 'WARNING' 
        : 'HEALTHY';

    return { status, stats: this.stats, recommendations };
  }

  /**
   * Get warmup recommendation for new domain
   */
  getWarmupRecommendation(day: number): {
    dailyLimit: number;
    gapMinutes: number;
    description: string;
  } {
    const week = Math.min(Math.ceil(day / 7), 4);
    const config = zapmailConfig2025.rateLimits.warmup;
    
    switch (week) {
      case 1: return { dailyLimit: config.week1.daily, gapMinutes: config.week1.gapMinutes, description: 'Conservative start' };
      case 2: return { dailyLimit: config.week2.daily, gapMinutes: config.week2.gapMinutes, description: 'Building reputation' };
      case 3: return { dailyLimit: config.week3.daily, gapMinutes: config.week3.gapMinutes, description: 'Increasing volume' };
      case 4: return { dailyLimit: config.week4.daily, gapMinutes: config.week4.gapMinutes, description: 'Full capacity' };
      default: return { dailyLimit: 50, gapMinutes: 3, description: 'Maximum' };
    }
  }
}

export default ZapmailDeliverabilityService;
