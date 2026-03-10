/**
 * Database migration runner
 */

import fs from 'fs';
import path from 'path';
import { getDatabase, initDatabase } from './connection';
import { logger } from '../utils/logger';

// ============================================
// Migration Table
// ============================================

const CREATE_MIGRATIONS_TABLE = `
  CREATE TABLE IF NOT EXISTS migrations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL UNIQUE,
    executed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`;

// ============================================
// Migration Runner
// ============================================

export async function runMigrations(): Promise<void> {
  const db = initDatabase();
  
  // Create migrations tracking table
  db.exec(CREATE_MIGRATIONS_TABLE);
  
  // Get list of executed migrations
  const executedMigrations = new Set(
    db.prepare('SELECT filename FROM migrations').all().map((row: any) => row.filename)
  );
  
  // Read migration files
  const migrationsDir = path.join(process.cwd(), 'migrations');
  
  if (!fs.existsSync(migrationsDir)) {
    logger.warn('Migrations directory not found');
    return;
  }
  
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();
  
  logger.info(`Found ${migrationFiles.length} migration files`);
  
  // Execute pending migrations
  for (const filename of migrationFiles) {
    if (executedMigrations.has(filename)) {
      logger.debug(`Migration already executed: ${filename}`);
      continue;
    }
    
    const filePath = path.join(migrationsDir, filename);
    const sql = fs.readFileSync(filePath, 'utf-8');
    
    logger.info(`Executing migration: ${filename}`);
    
    try {
      // Run migration in transaction
      const run = db.transaction(() => {
        db.exec(sql);
        db.prepare('INSERT INTO migrations (filename) VALUES (?)').run(filename);
      });
      
      run();
      logger.info(`Migration completed: ${filename}`);
    } catch (error) {
      logger.error(`Migration failed: ${filename}`, error);
      throw error;
    }
  }
  
  logger.info('All migrations completed successfully');
}

// ============================================
// Migration Status
// ============================================

export function getMigrationStatus(): { filename: string; executed_at: string }[] {
  const db = getDatabase();
  return db.prepare('SELECT filename, executed_at FROM migrations ORDER BY id').all() as any;
}

// ============================================
// CLI
// ============================================

if (require.main === module) {
  runMigrations()
    .then(() => {
      console.log('✅ Migrations completed');
      process.exit(0);
    })
    .catch((error) => {
      console.error('❌ Migration failed:', error);
      process.exit(1);
    });
}
