import { useQuery, useMutation, useQueryClient } from 'react-query';
import {
  fetchCampaigns,
  fetchCampaign,
  fetchCampaignStats,
  createCampaign,
  pauseCampaign,
  resumeCampaign,
} from '../services/api';
import type { CreateCampaignInput } from '../types';

export const useCampaigns = () => {
  return useQuery('campaigns', fetchCampaigns, {
    refetchInterval: 5000, // Refetch every 5 seconds
  });
};

export const useCampaign = (id: string) => {
  return useQuery(['campaign', id], () => fetchCampaign(id), {
    enabled: !!id,
    refetchInterval: 3000,
  });
};

export const useCampaignStats = (id: string) => {
  return useQuery(['campaign-stats', id], () => fetchCampaignStats(id), {
    enabled: !!id,
    refetchInterval: 2000,
  });
};

export const useCreateCampaign = () => {
  const queryClient = useQueryClient();

  return useMutation(createCampaign, {
    onSuccess: () => {
      queryClient.invalidateQueries('campaigns');
    },
  });
};

export const usePauseCampaign = () => {
  const queryClient = useQueryClient();

  return useMutation((id: string) => pauseCampaign(id), {
    onSuccess: () => {
      queryClient.invalidateQueries('campaigns');
    },
  });
};

export const useResumeCampaign = () => {
  const queryClient = useQueryClient();

  return useMutation((id: string) => resumeCampaign(id), {
    onSuccess: () => {
      queryClient.invalidateQueries('campaigns');
    },
  });
};
