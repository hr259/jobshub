import React from 'react';
import { useParams, Link } from 'react-router-dom';
import { ArrowLeft, Play, Pause, Mail, Eye, MousePointer, AlertCircle } from 'lucide-react';
import { formatDistanceToNow, format } from 'date-fns';
import { useCampaign, useCampaignStats } from '../hooks/useCampaigns';
import { CampaignStatsChart, TimelineChart } from '../components/Charts';
import { StatsCard } from '../components/StatsCard';
import clsx from 'clsx';

export const CampaignDetail: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const { data: campaign, isLoading: campaignLoading } = useCampaign(id!);
  const { data: stats, isLoading: statsLoading } = useCampaignStats(id!);

  if (campaignLoading || statsLoading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="animate-spin w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full" />
      </div>
    );
  }

  if (!campaign || !stats) {
    return (
      <div className="text-center py-12">
        <AlertCircle className="w-12 h-12 text-red-500 mx-auto" />
        <h2 className="mt-4 text-lg font-medium text-gray-900">Campaign not found</h2>
        <Link to="/campaigns" className="mt-4 text-blue-600 hover:underline">
          Back to campaigns
        </Link>
      </div>
    );
  }

  const progress = Math.round((stats.sent / stats.total) * 100);

  // Mock timeline data - would come from API
  const timelineData = [
    { date: '2024-01-01', sent: 1000, opened: 250, clicked: 50 },
    { date: '2024-01-02', sent: 2000, opened: 600, clicked: 120 },
    { date: '2024-01-03', sent: 3000, opened: 900, clicked: 200 },
    { date: '2024-01-04', sent: 2500, opened: 750, clicked: 180 },
    { date: '2024-01-05', sent: 1500, opened: 450, clicked: 100 },
  ];

  return (
    <div className="space-y-6">
      {/* Back Button & Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-4">
          <Link
            to="/campaigns"
            className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-gray-900">{campaign.name}</h1>
            <p className="text-sm text-gray-500">
              Created {formatDistanceToNow(new Date(campaign.createdAt), { addSuffix: true })}
            </p>
          </div>
        </div>

        <div className="flex items-center space-x-3">
          <span
            className={clsx(
              'px-3 py-1 rounded-full text-sm font-medium',
              campaign.status === 'running' && 'bg-green-100 text-green-800',
              campaign.status === 'paused' && 'bg-yellow-100 text-yellow-800',
              campaign.status === 'completed' && 'bg-purple-100 text-purple-800',
              campaign.status === 'processing' && 'bg-blue-100 text-blue-800'
            )}
          >
            {campaign.status.charAt(0).toUpperCase() + campaign.status.slice(1)}
          </span>
        </div>
      </div>

      {/* Progress Bar */}
      <div className="bg-white rounded-xl shadow-sm p-6">
        <div className="flex items-center justify-between mb-4">
          <span className="text-sm font-medium text-gray-700">Campaign Progress</span>
          <span className="text-sm text-gray-500">
            {stats.sent.toLocaleString()} / {stats.total.toLocaleString()} ({progress}%)
          </span>
        </div>
        <div className="h-3 bg-gray-200 rounded-full overflow-hidden">
          <div
            className={clsx(
              'h-full rounded-full transition-all duration-500',
              campaign.status === 'running' ? 'bg-green-500 animate-pulse' : 'bg-blue-500'
            )}
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatsCard
          title="Total Emails"
          value={stats.total.toLocaleString()}
          icon={<Mail className="w-6 h-6" />}
          color="blue"
        />
        <StatsCard
          title="Sent"
          value={stats.sent.toLocaleString()}
          subtitle={`${Math.round((stats.sent / stats.total) * 100)}% delivery`}
          icon={<Play className="w-6 h-6" />}
          color="green"
        />
        <StatsCard
          title="Open Rate"
          value={`${stats.openRate}%`}
          subtitle={`${stats.opened.toLocaleString()} opens`}
          icon={<Eye className="w-6 h-6" />}
          color="yellow"
        />
        <StatsCard
          title="Click Rate"
          value={`${stats.clickRate}%`}
          subtitle={`${stats.clicked.toLocaleString()} clicks`}
          icon={<MousePointer className="w-6 h-6" />}
          color="purple"
        />
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Campaign Stats</h2>
          <CampaignStatsChart stats={stats} />
        </div>

        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Subject</h2>
          <p className="text-gray-700 mb-4">{campaign.subject}</p>
          
          <h3 className="text-sm font-medium text-gray-500 mb-2">Campaign ID</h3>
          <code className="text-xs bg-gray-100 px-2 py-1 rounded">{campaign.id}</code>
          
          <div className="mt-6 grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-gray-500">Bounced</p>
              <p className="text-lg font-semibold text-red-600">{stats.bounced.toLocaleString()}</p>
              <p className="text-xs text-gray-400">{stats.bounceRate}% bounce rate</p>
            </div>
            <div>
              <p className="text-sm text-gray-500">Failed</p>
              <p className="text-lg font-semibold text-gray-900">{stats.failed.toLocaleString()}</p>
            </div>
          </div>
        </div>
      </div>

      {/* Timeline Chart */}
      <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Activity Timeline</h2>
        <TimelineChart data={timelineData} />
      </div>
    </div>
  );
};
