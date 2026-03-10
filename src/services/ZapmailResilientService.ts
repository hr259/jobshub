/**
 * Zapmail Resilient Service
 * 
 * Combines Zapmail Deliverability with Resilience patterns:
 * - Redis-based rate limiting
 * - Circuit breaker for bounce protection
 * - Automatic pause on threshold breach
 * - Complete audit trail
 */

import nodemailer from 'nodemailer';
import { getResilienceService } from './ResilienceService';
import { logger } from '../utils/logger';

export interface SendOptions {
  to: string;
  subject: string;
  html: string;
  text?: string;
  from: string;
  replyTo?: string;
  listUnsubscribeUrl: string; // Required for 2025
  campaignId: string;
  emailId: string;
  ip?: string;
  userAgent?: string;
}

export class ZapmailResilientService {
  private transporter: nodemailer.Transporter;
  private resilience = getResilienceService();

  constructor(apiKey: string) {
    this.transporter = nodemailer.createTransport({
      host: 'smtp.zapmail.io',
      port: 587,
      secure: false,
      auth: {
        user: 'api',
        pass: apiKey,
      },
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
    });

    logger.info('ZapmailResilientService initialized');
  }

  async send(options: SendOptions): Promise<{
    success: boolean;
    messageId?: string;
    delayed?: boolean;
    error?: string;
    circuitOpen?: boolean;
  }> {
    const { campaignId, emailId, to, from } = options;

    // 1. Check rate limits (Redis-based)
    const rateCheck = await this.resilience.checkZapmailLimits(from);
    if (!rateCheck.allowed) {
      logger.warn(`Rate limit: ${rateCheck.reason}`);
      
      await this.resilience.audit({
        id: this.generateId(),
        timestamp: new Date(),
        action: 'SEND',
        campaignId,
        emailId,
        recipient: to,
        error: `Rate limited: ${rateCheck.reason}`,
        ip: options.ip,
        userAgent: options.userAgent,
      });

      return { success: false, delayed: true, error: rateCheck.reason };
    }

    // 2. Check bounce rate before sending
    const bounceCheck = await this.resilience.checkBounceRate(campaignId);
    if (!bounceCheck.healthy && bounceCheck.action === 'PAUSE') {
      logger.error(`Campaign ${campaignId} auto-paused due to high bounce rate`);
      return { success: false, error: 'Campaign paused: High bounce rate' };
    }

    // 3. Execute with circuit breaker
    const result = await this.resilience.executeWithCircuitBreaker(
      `zapmail:${campaignId}`,
      async () => {
        return this.executeSend(options);
      },
      async () => {
        // On circuit open
        logger.error(`Circuit opened for campaign ${campaignId}`);
      }
    );

    if (result === null) {
      return { success: false, circuitOpen: true, error: 'Circuit breaker open' };
    }

    return result;
  }

  private async executeSend(options: SendOptions): Promise<{
    success: boolean;
    messageId?: string;
  }> {
    try {
      const result = await this.transporter.sendMail({
        from: options.from,
        to: options.to,
        replyTo: options.replyTo,
        subject: options.subject,
        html: options.html,
        text: options.text || this.htmlToText(options.html),
        headers: {
          'List-Unsubscribe': `<${options.listUnsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          'X-Campaign-ID': options.campaignId,
          'X-Email-ID': options.emailId,
          'Precedence': 'bulk',
        },
      });

      // Record success
      await this.resilience.recordSend(options.campaignId, options.emailId);
      
      // Audit log
      await this.resilience.audit({
        id: this.generateId(),
        timestamp: new Date(),
        action: 'SEND',
        campaignId: options.campaignId,
        emailId: options.emailId,
        recipient: options.to,
        smtpId: 'zapmail',
        ip: options.ip,
        userAgent: options.userAgent,
        metadata: { messageId: result.messageId },
      });

      logger.info(`✉️ Sent: ${result.messageId} to ${options.to}`);

      return { success: true, messageId: result.messageId };

    } catch (error: any) {
      // Record bounce/failure
      await this.resilience.recordBounce(options.campaignId, options.emailId);
      
      // Audit log
      await this.resilience.audit({
        id: this.generateId(),
        timestamp: new Date(),
        action: 'BOUNCE',
        campaignId: options.campaignId,
        emailId: options.emailId,
        recipient: options.to,
        error: error.message,
        ip: options.ip,
        userAgent: options.userAgent,
      });

      logger.error(`❌ Bounce: ${options.to} - ${error.message}`);
      throw error;
    }
  }

  private htmlToText(html: string): string {
    return html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().substring(0, 500);
  }

  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  async getHealth(campaignId?: string): Promise<{
    circuitState: string;
    rateLimits: { hourly: number; daily: number };
    bounceRate: number;
    recentAudit: any[];
  }> {
    const circuit = this.resilience['circuits'].get(`zapmail:${campaignId}`);
    
    const recentAudit = campaignId 
      ? await this.resilience.getAuditTrail({ campaignId, limit: 5 })
      : [];

    return {
      circuitState: circuit?.state || 'CLOSED',
      rateLimits: { hourly: 20, daily: 50 },
      bounceRate: 0, // Would calculate from Redis
      recentAudit,
    };
  }
}

export default ZapmailResilientService;
