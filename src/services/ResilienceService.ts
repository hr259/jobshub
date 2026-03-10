/**
 * Resilience Service - Rate Limiting + Circuit Breaker + Audit Trail
 * 
 * Features:
 * - Distributed rate limiting with Redis
 * - Circuit breaker pattern for bounce protection
 * - Audit trail for compliance
 * - Automatic pause on threshold breach
 */

import Redis from 'ioredis';
import { logger } from '../utils/logger';
import { getDatabase } from '../database/connection';

// ============================================
// Types
// ============================================

export interface RateLimitConfig {
  key: string;           // 'hourly', 'daily', 'mailbox'
  limit: number;         // max requests
  windowMs: number;      // time window
}

export interface CircuitBreakerState {
  state: 'CLOSED' | 'OPEN' | 'HALF_OPEN';
  failures: number;
  lastFailure: Date | null;
  nextAttempt: Date | null;
  successCount: number;
}

export interface AuditLog {
  id: string;
  timestamp: Date;
  action: 'SEND' | 'BOUNCE' | 'COMPLAINT' | 'PAUSE' | 'RESUME' | 'CIRCUIT_OPEN';
  emailId?: string;
  campaignId?: string;
  recipient?: string;
  smtpId?: string;
  ip?: string;
  userAgent?: string;
  metadata?: Record<string, any>;
  error?: string;
}

// ============================================
// Constants
// ============================================

const CIRCUIT_BREAKER_THRESHOLD = 5;      // فتح الدائرة بعد 5 failures
const CIRCUIT_BREAKER_TIMEOUT = 60000;    // انتظر دقيقة قبل Half-Open
const BOUNCE_RATE_THRESHOLD = 0.05;       // 5% bounce rate
const COMPLAINT_RATE_THRESHOLD = 0.003;   // 0.3% complaint rate

// ============================================
// Resilience Service
// ============================================

export class ResilienceService {
  private redis: Redis;
  private db = getDatabase();
  private circuits: Map<string, CircuitBreakerState> = new Map();

  constructor() {
    this.redis = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: parseInt(process.env.REDIS_PORT || '6379'),
      maxRetriesPerRequest: 3,
    });

    this.initializeTables();
    logger.info('ResilienceService initialized with Redis');
  }

  private initializeTables(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id TEXT PRIMARY KEY,
        timestamp DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        action TEXT NOT NULL,
        email_id TEXT,
        campaign_id TEXT,
        recipient TEXT,
        smtp_id TEXT,
        ip TEXT,
        user_agent TEXT,
        metadata TEXT,
        error TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_audit_timestamp ON audit_logs(timestamp);
      CREATE INDEX IF NOT EXISTS idx_audit_campaign ON audit_logs(campaign_id);
      CREATE INDEX IF NOT EXISTS idx_audit_action ON audit_logs(action);
    `);
  }

  // ============================================
  // Rate Limiting (Redis-based)
  // ============================================

  async checkRateLimit(config: RateLimitConfig): Promise<{
    allowed: boolean;
    remaining: number;
    resetTime: Date;
  }> {
    const key = `ratelimit:${config.key}`;
    const now = Date.now();
    const windowStart = Math.floor(now / config.windowMs) * config.windowMs;
    const redisKey = `${key}:${windowStart}`;

    // Increment counter
    const current = await this.redis.incr(redisKey);
    
    // Set expiry on first request
    if (current === 1) {
      await this.redis.pexpire(redisKey, config.windowMs);
    }

    const remaining = Math.max(0, config.limit - current);
    const allowed = current <= config.limit;
    const resetTime = new Date(windowStart + config.windowMs);

    if (!allowed) {
      logger.warn(`Rate limit exceeded: ${config.key} (${current}/${config.limit})`);
    }

    return { allowed, remaining, resetTime };
  }

  async checkZapmailLimits(mailbox: string): Promise<{
    allowed: boolean;
    reason?: string;
    retryAfter?: number;
  }> {
    // Check hourly limit (20/hour)
    const hourly = await this.checkRateLimit({
      key: `zapmail:${mailbox}:hourly`,
      limit: 20,
      windowMs: 3600000, // 1 hour
    });

    if (!hourly.allowed) {
      return {
        allowed: false,
        reason: 'Hourly limit exceeded (20/hour)',
        retryAfter: Math.ceil((hourly.resetTime.getTime() - Date.now()) / 1000),
      };
    }

    // Check daily limit (50/day)
    const daily = await this.checkRateLimit({
      key: `zapmail:${mailbox}:daily`,
      limit: 50,
      windowMs: 86400000, // 24 hours
    });

    if (!daily.allowed) {
      return {
        allowed: false,
        reason: 'Daily limit exceeded (50/day)',
        retryAfter: Math.ceil((daily.resetTime.getTime() - Date.now()) / 1000),
      };
    }

    return { allowed: true };
  }

  // ============================================
  // Circuit Breaker
  // ============================================

  getCircuitState(key: string): CircuitBreakerState {
    if (!this.circuits.has(key)) {
      this.circuits.set(key, {
        state: 'CLOSED',
        failures: 0,
        lastFailure: null,
        nextAttempt: null,
        successCount: 0,
      });
    }
    return this.circuits.get(key)!;
  }

  async executeWithCircuitBreaker<T>(
    key: string,
    fn: () => Promise<T>,
    onOpen?: () => void
  ): Promise<T | null> {
    const circuit = this.getCircuitState(key);

    // Check if circuit is OPEN
    if (circuit.state === 'OPEN') {
      if (circuit.nextAttempt && new Date() < circuit.nextAttempt) {
        logger.warn(`Circuit breaker OPEN for ${key}, retry after ${circuit.nextAttempt}`);
        return null;
      }
      
      // Transition to HALF_OPEN
      circuit.state = 'HALF_OPEN';
      circuit.successCount = 0;
      logger.info(`Circuit breaker HALF_OPEN for ${key}`);
    }

    try {
      const result = await fn();
      this.recordSuccess(key);
      return result;
    } catch (error) {
      this.recordFailure(key, onOpen);
      throw error;
    }
  }

  private recordSuccess(key: string): void {
    const circuit = this.getCircuitState(key);
    
    if (circuit.state === 'HALF_OPEN') {
      circuit.successCount++;
      
      // Close circuit after 3 consecutive successes
      if (circuit.successCount >= 3) {
        circuit.state = 'CLOSED';
        circuit.failures = 0;
        circuit.successCount = 0;
        logger.info(`Circuit breaker CLOSED for ${key}`);
      }
    }
  }

  private recordFailure(key: string, onOpen?: () => void): void {
    const circuit = this.getCircuitState(key);
    circuit.failures++;
    circuit.lastFailure = new Date();

    if (circuit.state === 'HALF_OPEN' || circuit.failures >= CIRCUIT_BREAKER_THRESHOLD) {
      circuit.state = 'OPEN';
      circuit.nextAttempt = new Date(Date.now() + CIRCUIT_BREAKER_TIMEOUT);
      circuit.successCount = 0;
      
      logger.error(`Circuit breaker OPEN for ${key}, failures: ${circuit.failures}`);
      
      // Audit log
      this.audit({
        id: this.generateId(),
        timestamp: new Date(),
        action: 'CIRCUIT_OPEN',
        metadata: { circuitKey: key, failures: circuit.failures },
      });

      if (onOpen) onOpen();
    }
  }

  // ============================================
  // Bounce Rate Protection
  // ============================================

  async checkBounceRate(campaignId: string): Promise<{
    healthy: boolean;
    bounceRate: number;
    action?: 'WARNING' | 'PAUSE';
  }> {
    const stats = await this.redis.hgetall(`campaign:${campaignId}:stats`);
    
    const sent = parseInt(stats.sent || '0');
    const bounced = parseInt(stats.bounced || '0');
    
    if (sent === 0) return { healthy: true, bounceRate: 0 };
    
    const bounceRate = bounced / sent;
    
    if (bounceRate > BOUNCE_RATE_THRESHOLD) {
      logger.error(`CRITICAL: Bounce rate ${(bounceRate * 100).toFixed(2)}% for campaign ${campaignId}`);
      
      // Auto-pause
      await this.redis.setex(`campaign:${campaignId}:paused`, 3600, '1');
      
      this.audit({
        id: this.generateId(),
        timestamp: new Date(),
        action: 'PAUSE',
        campaignId,
        metadata: { bounceRate, threshold: BOUNCE_RATE_THRESHOLD },
      });
      
      return { healthy: false, bounceRate, action: 'PAUSE' };
    }
    
    if (bounceRate > 0.03) {
      logger.warn(`WARNING: Bounce rate ${(bounceRate * 100).toFixed(2)}% for campaign ${campaignId}`);
      return { healthy: false, bounceRate, action: 'WARNING' };
    }
    
    return { healthy: true, bounceRate };
  }

  async recordBounce(campaignId: string, emailId: string): Promise<void> {
    await this.redis.hincrby(`campaign:${campaignId}:stats`, 'bounced', 1);
    await this.checkBounceRate(campaignId);
  }

  async recordSend(campaignId: string, emailId: string): Promise<void> {
    await this.redis.hincrby(`campaign:${campaignId}:stats`, 'sent', 1);
  }

  // ============================================
  // Audit Trail
  // ============================================

  async audit(log: AuditLog): Promise<void> {
    try {
      this.db.prepare(`
        INSERT INTO audit_logs (id, timestamp, action, email_id, campaign_id, 
                               recipient, smtp_id, ip, user_agent, metadata, error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        log.id,
        log.timestamp.toISOString(),
        log.action,
        log.emailId || null,
        log.campaignId || null,
        log.recipient || null,
        log.smtpId || null,
        log.ip || null,
        log.userAgent || null,
        log.metadata ? JSON.stringify(log.metadata) : null,
        log.error || null
      );
    } catch (error) {
      logger.error('Failed to write audit log:', error);
    }
  }

  async getAuditTrail(options: {
    campaignId?: string;
    action?: string;
    limit?: number;
    offset?: number;
  } = {}): Promise<AuditLog[]> {
    let sql = `SELECT * FROM audit_logs WHERE 1=1`;
    const params: any[] = [];

    if (options.campaignId) {
      sql += ` AND campaign_id = ?`;
      params.push(options.campaignId);
    }

    if (options.action) {
      sql += ` AND action = ?`;
      params.push(options.action);
    }

    sql += ` ORDER BY timestamp DESC LIMIT ? OFFSET ?`;
    params.push(options.limit || 100, options.offset || 0);

    const rows = this.db.prepare(sql).all(...params) as any[];
    
    return rows.map(row => ({
      id: row.id,
      timestamp: new Date(row.timestamp),
      action: row.action,
      emailId: row.email_id,
      campaignId: row.campaign_id,
      recipient: row.recipient,
      smtpId: row.smtp_id,
      ip: row.ip,
      userAgent: row.user_agent,
      metadata: row.metadata ? JSON.parse(row.metadata) : undefined,
      error: row.error,
    }));
  }

  // ============================================
  // Utils
  // ============================================

  private generateId(): string {
    return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

// ============================================
// Singleton
// ============================================

let resilienceService: ResilienceService | null = null;

export function getResilienceService(): ResilienceService {
  if (!resilienceService) {
    resilienceService = new ResilienceService();
  }
  return resilienceService;
}

export default ResilienceService;
