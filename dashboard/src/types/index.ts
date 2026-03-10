export interface Campaign {
  id: string;
  name: string;
  subject: string;
  status: 'draft' | 'processing' | 'running' | 'paused' | 'completed';
  totalEmails: number;
  sentCount: number;
  openedCount: number;
  clickedCount: number;
  bouncedCount: number;
  failedCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignStats {
  total: number;
  sent: number;
  opened: number;
  clicked: number;
  bounced: number;
  failed: number;
  openRate: number;
  clickRate: number;
  bounceRate: number;
}

export interface SMTPHealth {
  smtpId: string;
  score: number;
  status: 'healthy' | 'degraded' | 'cooling' | 'paused';
  totalSent: number;
  totalFailed: number;
  consecutiveFailures: number;
  lastUsed: string | null;
  cooldownUntil: string | null;
}

export interface SMTPWarmupStatus {
  smtpId: string;
  currentLimit: number;
  targetLimit: number;
  currentDay: number;
  healthScore: number;
  status: 'warming' | 'active' | 'paused' | 'failed';
  progress: number;
}

export interface QueueStats {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
  delayed: number;
}

export interface SystemHealth {
  status: 'healthy' | 'degraded' | 'unhealthy';
  timestamp: string;
  smtp: {
    totalServers: number;
    availableServers: number;
    coolingServers: number;
  };
  queue: QueueStats;
  memory: {
    heapUsed: string;
    heapTotal: string;
    rss: string;
  };
}

export interface TrackingEvent {
  id: string;
  emailId: string;
  campaignId: string;
  type: 'open' | 'click' | 'bounce' | 'deliver' | 'complaint';
  url?: string;
  ipAddress?: string;
  userAgent?: string;
  timestamp: string;
  device?: {
    type: 'mobile' | 'desktop' | 'tablet';
    browser: string;
    os: string;
  };
}

export interface AnalyticsData {
  timeline: Array<{
    date: string;
    sent: number;
    opened: number;
    clicked: number;
  }>;
  devices: Array<{
    type: string;
    count: number;
    percentage: number;
  }>;
  browsers: Array<{
    name: string;
    count: number;
  }>;
}

export interface CreateCampaignInput {
  name: string;
  subject: string;
  html: string;
  from: {
    email: string;
    name: string;
  };
  recipients: string[];
}
