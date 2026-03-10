import React from 'react';
import { Server, AlertTriangle, Snowflake, Activity } from 'lucide-react';
import clsx from 'clsx';
import type { SMTPHealth } from '../types';

interface SMTPStatusProps {
  smtpServers: SMTPHealth[];
}

const getScoreColor = (score: number) => {
  if (score >= 90) return 'text-green-600';
  if (score >= 70) return 'text-yellow-600';
  if (score >= 50) return 'text-orange-600';
  return 'text-red-600';
};

const getScoreBg = (score: number) => {
  if (score >= 90) return 'bg-green-100';
  if (score >= 70) return 'bg-yellow-100';
  if (score >= 50) return 'bg-orange-100';
  return 'bg-red-100';
};

const getStatusIcon = (status: SMTPHealth['status']) => {
  switch (status) {
    case 'healthy':
      return <Activity className="w-5 h-5 text-green-600" />;
    case 'degraded':
      return <AlertTriangle className="w-5 h-5 text-yellow-600" />;
    case 'cooling':
      return <Snowflake className="w-5 h-5 text-blue-600" />;
    default:
      return <Server className="w-5 h-5 text-gray-600" />;
  }
};

export const SMTPStatus: React.FC<SMTPStatusProps> = ({ smtpServers }) => {
  return (
    <div className="bg-white rounded-xl shadow-sm border border-gray-200">
      <div className="px-6 py-4 border-b border-gray-200">
        <h2 className="text-lg font-semibold text-gray-900">SMTP Health</h2>
      </div>

      <div className="p-6 space-y-4">
        {smtpServers.map((smtp) => (
          <div
            key={smtp.smtpId}
            className={clsx(
              'p-4 rounded-lg border transition-all',
              smtp.status === 'healthy'
                ? 'border-green-200 bg-green-50'
                : smtp.status === 'cooling'
                ? 'border-blue-200 bg-blue-50'
                : 'border-yellow-200 bg-yellow-50'
            )}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center space-x-3">
                {getStatusIcon(smtp.status)}
                <div>
                  <p className="text-sm font-medium text-gray-900">{smtp.smtpId}</p>
                  <p className="text-xs text-gray-500 capitalize">{smtp.status}</p>
                </div>
              </div>

              <div className="flex items-center space-x-6">
                {/* Health Score */}
                <div className={clsx('px-3 py-1 rounded-full text-sm font-bold', getScoreBg(smtp.score))}>
                  <span className={getScoreColor(smtp.score)}>{Math.round(smtp.score)}</span>
                </div>

                {/* Stats */}
                <div className="text-right text-sm">
                  <p className="text-gray-900">
                    {smtp.totalSent.toLocaleString()} sent
                  </p>
                  {smtp.totalFailed > 0 && (
                    <p className="text-red-600">{smtp.totalFailed.toLocaleString()} failed</p>
                  )}
                </div>
              </div>
            </div>

            {/* Cooldown Progress */}
            {smtp.cooldownUntil && (
              <div className="mt-3">
                <div className="flex items-center justify-between text-xs text-gray-600 mb-1">
                  <span>Cooling down...</span>
                  <span>
                    {Math.max(0, Math.ceil((new Date(smtp.cooldownUntil).getTime() - Date.now()) / 60000))}m
                    remaining
                  </span>
                </div>
                <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                  <div className="h-full bg-blue-500 rounded-full animate-pulse" style={{ width: '60%' }} />
                </div>
              </div>
            )}

            {/* Consecutive Failures Warning */}
            {smtp.consecutiveFailures > 2 && (
              <div className="mt-2 text-xs text-red-600">
                ⚠️ {smtp.consecutiveFailures} consecutive failures
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
