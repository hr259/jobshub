/**
 * Database connection and initialization using better-sqlite3
 */

import Database from 'better-sqlite3';
import { config } from '../config';
import { logger } from '../utils/logger';
import path from 'path';
import fs from 'fs';

// ============================================
// Database Connection
// ============================================

let db: Database.Database | null = null;

/**
 * Initialize database connection
 */
export function initDatabase(): Database.Database {
  if (db) return db;

  // Ensure data directory exists
  const dbPath = path.resolve(config.databaseUrl);
  const dataDir = path.dirname(dbPath);
  
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  // Open database with optimization settings
  db = new Database(dbPath);
  
  // Performance optimizations
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -32000'); // 32MB cache
  db.pragma('temp_store = MEMORY');
  db.pragma('mmap_size = 30000000000');

  logger.info(`Database initialized at: ${dbPath}`);
  
  return db;
}

/**
 * Get database instance
 */
export function getDatabase(): Database.Database {
  if (!db) {
    return initDatabase();
  }
  return db;
}

/**
 * Close database connection
 */
export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    logger.info('Database connection closed');
  }
}

/**
 * Execute a transaction
 */
export function withTransaction<T>(fn: () => T): T {
  const database = getDatabase();
  
  const begin = database.prepare('BEGIN');
  const commit = database.prepare('COMMIT');
  const rollback = database.prepare('ROLLBACK');

  try {
    begin.run();
    const result = fn();
    commit.run();
    return result;
  } catch (error) {
    rollback.run();
    throw error;
  }
}

export default { initDatabase, getDatabase, closeDatabase, withTransaction };
