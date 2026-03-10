/**
 * Prometheus Metrics - Performance monitoring
 * 
 * Metrics exposed:
 * - emails_sent_total: Counter of sent emails
 * - emails_failed_total: Counter of failed emails
 * - email_send_duration_seconds: Histogram of send duration
 * - queue_size: Gauge of queue size
 * - active_workers: Gauge of active workers
 * - smtp_reputation_score: Gauge of SMTP reputation
 * - memory_usage_bytes: Process memory usage
 */

import promClient from 'prom-client';
import { logger } from './logger';

// ============================================
// Registry
// ============================================

const register = new promClient.Registry();
promClient.collectDefaultMetrics({ register });

// ============================================
// Custom Metrics
// ============================================

// Email counters
export const emailsSentTotal = new promClient.Counter({
  name: 'emails_sent_total',
  help: 'Total number of emails sent',
  labelNames: ['smtp_id', 'campaign_id', 'status'],
  registers: [register],
});

export const emailsFailedTotal = new promClient.Counter({
  name: 'emails_failed_total',
  help: 'Total number of failed emails',
  labelNames: ['smtp_id', 'campaign_id', 'error_type'],
  registers: [register],
});

// Duration histogram
export const emailSendDuration = new promClient.Histogram({
  name: 'email_send_duration_seconds',
  help: 'Duration of email send attempts in seconds',
  labelNames: ['smtp_id'],
  buckets: [0.1, 0.5, 1, 2, 5, 10, 30],
  registers: [register],
});

// Queue metrics
export const queueSize = new promClient.Gauge({
  name: 'queue_size',
  help: 'Current size of the email queue',
  labelNames: ['queue_name', 'status'],
  registers: [register],
});

export const activeWorkers = new promClient.Gauge({
  name: 'active_workers',
  help: 'Number of active workers processing emails',
  registers: [register],
});

// SMTP metrics
export const smtpReputationScore = new promClient.Gauge({
  name: 'smtp_reputation_score',
  help: 'Reputation score of SMTP servers (0-100)',
  labelNames: ['smtp_id'],
  registers: [register],
});

export const smtpActiveConnections = new promClient.Gauge({
  name: 'smtp_active_connections',
  help: 'Number of active SMTP connections',
  labelNames: ['smtp_id'],
  registers: [register],
});

// Campaign metrics
export const campaignProgress = new promClient.Gauge({
  name: 'campaign_progress_percent',
  help: 'Campaign progress percentage',
  labelNames: ['campaign_id'],
  registers: [register],
});

export const campaignEmailsTotal = new promClient.Gauge({
  name: 'campaign_emails_total',
  help: 'Total emails in campaign',
  labelNames: ['campaign_id'],
  registers: [register],
});

// Blacklist metrics
export const blacklistSize = new promClient.Gauge({
  name: 'blacklist_size_total',
  help: 'Total number of blacklisted emails',
  labelNames: ['reason'],
  registers: [register],
});

// Bloom filter metrics
export const bloomFilterChecks = new promClient.Counter({
  name: 'bloom_filter_checks_total',
  help: 'Total number of bloom filter checks',
  labelNames: ['result'], // hit, miss, false_positive
  registers: [register],
});

// Rate limiting metrics
export const rateLimitHits = new promClient.Counter({
  name: 'rate_limit_hits_total',
  help: 'Total number of rate limit hits',
  labelNames: ['type'], // smtp, api
  registers: [register],
});

// Database metrics
export const dbQueryDuration = new promClient.Histogram({
  name: 'db_query_duration_seconds',
  help: 'Duration of database queries',
  labelNames: ['operation'], // select, insert, update
  buckets: [0.001, 0.01, 0.1, 1, 5],
  registers: [register],
});

export const dbConnections = new promClient.Gauge({
  name: 'db_connections_active',
  help: 'Number of active database connections',
  registers: [register],
});

// ============================================
// Helper Functions
// ============================================

/**
 * Record email send metrics
 */
export function recordEmailSent(
  smtpId: string,
  campaignId: string,
  durationMs: number,
  success: boolean
): void {
  const durationSeconds = durationMs / 1000;
  
  emailSendDuration.observe({ smtp_id: smtpId }, durationSeconds);
  
  if (success) {
    emailsSentTotal.inc({ smtp_id: smtpId, campaign_id: campaignId, status: 'success' });
  } else {
    emailsFailedTotal.inc({ smtp_id: smtpId, campaign_id: campaignId, error_type: 'unknown' });
  }
}

/**
 * Record campaign progress
 */
export function updateCampaignProgress(
  campaignId: string,
  total: number,
  sent: number
): void {
  campaignEmailsTotal.set({ campaign_id: campaignId }, total);
  campaignProgress.set({ campaign_id: campaignId }, (sent / total) * 100);
}

/**
 * Record SMTP reputation
 */
export function updateSMTPReputation(smtpId: string, score: number): void {
  smtpReputationScore.set({ smtp_id: smtpId }, score);
}

/**
 * Record queue size
 */
export function updateQueueSize(
  queueName: string,
  status: 'waiting' | 'active' | 'completed' | 'failed',
  size: number
): void {
  queueSize.set({ queue_name: queueName, status }, size);
}

/**
 * Record bloom filter check
 */
export function recordBloomFilterCheck(result: 'hit' | 'miss' | 'false_positive'): void {
  bloomFilterChecks.inc({ result });
}

/**
 * Record database query duration
 */
export function recordDBQuery(operation: 'select' | 'insert' | 'update', durationMs: number): void {
  dbQueryDuration.observe({ operation }, durationMs / 1000);
}

/**
 * Record blacklist update
 */
export function updateBlacklistMetrics(reasons: Record<string, number>): void {
  for (const [reason, count] of Object.entries(reasons)) {
    blacklistSize.set({ reason }, count);
  }
}

// ============================================
// Metrics Endpoint
// ============================================

/**
 * Get metrics in Prometheus format
 */
export async function getMetrics(): Promise<string> {
  return register.metrics();
}

/**
 * Get metrics content type
 */
export function getMetricsContentType(): string {
  return register.contentType;
}

/**
 * Reset all metrics (useful for testing)
 */
export function resetMetrics(): void {
  register.resetMetrics();
  logger.info('Metrics reset');
}

// Export register for advanced usage
export { register };
