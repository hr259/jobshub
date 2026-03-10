import axios from 'axios';
import type {
  Campaign,
  CampaignStats,
  SMTPHealth,
  SMTPWarmupStatus,
  QueueStats,
  SystemHealth,
  TrackingEvent,
  AnalyticsData,
  CreateCampaignInput,
} from '../types';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

const api = axios.create({
  baseURL: API_URL,
  headers: {
    'Content-Type': 'application/json',
    'X-API-Key': import.meta.env.VITE_API_KEY || 'default-key',
  },
});

// Campaigns
export const fetchCampaigns = async (): Promise<Campaign[]> => {
  const { data } = await api.get('/api/campaigns');
  return data.data;
};

export const fetchCampaign = async (id: string): Promise<Campaign> => {
  const { data } = await api.get(`/api/campaigns/${id}`);
  return data.data;
};

export const fetchCampaignStats = async (id: string): Promise<CampaignStats> => {
  const { data } = await api.get(`/api/campaigns/${id}/stats`);
  return data.data;
};

export const createCampaign = async (input: CreateCampaignInput): Promise<Campaign> => {
  const { data } = await api.post('/api/campaigns', input);
  return data.data;
};

export const pauseCampaign = async (id: string): Promise<void> => {
  await api.post(`/api/campaigns/${id}/pause`);
};

export const resumeCampaign = async (id: string): Promise<void> => {
  await api.post(`/api/campaigns/${id}/resume`);
};

// SMTP
export const fetchSMTPHealth = async (): Promise<SMTPHealth[]> => {
  const { data } = await api.get('/api/stats/smtp');
  return data.data;
};

export const fetchSMTPWarmupStatuses = async (): Promise<SMTPWarmupStatus[]> => {
  const { data } = await api.get('/api/stats/smtp/warmup');
  return data.data;
};

export const toggleSMTP = async (id: string, active: boolean): Promise<void> => {
  await api.post(`/api/stats/smtp/${id}/toggle`, { active });
};

// Queue
export const fetchQueueStats = async (): Promise<QueueStats> => {
  const { data } = await api.get('/api/stats/queue');
  return data.data;
};

// System Health
export const fetchSystemHealth = async (): Promise<SystemHealth> => {
  const { data } = await api.get('/health/detailed');
  return data;
};

// Analytics
export const fetchAnalytics = async (campaignId: string): Promise<AnalyticsData> => {
  const { data } = await api.get(`/api/stats/campaigns/${campaignId}/analytics`);
  return data.data;
};

export const fetchTrackingEvents = async (campaignId: string, limit = 50): Promise<TrackingEvent[]> => {
  const { data } = await api.get(`/api/campaigns/${campaignId}/timeline?limit=${limit}`);
  return data.data;
};

// Metrics (Prometheus)
export const fetchMetrics = async (): Promise<string> => {
  const { data } = await api.get('/metrics');
  return data;
};

export default api;
