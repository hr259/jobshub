/**
 * Node.js Cluster Module - Multi-process server
 * 
 * Features:
 * - Utilizes all CPU cores
 * - Automatic worker restart on crash
 * - Graceful shutdown handling
 * - Load balancing across workers
 */

import cluster from 'cluster';
import os from 'os';
import { createServer } from 'http';
import { logger } from './utils/logger';
import { config } from './config';

// ============================================
// Configuration
// ============================================

const NUM_WORKERS = process.env.WORKERS 
  ? parseInt(process.env.WORKERS, 10) 
  : os.cpus().length;

const GRACEFUL_SHUTDOWN_TIMEOUT = 30000; // 30 seconds

// ============================================
// Master Process
// ============================================

function startMaster(): void {
  logger.info(`Master ${process.pid} is running`);
  logger.info(`Starting ${NUM_WORKERS} workers...`);

  // Track worker status
  const workers: Map<number, cluster.Worker> = new Map();

  // Fork workers
  for (let i = 0; i < NUM_WORKERS; i++) {
    const worker = cluster.fork();
    workers.set(worker.id, worker);
  }

  // Handle worker events
  cluster.on('exit', (worker, code, signal) => {
    logger.warn(`Worker ${worker.process.pid} died (${signal || code}). Restarting...`);
    
    // Remove dead worker
    workers.delete(worker.id);
    
    // Fork new worker
    const newWorker = cluster.fork();
    workers.set(newWorker.id, newWorker);
  });

  cluster.on('online', (worker) => {
    logger.info(`Worker ${worker.process.pid} is online`);
  });

  // Graceful shutdown
  process.on('SIGTERM', () => gracefulShutdown(workers));
  process.on('SIGINT', () => gracefulShutdown(workers));

  // Health check from master
  setInterval(() => {
    const memoryUsage = process.memoryUsage();
    logger.debug(`Master memory: ${Math.round(memoryUsage.heapUsed / 1024 / 1024)}MB`);
  }, 60000);
}

// ============================================
// Graceful Shutdown
// ============================================

function gracefulShutdown(workers: Map<number, cluster.Worker>): void {
  logger.info('Master received shutdown signal. Shutting down workers...');

  // Disconnect all workers
  for (const worker of workers.values()) {
    worker.disconnect();
  }

  // Force kill after timeout
  setTimeout(() => {
    logger.error('Forcing workers to stop...');
    for (const worker of workers.values()) {
      if (!worker.isDead()) {
        worker.kill('SIGTERM');
      }
    }
    process.exit(1);
  }, GRACEFUL_SHUTDOWN_TIMEOUT);

  // Wait for all workers to exit
  let exitedWorkers = 0;
  cluster.on('exit', () => {
    exitedWorkers++;
    if (exitedWorkers === workers.size) {
      logger.info('All workers exited. Master shutting down.');
      process.exit(0);
    }
  });
}

// ============================================
// Worker Process
// ============================================

async function startWorker(): Promise<void> {
  logger.info(`Worker ${process.pid} started`);

  // Import and start the app
  const { default: app } = await import('./main-v2');
  
  const server = createServer(app);
  
  server.listen(config.port, () => {
    logger.info(`Worker ${process.pid} listening on port ${config.port}`);
  });

  // Graceful shutdown for worker
  process.on('SIGTERM', () => {
    logger.info(`Worker ${process.pid} received SIGTERM. Closing server...`);
    
    server.close(() => {
      logger.info(`Worker ${process.pid} server closed`);
      process.exit(0);
    });

    // Force exit after timeout
    setTimeout(() => {
      logger.error(`Worker ${process.pid} forced exit`);
      process.exit(1);
    }, GRACEFUL_SHUTDOWN_TIMEOUT);
  });

  // Worker-specific metrics
  setInterval(() => {
    const memoryUsage = process.memoryUsage();
    if (memoryUsage.heapUsed > 500 * 1024 * 1024) { // 500MB
      logger.warn(`Worker ${process.pid} high memory usage: ${Math.round(memoryUsage.heapUsed / 1024 / 1024)}MB`);
    }
  }, 30000);
}

// ============================================
// Main Entry
// ============================================

if (cluster.isPrimary) {
  startMaster();
} else {
  startWorker();
}

// ============================================
// Process Error Handlers
// ============================================

process.on('uncaughtException', (error) => {
  logger.error('Uncaught Exception:', error);
  process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
  logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
});
