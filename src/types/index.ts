/**
 * Central types definition for the email sender system
 */

// ============================================
// SMTP Types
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
  priority: number;
}

export interface SMTPStatus {
  config: SMTPConfig;
  isActive: boolean;
  failureCount: number;
  lastUsed: Date | null;
  lastFailed: Date | null;
  consecutiveFailures: number;
  totalSent: number;
  totalFailed: number;
}

export interface SMTPSendResult {
  success: boolean;
  messageId?: string;
  error?: string;
  smtpId: string;
}

// ============================================
// Email Types
// ============================================

export interface EmailAddress {
  email: string;
  name?: string;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer | string;
  contentType?: string;
}

export interface EmailData {
  to: EmailAddress | EmailAddress[];
  subject: string;
  html?: string;
  text?: string;
  from?: EmailAddress;
  replyTo?: EmailAddress;
  attachments?: EmailAttachment[];
  headers?: Record<string, string>;
  tags?: string[];
  metadata?: Record<string, unknown>;
}

export interface EmailJobData {
  emailId: string;
  campaignId?: string;
  emailData: EmailData;
  attempt: number;
  maxRetries: number;
  createdAt: string;
}

export interface EmailRecord {
  id: string;
  campaignId: string | null;
  recipient: string;
  subject: string;
  status: EmailStatus;
  smtpId: string | null;
  messageId: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  openedAt: string | null;
  clickedAt: string | null;
  bouncedAt: string | null;
  complaintAt: string | null;
  errorMessage: string | null;
  retryCount: number;
  metadata: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================
// Campaign Types
// ============================================

export type EmailStatus = 
  | 'pending' 
  | 'queued' 
  | 'sending' 
  | 'sent' 
  | 'delivered' 
  | 'opened' 
  | 'clicked' 
  | 'bounced' 
  | 'complained' 
  | 'failed';

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  subject: string;
  templateId: string | null;
  fromEmail: string;
  fromName: string;
  status: CampaignStatus;
  totalEmails: number;
  sentCount: number;
  deliveredCount: number;
  openedCount: number;
  clickedCount: number;
  bouncedCount: number;
  failedCount: number;
  scheduledAt: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type CampaignStatus = 
  | 'draft' 
  | 'scheduled' 
  | 'running' 
  | 'paused' 
  | 'completed' 
  | 'cancelled';

export interface CreateCampaignInput {
  name: string;
  description?: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
  fromEmail: string;
  fromName: string;
  recipients: string[];
  scheduledAt?: Date;
}

// ============================================
// Tracking Event Types
// ============================================

export type TrackingEventType = 
  | 'sent'
  | 'delivered' 
  | 'open'
  | 'click'
  | 'bounce'
  | 'complaint'
  | 'unsubscribe';

export interface TrackingEvent {
  id: string;
  emailId: string;
  campaignId: string | null;
  eventType: TrackingEventType;
  occurredAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  url: string | null;
  metadata: string | null;
  createdAt: string;
}

export interface WebhookPayload {
  event: TrackingEventType;
  email: string;
  messageId: string;
  timestamp: string;
  provider?: string;
  metadata?: Record<string, unknown>;
}

// ============================================
// Queue Types
// ============================================

export interface QueueStats {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
  paused: boolean;
}

export interface JobProgress {
  jobId: string;
  emailId: string;
  status: EmailStatus;
  progress: number;
  message?: string;
}

// ============================================
// API Types
// ============================================

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
  meta?: {
    page?: number;
    limit?: number;
    total?: number;
  };
}

export interface CampaignStats {
  campaignId: string;
  total: number;
  pending: number;
  sent: number;
  delivered: number;
  opened: number;
  clicked: number;
  bounced: number;
  failed: number;
  deliveryRate: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
}

export interface DashboardStats {
  totalCampaigns: number;
  totalEmails: number;
  emailsToday: number;
  emailsThisWeek: number;
  emailsThisMonth: number;
  averageDeliveryRate: number;
  averageOpenRate: number;
  topPerformingCampaigns: CampaignStats[];
  recentErrors: Array<{
    email: string;
    error: string;
    timestamp: string;
  }>;
}

// ============================================
// Configuration Types
// ============================================

export interface AppConfig {
  nodeEnv: string;
  port: number;
  apiKey: string;
  databaseUrl: string;
  redis: {
    host: string;
    port: number;
    password?: string;
    db: number;
  };
  smtp: {
    servers: SMTPConfig[];
  };
  email: {
    emailsPerMinute: number;
    maxRetries: number;
    retryDelayMs: number;
    batchSize: number;
  };
  tracking: {
    trackOpens: boolean;
    trackClicks: boolean;
    trackingDomain: string;
  };
  webhook: {
    secret: string;
    path: string;
  };
  logging: {
    level: string;
    dir: string;
  };
}

// ============================================
// Report Types
// ============================================

export interface ReportFilters {
  campaignId?: string;
  startDate?: Date;
  endDate?: Date;
  status?: EmailStatus;
  smtpId?: string;
}

export interface EmailReport {
  generatedAt: string;
  filters: ReportFilters;
  summary: {
    total: number;
    byStatus: Record<EmailStatus, number>;
    bySmtp: Record<string, number>;
  };
  emails: Array<{
    id: string;
    recipient: string;
    status: EmailStatus;
    sentAt: string | null;
    errorMessage: string | null;
  }>;
}
