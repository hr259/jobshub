/**
 * SMTPManager Final - Ultimate Version
 * 
 * Features:
 * - Round-robin rotation with health-based weighting
 * - Health score system (0-100 per server)
 * - Cool-down on errors 421/429 (10 minutes)
 * - Connection pooling with keep-alive
 * - Automatic failover with retry
 */

import nodemailer from 'nodemailer';
import type { Transporter, SentMessageInfo } from 'nodemailer';
import { logger } from '../utils/logger';

// ============================================
// Types & Interfaces
// ============================================

export interface SMTPConfig {
  id: string;
  host: string;
  port: number;
  secure: boolean;
  auth: {
    user: string;
    pass: string;
  };
  from: string;
  rateLimit: number;
}

export interface SMTPHealth {
  smtpId: string;
  score: number;           // 0-100 health score
  consecutiveFailures: number;
  lastUsed: Date | null;
  lastFailed: Date | null;
  cooldownUntil: Date | null;
  totalSent: number;
  totalFailed: number;
  avgResponseTime: number;
}

export interface SMTPSendResult {
  success: boolean;
  messageId?: string;
  smtpId: string;
  responseTime: number;
  error?: string;
  errorCode?: number;
}

export interface EmailData {
  to: string | { email: string; name?: string } | Array<{ email: string; name?: string }>;
  subject: string;
  html?: string;
  text?: string;
  from?: { email: string; name?: string };
  replyTo?: string;
  headers?: Record<string, string>;
  trackingPixel?: string;
}

// ============================================
// Constants
// ============================================

const COOLDOWN_DURATION_MS = 10 * 60 * 1000; // 10 minutes
const HEALTH_PENALTY_FAILURE = 10;
const HEALTH_BONUS_SUCCESS = 2;
const HEALTH_PENALTY_421 = 30; // Rate limit
const HEALTH_PENALTY_429 = 25; // Too many requests
const HEALTH_RECOVERY_RATE = 5; // Recover 5 points per successful send
const MIN_HEALTH_SCORE = 20;
const MAX_CONSECUTIVE_FAILURES = 5;

// ============================================
// SMTP Manager
// ============================================

export class SMTPManager {
  private configs: SMTPConfig[];
  private transporters: Map<string, Transporter>;
  private healthMap: Map<string, SMTPHealth>;
  private currentIndex: number = 0;

  constructor(configs: SMTPConfig[]) {
    this.configs = configs;
    this.transporters = new Map();
    this.healthMap = new Map();

    this.initializeTransporters();
    this.initializeHealth();

    logger.info(`SMTPManager initialized with ${configs.length} servers`);
  }

  // ============================================
  // Initialization
  // ============================================

  private initializeTransporters(): void {
    for (const config of this.configs) {
      const transporter = nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        auth: config.auth,
        pool: true,                    // Enable connection pooling
        maxConnections: 5,             // Max 5 concurrent connections
        maxMessages: 100,              // Reuse connection for 100 emails
        rateDelta: Math.ceil(60000 / config.rateLimit),
        rateLimit: 1,
        socketTimeout: 60000,          // 60 second socket timeout
        connectionTimeout: 30000,      // 30 second connection timeout
      });

      this.transporters.set(config.id, transporter);
    }
  }

  private initializeHealth(): void {
    for (const config of this.configs) {
      this.healthMap.set(config.id, {
        smtpId: config.id,
        score: 100,
        consecutiveFailures: 0,
        lastUsed: null,
        lastFailed: null,
        cooldownUntil: null,
        totalSent: 0,
        totalFailed: 0,
        avgResponseTime: 0,
      });
    }
  }

  // ============================================
  // Core Send Logic
  // ============================================

  async sendEmail(emailData: EmailData, emailId: string): Promise<SMTPSendResult> {
    const startTime = Date.now();
    const attemptedServers: string[] = [];

    for (let attempt = 0; attempt < this.configs.length; attempt++) {
      const smtp = this.selectNextSMTP();
      
      if (!smtp) {
        logger.error('No available SMTP servers');
        break;
      }

      attemptedServers.push(smtp.id);

      try {
        const result = await this.sendWithSMTP(smtp, emailData, emailId);
        const responseTime = Date.now() - startTime;

        // Update health on success
        this.recordSuccess(smtp.id, responseTime);

        return {
          success: true,
          messageId: result.messageId,
          smtpId: smtp.id,
          responseTime,
        };
      } catch (error) {
        const errorCode = this.extractErrorCode(error as Error);
        const responseTime = Date.now() - startTime;

        logger.warn(`SMTP ${smtp.id} failed:`, {
          error: (error as Error).message,
          code: errorCode,
          attempt: attempt + 1,
        });

        // Update health on failure
        this.recordFailure(smtp.id, errorCode);

        // Check for cool-down triggering errors
        if (errorCode === 421 || errorCode === 429) {
          this.putInCooldown(smtp.id);
        }
      }
    }

    // All servers failed
    return {
      success: false,
      error: `All SMTP servers failed: ${attemptedServers.join(', ')}`,
      smtpId: attemptedServers[attemptedServers.length - 1] || 'none',
      responseTime: Date.now() - startTime,
    };
  }

  // ============================================
  // SMTP Selection Logic
  // ============================================

  private selectNextSMTP(): SMTPConfig | null {
    const available = this.getAvailableServers();
    
    if (available.length === 0) {
      return null;
    }

    // Sort by health score (descending) for weighted selection
    available.sort((a, b) => {
      const healthA = this.healthMap.get(a.id)!;
      const healthB = this.healthMap.get(b.id)!;
      return healthB.score - healthA.score;
    });

    // Select from top 3 healthy servers (weighted random)
    const candidates = available.slice(0, Math.min(3, available.length));
    
    if (candidates.length === 1) {
      return candidates[0];
    }

    // Weighted random selection based on health score
    const totalWeight = candidates.reduce((sum, s) => sum + this.healthMap.get(s.id)!.score, 0);
    let random = Math.random() * totalWeight;

    for (const candidate of candidates) {
      random -= this.healthMap.get(candidate.id)!.score;
      if (random <= 0) {
        return candidate;
      }
    }

    return candidates[candidates.length - 1];
  }

  private getAvailableServers(): SMTPConfig[] {
    const now = new Date();
    
    return this.configs.filter(config => {
      const health = this.healthMap.get(config.id)!;
      
      // Check if in cool-down
      if (health.cooldownUntil && now < health.cooldownUntil) {
        return false;
      }

      // Check if health is too low
      if (health.score < MIN_HEALTH_SCORE) {
        return false;
      }

      return true;
    });
  }

  // ============================================
  // Send Implementation
  // ============================================

  private async sendWithSMTP(
    config: SMTPConfig, 
    emailData: EmailData,
    emailId: string
  ): Promise<{ messageId: string }> {
    const transporter = this.transporters.get(config.id);
    
    if (!transporter) {
      throw new Error(`Transporter not found for ${config.id}`);
    }

    // Format recipients
    const to = this.formatRecipients(emailData.to);
    const from = emailData.from 
      ? `"${emailData.from.name || ''}" <${emailData.from.email}>`
      : config.from;

    // Inject tracking pixel if provided
    let html = emailData.html;
    if (html && emailData.trackingPixel) {
      html = this.injectTrackingPixel(html, emailData.trackingPixel);
    }

    const info: SentMessageInfo = await transporter.sendMail({
      from,
      to,
      subject: emailData.subject,
      text: emailData.text,
      html,
      replyTo: emailData.replyTo,
      headers: {
        'X-Email-ID': emailId,
        'X-SMTP-ID': config.id,
        ...emailData.headers,
      },
    });

    if (!info.messageId) {
      throw new Error('No message ID returned');
    }

    return { messageId: info.messageId };
  }

  // ============================================
  // Health Management
  // ============================================

  private recordSuccess(smtpId: string, responseTime: number): void {
    const health = this.healthMap.get(smtpId)!;

    health.consecutiveFailures = 0;
    health.lastUsed = new Date();
    health.totalSent++;

    // Update average response time
    if (health.avgResponseTime === 0) {
      health.avgResponseTime = responseTime;
    } else {
      health.avgResponseTime = (health.avgResponseTime * 0.9) + (responseTime * 0.1);
    }

    // Recover health
    health.score = Math.min(100, health.score + HEALTH_RECOVERY_RATE);

    this.healthMap.set(smtpId, health);
  }

  private recordFailure(smtpId: string, errorCode?: number): void {
    const health = this.healthMap.get(smtpId)!;

    health.consecutiveFailures++;
    health.lastFailed = new Date();
    health.totalFailed++;

    // Calculate penalty
    let penalty = HEALTH_PENALTY_FAILURE;
    if (errorCode === 421) penalty = HEALTH_PENALTY_421;
    if (errorCode === 429) penalty = HEALTH_PENALTY_429;

    health.score = Math.max(0, health.score - penalty);

    this.healthMap.set(smtpId, health);

    logger.warn(`SMTP ${smtpId} health: ${health.score} (penalty: ${penalty})`);
  }

  private putInCooldown(smtpId: string): void {
    const health = this.healthMap.get(smtpId)!;
    health.cooldownUntil = new Date(Date.now() + COOLDOWN_DURATION_MS);
    
    logger.error(`SMTP ${smtpId} put in cooldown for 10 minutes`);
    
    // Schedule auto-recovery
    setTimeout(() => {
      this.recoverFromCooldown(smtpId);
    }, COOLDOWN_DURATION_MS);
  }

  private recoverFromCooldown(smtpId: string): void {
    const health = this.healthMap.get(smtpId)!;
    health.cooldownUntil = null;
    health.consecutiveFailures = 0;
    
    logger.info(`SMTP ${smtpId} recovered from cooldown`);
  }

  // ============================================
  // Utilities
  // ============================================

  private formatRecipients(
    to: EmailData['to']
  ): string {
    if (typeof to === 'string') {
      return to;
    }

    if (Array.isArray(to)) {
      return to.map(r => r.name ? `"${r.name}" <${r.email}>` : r.email).join(', ');
    }

    return to.name ? `"${to.name}" <${to.email}>` : to.email;
  }

  private injectTrackingPixel(html: string, pixelUrl: string): string {
    const pixel = `<img src="${pixelUrl}" width="1" height="1" alt="" />`;
    
    if (html.includes('</body>')) {
      return html.replace('</body>', `${pixel}</body>`);
    }
    
    return html + pixel;
  }

  private extractErrorCode(error: Error): number | undefined {
    const match = error.message.match(/\b(4\d{2}|5\d{2})\b/);
    return match ? parseInt(match[1], 10) : undefined;
  }

  // ============================================
  // Queries
  // ============================================

  getHealthStatus(): SMTPHealth[] {
    return Array.from(this.healthMap.values());
  }

  getStats(): {
    totalServers: number;
    availableServers: number;
    coolingServers: number;
    totalSent: number;
    totalFailed: number;
  } {
    const healths = Array.from(this.healthMap.values());
    const now = new Date();

    return {
      totalServers: this.configs.length,
      availableServers: healths.filter(h => !h.cooldownUntil || now >= h.cooldownUntil).length,
      coolingServers: healths.filter(h => h.cooldownUntil && now < h.cooldownUntil).length,
      totalSent: healths.reduce((sum, h) => sum + h.totalSent, 0),
      totalFailed: healths.reduce((sum, h) => sum + h.totalFailed, 0),
    };
  }

  // ============================================
  // Cleanup
  // ============================================

  async close(): Promise<void> {
    logger.info('Closing SMTP connections...');
    
    const promises = Array.from(this.transporters.entries()).map(
      async ([id, transporter]) => {
        try {
          await transporter.close();
          logger.debug(`Closed SMTP: ${id}`);
        } catch (error) {
          logger.error(`Error closing SMTP ${id}:`, error);
        }
      }
    );

    await Promise.all(promises);
    logger.info('All SMTP connections closed');
  }
}

// ============================================
// Singleton
// ============================================

let smtpManager: SMTPManager | null = null;

export function getSMTPManager(configs?: SMTPConfig[]): SMTPManager {
  if (!smtpManager && configs) {
    smtpManager = new SMTPManager(configs);
  }
  if (!smtpManager) {
    throw new Error('SMTPManager not initialized');
  }
  return smtpManager;
}

export function resetSMTPManager(): void {
  smtpManager = null;
}

export default SMTPManager;
