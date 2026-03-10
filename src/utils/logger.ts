/**
 * Winston logger configuration with daily rotation
 */

import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import path from 'path';
import { config } from '../config';

// Ensure logs directory exists
const logsDir = path.resolve(config.logging.dir);

// ============================================
// Log Format Configuration
// ============================================

const consoleFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.colorize(),
  winston.format.printf(({ level, message, timestamp, ...metadata }) => {
    let msg = `${timestamp} [${level}]: ${message}`;
    if (Object.keys(metadata).length > 0) {
      msg += ` ${JSON.stringify(metadata)}`;
    }
    return msg;
  })
);

const fileFormat = winston.format.combine(
  winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
  winston.format.errors({ stack: true }),
  winston.format.json()
);

// ============================================
// Transports Configuration
// ============================================

const transports: winston.transport[] = [];

// Console transport (always enabled)
transports.push(
  new winston.transports.Console({
    format: consoleFormat,
  })
);

// File transports (only in production or if explicitly enabled)
if (config.isProduction() || process.env.ENABLE_FILE_LOGS === 'true') {
  // Combined log file with rotation
  transports.push(
    new DailyRotateFile({
      filename: path.join(logsDir, 'combined-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '14d',
      format: fileFormat,
    })
  );

  // Error log file
  transports.push(
    new DailyRotateFile({
      filename: path.join(logsDir, 'error-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '20m',
      maxFiles: '30d',
      level: 'error',
      format: fileFormat,
    })
  );

  // Email sending log
  transports.push(
    new DailyRotateFile({
      filename: path.join(logsDir, 'emails-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      zippedArchive: true,
      maxSize: '50m',
      maxFiles: '30d',
      format: fileFormat,
    })
  );
}

// ============================================
// Create Logger
// ============================================

export const logger = winston.createLogger({
  level: config.logging.level,
  defaultMeta: { service: 'email-sender' },
  transports,
  exitOnError: false,
});

// ============================================
// Helper Functions
// ============================================

export function logEmailEvent(
  event: 'sent' | 'failed' | 'retry' | 'bounced' | 'delivered',
  emailId: string,
  details: Record<string, unknown>
): void {
  logger.info(`Email ${event}`, {
    type: 'email_event',
    event,
    emailId,
    ...details,
  });
}

export function logCampaignEvent(
  event: 'started' | 'paused' | 'resumed' | 'completed' | 'cancelled',
  campaignId: string,
  details: Record<string, unknown>
): void {
  logger.info(`Campaign ${event}`, {
    type: 'campaign_event',
    event,
    campaignId,
    ...details,
  });
}

export function logSMTPEvent(
  event: 'connected' | 'failed' | 'rotated' | 'disabled',
  smtpId: string,
  details?: Record<string, unknown>
): void {
  logger.info(`SMTP ${event}`, {
    type: 'smtp_event',
    event,
    smtpId,
    ...details,
  });
}

export function logQueueEvent(
  event: 'job_added' | 'job_completed' | 'job_failed' | 'paused' | 'resumed',
  jobId: string,
  details?: Record<string, unknown>
): void {
  logger.info(`Queue ${event}`, {
    type: 'queue_event',
    event,
    jobId,
    ...details,
  });
}

// ============================================
// Request Logger (for Express)
// ============================================

export function createRequestLogger() {
  return (req: any, res: any, next: any) => {
    const start = Date.now();
    
    res.on('finish', () => {
      const duration = Date.now() - start;
      logger.info('HTTP Request', {
        type: 'http_request',
        method: req.method,
        path: req.path,
        statusCode: res.statusCode,
        duration,
        ip: req.ip,
        userAgent: req.get('user-agent'),
      });
    });
    
    next();
  };
}

export default logger;
