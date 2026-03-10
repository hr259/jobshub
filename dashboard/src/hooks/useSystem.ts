import { useQuery } from 'react-query';
import {
  fetchSystemHealth,
  fetchQueueStats,
  fetchSMTPHealth,
  fetchSMTPWarmupStatuses,
} from '../services/api';

export const useSystemHealth = () => {
  return useQuery('system-health', fetchSystemHealth, {
    refetchInterval: 3000,
  });
};

export const useQueueStats = () => {
  return useQuery('queue-stats', fetchQueueStats, {
    refetchInterval: 2000,
  });
};

export const useSMTPHealth = () => {
  return useQuery('smtp-health', fetchSMTPHealth, {
    refetchInterval: 5000,
  });
};

export const useSMTPWarmup = () => {
  return useQuery('smtp-warmup', fetchSMTPWarmupStatuses, {
    refetchInterval: 10000,
  });
};
