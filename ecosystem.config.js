/**
 * PM2 Ecosystem Configuration
 * 
 * Usage:
 *   pm2 start ecosystem.config.js
 *   pm2 start ecosystem.config.js --env production
 * 
 * Scaling:
 *   pm2 scale api +3      # Add 3 more API instances
 *   pm2 scale worker 10   # Scale workers to 10
 */

module.exports = {
  apps: [
    // ============================================
    // API Servers
    // ============================================
    {
      name: 'api',
      script: './dist/main-v2.js',
      instances: 'max',           // Use all CPU cores
      exec_mode: 'cluster',       // Enable cluster mode
      max_memory_restart: '1G',   // Restart if memory > 1GB
      
      // Environment variables
      env: {
        NODE_ENV: 'development',
        PORT: 3000,
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 3000,
      },

      // Logging
      log_file: './logs/combined.log',
      out_file: './logs/out.log',
      error_file: './logs/error.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,

      // Auto-restart
      autorestart: true,
      restart_delay: 3000,
      max_restarts: 10,
      min_uptime: '10s',

      // Health monitoring
      kill_timeout: 5000,
      listen_timeout: 10000,
      
      // Advanced
      instance_var: 'INSTANCE_ID',
      increment_var: 'PORT',      // Each instance gets different port (3000, 3001, ...)
      
      // Cron (optional - for periodic tasks)
      // cron_restart: '0 3 * * *',  // Restart at 3 AM daily
    },

    // ============================================
    // Queue Workers (Dedicated)
    // ============================================
    {
      name: 'worker',
      script: './dist/worker.js',  // Separate worker process
      instances: 4,                // 4 dedicated workers
      exec_mode: 'fork',           // Workers run independently
      
      env: {
        NODE_ENV: 'development',
        REDIS_HOST: 'localhost',
        REDIS_PORT: 6379,
        WORKER_CONCURRENCY: 5,     // Process 5 jobs concurrently per worker
      },
      env_production: {
        NODE_ENV: 'production',
        WORKER_CONCURRENCY: 10,
      },

      // Worker-specific logging
      log_file: './logs/worker-combined.log',
      out_file: './logs/worker-out.log',
      error_file: './logs/worker-error.log',
      
      // Workers can consume more memory
      max_memory_restart: '2G',
      
      autorestart: true,
      restart_delay: 5000,
    },

    // ============================================
    // Cron Jobs (Scheduled tasks)
    ============================================
    {
      name: 'cron-cleanup',
      script: './dist/cron/cleanup.js',
      instances: 1,
      exec_mode: 'fork',
      cron_restart: '0 2 * * *',   // Run daily at 2 AM
      autorestart: false,          // Don't restart after completion
      
      env: {
        NODE_ENV: 'production',
      },
    },

    // ============================================
    // Metrics Exporter (Optional)
    // ============================================
    {
      name: 'metrics',
      script: './dist/metrics-server.js',
      instances: 1,
      exec_mode: 'fork',
      
      env: {
        NODE_ENV: 'production',
        METRICS_PORT: 9090,
      },
      
      max_memory_restart: '256M',
    },
  ],

  // ============================================
  // Deployment Configuration
  // ============================================
  deploy: {
    production: {
      user: 'deploy',
      host: ['server1.yourdomain.com', 'server2.yourdomain.com'],
      ref: 'origin/main',
      repo: 'git@github.com:yourusername/bulk-email-sender.git',
      path: '/var/www/bulk-email-sender',
      
      'pre-setup': 'apt-get install git',
      'post-setup': 'npm install && npm run build',
      
      'pre-deploy-local': "echo 'Starting deployment...'",
      'post-deploy': 'npm install && npm run build && pm2 reload ecosystem.config.js --env production',
      'pre-setup': 'apt-get install git',
      
      env: {
        NODE_ENV: 'production',
      },
    },
  },
};
