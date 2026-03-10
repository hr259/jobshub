import React from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { Play, Pause, Mail, AlertCircle, CheckCircle, Clock } from 'lucide-react';
import clsx from 'clsx';
import type { Campaign } from '../types';
import { usePauseCampaign, useResumeCampaign } from '../hooks/useCampaigns';

interface CampaignListProps {
  campaigns: Campaign[];
}

const statusConfig = {
  draft: { icon: Clock, color: 'text-gray-500', bg: 'bg-gray-100' },
  processing: { icon: Mail, color: 'text-blue-500', bg: 'bg-blue-100' },
  running: { icon: Play, color: 'text-green-500', bg: 'bg-green-100' },
  paused: { icon: Pause, color: 'text-yellow-500', bg: 'bg-yellow-100' },
  completed: { icon: CheckCircle, color: 'text-purple-500', bg: 'bg-purple-100' },
};

export const CampaignList: React.FC<CampaignListProps> = ({ campaigns }) => {
  const pauseCampaign = usePauseCampaign();
  const resumeCampaign = useResumeCampaign();

  const handleToggle = (campaign: Campaign) => {
    if (campaign.status === 'running') {
      pauseCampaign.mutate(campaign.id);
    } else if (campaign.status === 'paused') {
      resumeCampaign.mutate(campaign.id);
    }
  };

  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="px-6 py-4 border-b border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900">Recent Campaigns</h2>
      </div>

      <div className="divide-y divide-gray-200">
        {campaigns.map((campaign) => {
          const status = statusConfig[campaign.status];
          const StatusIcon = status.icon;
          const progress = Math.round((campaign.sentCount / campaign.totalEmails) * 100);

          return (
            <div key={campaign.id} className="px-6 py-4 hover:bg-gray-50 transition-colors">
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-4">
                  {/* Status Icon */}
                  <div className={clsx('p-2 rounded-lg', status.bg)}>
                    <StatusIcon className={clsx('w-5 h-5', status.color)} />
                  </div>

                  {/* Campaign Info */}
                  <div>
                    <Link
                      to={`/campaigns/${campaign.id}`}
                      className="text-sm font-medium text-gray-900 hover:text-blue-600"
                    >
                      {campaign.name}
                    </Link>
                    <p className="text-sm text-gray-500">{campaign.subject}</p>
                    <p className="text-xs text-gray-400 mt-1">
                      {formatDistanceToNow(new Date(campaign.createdAt), { addSuffix: true })}
                    </p>
                  </div>
                </div>

                {/* Progress & Stats */}
                <div className="flex items-center space-x-6">
                  <div className="text-right">
                    <p className="text-sm font-medium text-gray-900">
                      {campaign.sentCount.toLocaleString()} / {campaign.totalEmails.toLocaleString()}
                    </p>
                    <p className="text-xs text-gray-500">{progress}% sent</p>
                  </div>

                  {/* Progress Bar */}
                  <div className="w-32">
                    <div className="h-2 bg-gray-200 rounded-full overflow-hidden">
                      <div
                        className={clsx(
                          'h-full rounded-full transition-all duration-500',
                          campaign.status === 'running' ? 'bg-green-500 animate-pulse' : 'bg-blue-500'
                        )}
                        style={{ width: `${progress}%` }}
                      />
                    </div>
                  </div>

                  {/* Action Button */}
                  {(campaign.status === 'running' || campaign.status === 'paused') && (
                    <button
                      onClick={() => handleToggle(campaign)}
                      className={clsx(
                        'p-2 rounded-lg transition-colors',
                        campaign.status === 'running'
                          ? 'hover:bg-yellow-100 text-yellow-600'
                          : 'hover:bg-green-100 text-green-600'
                      )}
                    >
                      {campaign.status === 'running' ? (
                        <Pause className="w-5 h-5" />
                      ) : (
                        <Play className="w-5 h-5" />
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
