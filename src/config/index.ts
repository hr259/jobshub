/**
 * Configuration management for the email sender system
 * Loads and validates environment variables
 */

import dotenv from 'dotenv';
import { z } from 'zod';
import type { AppConfig, SMTPConfig } from '../types';

// Load environment variables
dotenv.config();

// ============================================
// Validation Schemas
// ============================================

const smtpConfigSchema = z.object({
  id: z.string(),
  host: z.string(),
  port: z.number().int().positive(),
  secure: z.boolean(),
  auth: z.object({
    user: z.string(),
    pass: z.string(),
  }),
  from: z.string(),
  rateLimit: z.number().int().positive().default(100),
  priority: z.number().int().positive().default(1),
});

const configSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().transform(Number).default('3000'),
  API_KEY: z.string().min(1, 'API_KEY is required'),
  
  // Redis
  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.string().transform(Number).default('6379'),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_DB: z.string().transform(Number).default('0'),
  
  // Database
  DATABASE_URL: z.string().default('./data/email_sender.db'),
  
  // SMTP Servers (JSON string)
  SMTP_SERVERS: z.string().transform((val): SMTPConfig[] => {
    try {
      const parsed = JSON.parse(val);
      if (!Array.isArray(parsed)) {
        throw new Error('SMTP_SERVERS must be an array');
      }
      return parsed.map((item, index) => {
        const result = smtpConfigSchema.safeParse(item);
        if (!result.success) {
          throw new Error(`Invalid SMTP config at index ${index}: ${result.error.message}`);
        }
        return result.data;
      });
    } catch (error) {
      console.warn('Failed to parse SMTP_SERVERS, using defaults:', error);
      return getDefaultSMTPConfig();
    }
  }),
  
  // Email settings
  EMAILS_PER_MINUTE: z.string().transform(Number).default('50'),
  MAX_RETRIES: z.string().transform(Number).default('3'),
  RETRY_DELAY_MS: z.string().transform(Number).default('5000'),
  BATCH_SIZE: z.string().transform(Number).default('100'),
  
  // Webhook
  WEBHOOK_SECRET: z.string().default('default-webhook-secret'),
  WEBHOOK_PATH: z.string().default('/webhooks/email-events'),
  
  // Tracking
  TRACK_OPENS: z.string().transform((v) => v === 'true').default('true'),
  TRACK_CLICKS: z.string().transform((v) => v === 'true').default('true'),
  TRACKING_DOMAIN: z.string().default('http://localhost:3000'),
  
  // Logging
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
  LOG_DIR: z.string().default('./logs'),
});

// ============================================
// Default Configurations
// ============================================

function getDefaultSMTPConfig(): SMTPConfig[] {
  return [
    {
      id: 'ethereal',
      host: 'smtp.ethereal.email',
      port: 587,
      secure: false,
      auth: {
        user: process.env.ETHEREAL_USER || 'test@ethereal.email',
        pass: process.env.ETHEREAL_PASS || 'testpassword',
      },
      from: 'Test <test@example.com>',
      rateLimit: 50,
      priority: 1,
    },
  ];
}

// ============================================
// Parse and Validate
// ============================================

const parseResult = configSchema.safeParse(process.env);

if (!parseResult.success) {
  console.error('❌ Configuration validation failed:');
  parseResult.error.errors.forEach((err) => {
    console.error(`  - ${err.path.join('.')}: ${err.message}`);
  });
  process.exit(1);
}

const env = parseResult.data;

// ============================================
// Export Configuration
// ============================================

export const config: AppConfig = {
  nodeEnv: env.NODE_ENV,
  port: env.PORT,
  apiKey: env.API_KEY,
  databaseUrl: env.DATABASE_URL,
  redis: {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD,
    db: env.REDIS_DB,
  },
  smtp: {
    servers: env.SMTP_SERVERS,
  },
  email: {
    emailsPerMinute: env.EMAILS_PER_MINUTE,
    maxRetries: env.MAX_RETRIES,
    retryDelayMs: env.RETRY_DELAY_MS,
    batchSize: env.BATCH_SIZE,
  },
  tracking: {
    trackOpens: env.TRACK_OPENS,
    trackClicks: env.TRACK_CLICKS,
    trackingDomain: env.TRACKING_DOMAIN,
  },
  webhook: {
    secret: env.WEBHOOK_SECRET,
    path: env.WEBHOOK_PATH,
  },
  logging: {
    level: env.LOG_LEVEL,
    dir: env.LOG_DIR,
  },
};

// ============================================
// Helper Functions
// ============================================

export function isDevelopment(): boolean {
  return config.nodeEnv === 'development';
}

export function isProduction(): boolean {
  return config.nodeEnv === 'production';
}

export function isTest(): boolean {
  return config.nodeEnv === 'test';
}

export function getRedisConnectionString(): string {
  const { host, port, password, db } = config.redis;
  const auth = password ? `:${password}@` : '';
  return `redis://${auth}${host}:${port}/${db}`;
}

export default config;
