import React from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  AreaChart,
  Area,
} from 'recharts';
import type { CampaignStats, AnalyticsData } from '../types';

const COLORS = ['#3B82F6', '#10B981', '#F59E0B', '#EF4444', '#8B5CF6'];

interface CampaignChartProps {
  stats: CampaignStats;
}

export const CampaignStatsChart: React.FC<CampaignChartProps> = ({ stats }) => {
  const data = [
    { name: 'Sent', value: stats.sent, color: '#3B82F6' },
    { name: 'Opened', value: stats.opened, color: '#10B981' },
    { name: 'Clicked', value: stats.clicked, color: '#F59E0B' },
    { name: 'Bounced', value: stats.bounced, color: '#EF4444' },
    { name: 'Failed', value: stats.failed, color: '#6B7280' },
  ];

  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout="vertical">
          <CartesianGrid strokeDasharray="3 3" horizontal={false} />
          <XAxis type="number" />
          <YAxis type="category" dataKey="name" width={80} />
          <Tooltip />
          <Bar dataKey="value" radius={[0, 4, 4, 0]}>
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};

interface TimelineChartProps {
  data: AnalyticsData['timeline'];
}

export const TimelineChart: React.FC<TimelineChartProps> = ({ data }) => {
  return (
    <div className="h-80">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data}>
          <CartesianGrid strokeDasharray="3 3" />
          <XAxis dataKey="date" tickFormatter={(date) => new Date(date).toLocaleDateString()} />
          <YAxis />
          <Tooltip />
          <Legend />
          <Area
            type="monotone"
            dataKey="sent"
            stackId="1"
            stroke="#3B82F6"
            fill="#3B82F6"
            fillOpacity={0.6}
            name="Sent"
          />
          <Area
            type="monotone"
            dataKey="opened"
            stackId="1"
            stroke="#10B981"
            fill="#10B981"
            fillOpacity={0.6}
            name="Opened"
          />
          <Area
            type="monotone"
            dataKey="clicked"
            stackId="1"
            stroke="#F59E0B"
            fill="#F59E0B"
            fillOpacity={0.6}
            name="Clicked"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
};

interface DeviceChartProps {
  data: AnalyticsData['devices'];
}

export const DeviceChart: React.FC<DeviceChartProps> = ({ data }) => {
  return (
    <div className="h-64">
      <ResponsiveContainer width="100%" height="100%">
        <PieChart>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            innerRadius={60}
            outerRadius={80}
            paddingAngle={5}
            dataKey="count"
          >
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
            ))}
          </Pie>
          <Tooltip />
          <Legend />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
};

interface QueueChartProps {
  waiting: number;
  active: number;
  completed: number;
  failed: number;
}

export const QueueChart: React.FC<QueueChartProps> = ({ waiting, active, completed, failed }) => {
  const data = [
    { name: 'Waiting', value: waiting, color: '#F59E0B' },
    { name: 'Active', value: active, color: '#3B82F6' },
    { name: 'Completed', value: completed, color: '#10B981' },
    { name: 'Failed', value: failed, color: '#EF4444' },
  ];

  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="name" />
          <YAxis />
          <Tooltip />
          <Bar dataKey="value" radius={[4, 4, 0, 0]}>
            {data.map((entry, index) => (
              <Cell key={`cell-${index}`} fill={entry.color} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
};
