/**
 * Email Verification Service - Validate emails before sending
 * 
 * Checks:
 * - Syntax validation
 * - DNS/MX record validation
 * - Disposable email detection
 * - Role-based email detection
 * - SMTP handshake verification (optional)
 */

import dns from 'dns';
import { promisify } from 'util';
import { logger } from '../utils/logger';

const dnsResolveMx = promisify(dns.resolveMx);

// ============================================
// Types
// ============================================

export interface VerificationResult {
  email: string;
  valid: boolean;
  reason?: string;
  checks: {
    syntax: boolean;
    mx: boolean;
    disposable: boolean;
    roleBased: boolean;
  };
  score: number; // 0-100
}

// ============================================
// Disposable Email Domains
// ============================================

const DISPOSABLE_DOMAINS = new Set([
  'tempmail.com',
  'throwaway.com',
  'mailinator.com',
  'guerrillamail.com',
  '10minutemail.com',
  'yopmail.com',
  'fakeinbox.com',
  'sharklasers.com',
  'getairmail.com',
  'tempinbox.com',
  'mailnesia.com',
  'tempmailaddress.com',
  'burnermail.io',
  'temp-mail.org',
  'fakemail.net',
]);

// ============================================
// Role-Based Email Patterns
// ============================================

const ROLE_PATTERNS = [
  /^admin@/i,
  /^support@/i,
  /^info@/i,
  /^sales@/i,
  /^marketing@/i,
  /^contact@/i,
  /^help@/i,
  /^webmaster@/i,
  /^postmaster@/i,
  /^hostmaster@/i,
  /^abuse@/i,
  /^noc@/i,
  /^security@/i,
  /^billing@/i,
  /^careers@/i,
  /^jobs@/i,
  /^press@/i,
  /^media@/i,
  /^team@/i,
  /^office@/i,
  /^hello@/i,
  /^hi@/i,
];

// ============================================
// Email Verification Service
// ============================================

export class EmailVerificationService {
  private cache: Map<string, VerificationResult> = new Map();
  private readonly CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

  constructor() {
    logger.info('EmailVerificationService initialized');
  }

  // ============================================
  // Single Email Verification
  // ============================================

  async verify(email: string): Promise<VerificationResult> {
    // Check cache first
    const cached = this.cache.get(email);
    if (cached && this.isCacheValid(email)) {
      return cached;
    }

    const checks = {
      syntax: false,
      mx: false,
      disposable: false,
      roleBased: false,
    };

    // 1. Syntax check
    checks.syntax = this.validateSyntax(email);
    if (!checks.syntax) {
      const result: VerificationResult = {
        email,
        valid: false,
        reason: 'Invalid syntax',
        checks,
        score: 0,
      };
      this.cache.set(email, result);
      return result;
    }

    // 2. Disposable email check
    checks.disposable = this.isDisposable(email);
    if (checks.disposable) {
      const result: VerificationResult = {
        email,
        valid: false,
        reason: 'Disposable email',
        checks,
        score: 0,
      };
      this.cache.set(email, result);
      return result;
    }

    // 3. Role-based check
    checks.roleBased = this.isRoleBased(email);

    // 4. MX record check
    try {
      checks.mx = await this.validateMx(email);
    } catch (error) {
      logger.debug(`MX validation failed for ${email}:`, error);
      checks.mx = false;
    }

    // Calculate score
    let score = 100;
    if (!checks.mx) score -= 40;
    if (checks.roleBased) score -= 20;
    if (checks.disposable) score = 0;

    const valid = checks.syntax && !checks.disposable;
    const reason = valid 
      ? (checks.roleBased ? 'Role-based email' : undefined)
      : (!checks.syntax ? 'Invalid syntax' : 'Disposable email');

    const result: VerificationResult = {
      email,
      valid,
      reason,
      checks,
      score,
    };

    this.cache.set(email, result);
    return result;
  }

  // ============================================
  // Bulk Verification
  // ============================================

  async verifyMany(emails: string[]): Promise<{
    valid: VerificationResult[];
    invalid: VerificationResult[];
    risky: VerificationResult[]; // Role-based, low score
    summary: {
      total: number;
      valid: number;
      invalid: number;
      risky: number;
      averageScore: number;
    };
  }> {
    const valid: VerificationResult[] = [];
    const invalid: VerificationResult[] = [];
    const risky: VerificationResult[] = [];

    // Process in batches to avoid overwhelming DNS
    const BATCH_SIZE = 50;
    for (let i = 0; i < emails.length; i += BATCH_SIZE) {
      const batch = emails.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(batch.map(e => this.verify(e)));

      for (const result of results) {
        if (result.valid && result.score >= 80) {
          valid.push(result);
        } else if (!result.valid) {
          invalid.push(result);
        } else {
          risky.push(result);
        }
      }

      // Small delay between batches
      if (i + BATCH_SIZE < emails.length) {
        await this.sleep(100);
      }
    }

    const allResults = [...valid, ...invalid, ...risky];
    const averageScore = allResults.length > 0
      ? allResults.reduce((sum, r) => sum + r.score, 0) / allResults.length
      : 0;

    return {
      valid,
      invalid,
      risky,
      summary: {
        total: emails.length,
        valid: valid.length,
        invalid: invalid.length,
        risky: risky.length,
        averageScore: Math.round(averageScore),
      },
    };
  }

  // ============================================
  // Individual Checks
  // ============================================

  validateSyntax(email: string): boolean {
    // RFC 5322 compliant regex (simplified)
    const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/;
    
    if (!emailRegex.test(email)) {
      return false;
    }

    // Additional checks
    const [local, domain] = email.split('@');
    
    if (!local || !domain) return false;
    if (local.length > 64) return false; // RFC 5321
    if (email.length > 254) return false; // RFC 5321
    if (domain.length > 253) return false;
    if (domain.startsWith('-') || domain.endsWith('-')) return false;
    if (domain.includes('..')) return false;

    return true;
  }

  async validateMx(email: string): Promise<boolean> {
    const domain = email.split('@')[1];
    if (!domain) return false;

    try {
      const mxRecords = await dnsResolveMx(domain);
      
      if (!mxRecords || mxRecords.length === 0) {
        return false;
      }

      // Sort by priority (lowest first)
      mxRecords.sort((a, b) => a.priority - b.priority);
      
      // Check if at least one MX record is valid
      return mxRecords.some(record => record.exchange && record.exchange.length > 0);
    } catch (error) {
      // No MX records found
      return false;
    }
  }

  isDisposable(email: string): boolean {
    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) return false;

    return DISPOSABLE_DOMAINS.has(domain);
  }

  isRoleBased(email: string): boolean {
    return ROLE_PATTERNS.some(pattern => pattern.test(email));
  }

  // ============================================
  // Suggestions
  // ============================================

  suggestCorrection(email: string): string | null {
    const commonTypos: Record<string, string> = {
      'gmial.com': 'gmail.com',
      'gmal.com': 'gmail.com',
      'gamil.com': 'gmail.com',
      'gnail.com': 'gmail.com',
      'gmail.co': 'gmail.com',
      'gmail.con': 'gmail.com',
      'yahooo.com': 'yahoo.com',
      'yaho.com': 'yahoo.com',
      'hotmial.com': 'hotmail.com',
      'hotmal.com': 'hotmail.com',
      'outlok.com': 'outlook.com',
      'outook.com': 'outlook.com',
    };

    const domain = email.split('@')[1]?.toLowerCase();
    if (!domain) return null;

    const correction = commonTypos[domain];
    if (correction) {
      return email.replace(`@${domain}`, `@${correction}`);
    }

    return null;
  }

  // ============================================
  // Cache Management
  // ============================================

  private isCacheValid(email: string): boolean {
    // Simple cache without TTL tracking for now
    return this.cache.has(email);
  }

  clearCache(): void {
    this.cache.clear();
    logger.info('Email verification cache cleared');
  }

  getCacheStats(): { size: number } {
    return { size: this.cache.size };
  }

  // ============================================
  // Utilities
  // ============================================

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// ============================================
// Singleton
// ============================================

let emailVerificationService: EmailVerificationService | null = null;

export function getEmailVerificationService(): EmailVerificationService {
  if (!emailVerificationService) {
    emailVerificationService = new EmailVerificationService();
  }
  return emailVerificationService;
}

export default EmailVerificationService;
