import React from 'react';
import { Mail, Send, Activity, Server, Users, TrendingUp } from 'lucide-react';
import { StatsCard } from '../components/StatsCard';
import { CampaignList } from '../components/CampaignList';
import { SMTPStatus } from '../components/SMTPStatus';
import { QueueChart } from '../components/Charts';
import { useCampaigns } from '../hooks/useCampaigns';
import { useSystemHealth, useQueueStats, useSMTPHealth } from '../hooks/useSystem';

export const Dashboard: React.FC = () => {
  const { data: campaigns = [], isLoading: campaignsLoading } = useCampaigns();
  const { data: health } = useSystemHealth();
  const { data: queueStats } = useQueueStats();
  const { data: smtpServers = [] } = useSMTPHealth();

  // Calculate stats
  const totalSent = campaigns.reduce((sum, c) => sum + c.sentCount, 0);
  const totalOpened = campaigns.reduce((sum, c) => sum + c.openedCount, 0);
  const totalClicked = campaigns.reduce((sum, c) => sum + c.clickedCount, 0);
  const openRate = totalSent > 0 ? Math.round((totalOpened / totalSent) * 100) : 0;
  const clickRate = totalSent > 0 ? Math.round((totalClicked / totalSent) * 100) : 0;

  const activeCampaigns = campaigns.filter((c) => c.status === 'running').length;
  const healthySMTPServers = smtpServers.filter((s) => s.status === 'healthy').length;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">Dashboard</h1>
          <p className="mt-1 text-gray-500">
            Overview of your email campaigns and system health
          </p>
        </div>
        <div className="flex items-center space-x-4">
          <span className="text-sm text-gray-500">
            Last updated: {new Date().toLocaleTimeString()}
          </span>
        </div>
      </div>

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <StatsCard
          title="Total Sent"
          value={totalSent.toLocaleString()}
          subtitle="Emails delivered"
          change={12}
          icon={<Send className="w-6 h-6" />}
          color="blue"
        />
        <StatsCard
          title="Open Rate"
          value={`${openRate}%`}
          subtitle={`${totalOpened.toLocaleString()} opens`}
          change={5}
          icon={<Mail className="w-6 h-6" />}
          color="green"
        />
        <StatsCard
          title="Click Rate"
          value={`${clickRate}%`}
          subtitle={`${totalClicked.toLocaleString()} clicks`}
          change={-2}
          icon={<TrendingUp className="w-6 h-6" />}
          color="purple"
        />
        <StatsCard
          title="Active Campaigns"
          value={activeCampaigns}
          subtitle={`${healthySMTPServers} healthy SMTP servers`}
          icon={<Activity className="w-6 h-6" />}
          color="yellow"
        />
      </div>

      {/* Queue Status */}
      {queueStats && (
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">Queue Status</h2>
          <QueueChart
            waiting={queueStats.waiting}
            active={queueStats.active}
            completed={queueStats.completed}
            failed={queueStats.failed}
          />
        </div>
      )}

      {/* Main Content Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Campaign List */}
        <div className="lg:col-span-2">
          {campaignsLoading ? (
            <div className="bg-white rounded-xl shadow-sm p-12 text-center">
              <div className="animate-spin w-8 h-8 border-2 border-blue-600 border-t-transparent rounded-full mx-auto" />
              <p className="mt-4 text-gray-500">Loading campaigns...</p>
            </div>
          ) : campaigns.length > 0 ? (
            <CampaignList campaigns={campaigns} />
          ) : (
            <div className="bg-white rounded-xl shadow-sm p-12 text-center">
              <Mail className="w-12 h-12 text-gray-400 mx-auto" />
              <h3 className="mt-4 text-lg font-medium text-gray-900">No campaigns yet</h3>
              <p className="mt-2 text-gray-500">Create your first campaign to get started</p>
            </div>
          )}
        </div>

        {/* SMTP Status */}
        <div>
          <SMTPStatus smtpServers={smtpServers} />
        </div>
      </div>

      {/* System Health */}
      {health && (
        <div className="bg-white rounded-xl shadow-sm p-6 border border-gray-200">
          <h2 className="text-lg font-semibold text-gray-900 mb-4">System Health</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">Memory Usage</p>
              <p className="text-lg font-semibold text-gray-900">{health.memory.heapUsed}</p>
            </div>
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">SMTP Servers</p>
              <p className="text-lg font-semibold text-gray-900">
                {health.smtp.availableServers} / {health.smtp.totalServers}
              </p>
            </div>
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">Queue Depth</p>
              <p className="text-lg font-semibold text-gray-900">{health.queue.waiting}</p>
            </div>
            <div className="p-4 bg-gray-50 rounded-lg">
              <p className="text-sm text-gray-500">Uptime</p>
              <p className="text-lg font-semibold text-gray-900">
                {Math.floor(health.memory.heapUsed ? 100 : 0)}%
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
