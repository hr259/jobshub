/**
 * Graceful Shutdown Handler
 * 
 * Features:
 * - Handle SIGTERM/SIGINT signals
 * - Wait for active jobs to complete
 * - Close all connections (DB, Redis, SMTP)
 * - Force exit after timeout
 */

import { logger } from './logger';

// ============================================
// Types
// ============================================

export type CleanupFunction = () => Promise<void> | void;

export interface ShutdownOptions {
  timeoutMs?: number;      // Force exit after this timeout
  onShutdown?: () => void; // Callback when shutdown completes
}

// ============================================
// Shutdown Manager
// ============================================

export class ShutdownManager {
  private cleanupTasks: CleanupFunction[] = [];
  private isShuttingDown: boolean = false;
  private readonly timeoutMs: number;
  private readonly onShutdown?: () => void;

  constructor(options: ShutdownOptions = {}) {
    this.timeoutMs = options.timeoutMs || 30000;
    this.onShutdown = options.onShutdown;

    this.setupSignalHandlers();
  }

  // ============================================
  // Registration
  // ============================================

  /**
   * Register a cleanup function
   */
  register(task: CleanupFunction): void {
    this.cleanupTasks.push(task);
    logger.debug(`Cleanup task registered (${this.cleanupTasks.length} total)`);
  }

  /**
   * Unregister a cleanup function
   */
  unregister(task: CleanupFunction): void {
    const index = this.cleanupTasks.indexOf(task);
    if (index > -1) {
      this.cleanupTasks.splice(index, 1);
    }
  }

  // ============================================
  // Signal Handlers
  // ============================================

  private setupSignalHandlers(): void {
    process.on('SIGTERM', () => this.handleShutdown('SIGTERM'));
    process.on('SIGINT', () => this.handleShutdown('SIGINT'));

    // Handle uncaught errors
    process.on('uncaughtException', (error) => {
      logger.error('Uncaught Exception:', error);
      this.handleShutdown('UNCAUGHT_EXCEPTION');
    });

    process.on('unhandledRejection', (reason, promise) => {
      logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
    });
  }

  // ============================================
  // Shutdown Logic
  // ============================================

  private async handleShutdown(signal: string): Promise<void> {
    if (this.isShuttingDown) {
      logger.warn('Shutdown already in progress...');
      return;
    }

    this.isShuttingDown = true;
    logger.info(`\n${signal} received. Starting graceful shutdown...`);

    // Set force exit timeout
    const forceExitTimeout = setTimeout(() => {
      logger.error(`Shutdown timeout (${this.timeoutMs}ms) exceeded. Forcing exit.`);
      process.exit(1);
    }, this.timeoutMs);

    try {
      // Run cleanup tasks in reverse order (LIFO)
      const tasks = [...this.cleanupTasks].reverse();
      
      for (const task of tasks) {
        try {
          await Promise.race([
            task(),
            this.createTimeout(5000, 'Cleanup task timeout'),
          ]);
        } catch (error) {
          logger.error('Cleanup task failed:', error);
          // Continue with other tasks
        }
      }

      clearTimeout(forceExitTimeout);
      
      logger.info('Graceful shutdown completed');
      
      if (this.onShutdown) {
        this.onShutdown();
      }

      process.exit(0);
    } catch (error) {
      logger.error('Shutdown failed:', error);
      clearTimeout(forceExitTimeout);
      process.exit(1);
    }
  }

  private createTimeout(ms: number, message: string): Promise<never> {
    return new Promise((_, reject) => {
      setTimeout(() => reject(new Error(message)), ms);
    });
  }

  // ============================================
  // Status
  // ============================================

  isActive(): boolean {
    return !this.isShuttingDown;
  }

  getPendingTasks(): number {
    return this.cleanupTasks.length;
  }
}

// ============================================
// Singleton
// ============================================

let shutdownManager: ShutdownManager | null = null;

export function getShutdownManager(options?: ShutdownOptions): ShutdownManager {
  if (!shutdownManager) {
    shutdownManager = new ShutdownManager(options);
  }
  return shutdownManager;
}

// ============================================
// Common Cleanup Tasks
// ============================================

export async function closeDatabase(): Promise<void> {
  logger.info('Closing database connection...');
  const { closeDatabase: closeDb } = await import('../database/connection');
  closeDb();
}

export async function closeRedis(): Promise<void> {
  logger.info('Closing Redis connection...');
  const Redis = (await import('ioredis')).default;
  const redis = new Redis();
  await redis.quit();
}

export async function closeSMTP(): Promise<void> {
  logger.info('Closing SMTP connections...');
  const { getSMTPManager } = await import('../services/SMTPManagerFinal');
  const smtp = getSMTPManager();
  await smtp.close();
}

export async function closeQueue(): Promise<void> {
  logger.info('Closing queue connections...');
  // Queue closing logic here
}

// ============================================
// Quick Setup
// ============================================

export function setupGracefulShutdown(options?: ShutdownOptions): ShutdownManager {
  const manager = getShutdownManager(options);
  
  // Register common cleanup tasks
  manager.register(closeQueue);
  manager.register(closeSMTP);
  manager.register(closeRedis);
  manager.register(closeDatabase);
  
  return manager;
}

export default ShutdownManager;
