/**
 * DNS Check Service
 * 
 * Features:
 * - SPF record validation
 * - DKIM record validation
 * - DMARC record validation
 * - MX record validation
 * - Email deliverability score
 */

import dns from 'dns';
import { promisify } from 'util';
import { logger } from '../utils/logger';

const dnsResolveTxt = promisify(dns.resolveTxt);
const dnsResolveMx = promisify(dns.resolveMx);

// ============================================
// Types
// ============================================

export interface DNSCheckResult {
  domain: string;
  mx: {
    valid: boolean;
    records: string[];
    error?: string;
  };
  spf: {
    valid: boolean;
    record?: string;
    policy?: 'neutral' | 'softfail' | 'fail' | 'pass';
    error?: string;
  };
  dkim: {
    valid: boolean;
    selectors: Record<string, { valid: boolean; record?: string; error?: string }>;
  };
  dmarc: {
    valid: boolean;
    record?: string;
    policy?: 'none' | 'quarantine' | 'reject';
    error?: string;
  };
  score: number; // 0-100 deliverability score
  recommendations: string[];
}

// Common DKIM selectors to check
const COMMON_DKIM_SELECTORS = ['default', 'google', 'mail', 'email', 'smtp', 'dkim'];

// ============================================
// DNS Check Service
// ============================================

export class DNSCheckService {
  /**
   * Full DNS check for domain
   */
  async checkDomain(domain: string): Promise<DNSCheckResult> {
    logger.info(`Checking DNS records for ${domain}`);

    const result: DNSCheckResult = {
      domain,
      mx: { valid: false, records: [] },
      spf: { valid: false },
      dkim: { valid: false, selectors: {} },
      dmarc: { valid: false },
      score: 0,
      recommendations: [],
    };

    // Check all records in parallel
    const [mxResult, spfResult, dkimResult, dmarcResult] = await Promise.all([
      this.checkMX(domain),
      this.checkSPF(domain),
      this.checkDKIM(domain),
      this.checkDMARC(domain),
    ]);

    result.mx = mxResult;
    result.spf = spfResult;
    result.dkim = dkimResult;
    result.dmarc = dmarcResult;

    // Calculate score
    result.score = this.calculateScore(result);

    // Generate recommendations
    result.recommendations = this.generateRecommendations(result);

    logger.info(`DNS check completed for ${domain}: Score ${result.score}`);
    return result;
  }

  // ============================================
  // Individual Checks
  // ============================================

  private async checkMX(domain: string): Promise<DNSCheckResult['mx']> {
    try {
      const records = await dnsResolveMx(domain);
      
      if (!records || records.length === 0) {
        return {
          valid: false,
          records: [],
          error: 'No MX records found',
        };
      }

      const sorted = records.sort((a, b) => a.priority - b.priority);
      
      return {
        valid: true,
        records: sorted.map(r => r.exchange),
      };
    } catch (error) {
      return {
        valid: false,
        records: [],
        error: `MX lookup failed: ${(error as Error).message}`,
      };
    }
  }

  private async checkSPF(domain: string): Promise<DNSCheckResult['spf']> {
    try {
      const records = await dnsResolveTxt(domain);
      
      // Find SPF record
      const spfRecord = records
        .flat()
        .find(record => record.startsWith('v=spf1'));

      if (!spfRecord) {
        return {
          valid: false,
          error: 'No SPF record found',
        };
      }

      // Determine policy
      let policy: DNSCheckResult['spf']['policy'] = 'neutral';
      if (spfRecord.includes('-all')) {
        policy = 'fail';
      } else if (spfRecord.includes('~all')) {
        policy = 'softfail';
      } else if (spfRecord.includes('+all')) {
        policy = 'pass';
      }

      return {
        valid: true,
        record: spfRecord,
        policy,
      };
    } catch (error) {
      return {
        valid: false,
        error: `SPF lookup failed: ${(error as Error).message}`,
      };
    }
  }

  private async checkDKIM(domain: string): Promise<DNSCheckResult['dkim']> {
    const selectors: DNSCheckResult['dkim']['selectors'] = {};
    let hasValid = false;

    // Check common selectors
    for (const selector of COMMON_DKIM_SELECTORS) {
      try {
        const records = await dnsResolveTxt(`${selector}._domainkey.${domain}`);
        const record = records.flat().join('');

        if (record.includes('v=DKIM1')) {
          selectors[selector] = {
            valid: true,
            record,
          };
          hasValid = true;
        }
      } catch {
        selectors[selector] = {
          valid: false,
          error: 'No DKIM record found',
        };
      }
    }

    return {
      valid: hasValid,
      selectors,
    };
  }

  private async checkDMARC(domain: string): Promise<DNSCheckResult['dmarc']> {
    try {
      const records = await dnsResolveTxt(`_dmarc.${domain}`);
      
      const dmarcRecord = records
        .flat()
        .find(record => record.startsWith('v=DMARC1'));

      if (!dmarcRecord) {
        return {
          valid: false,
          error: 'No DMARC record found',
        };
      }

      // Extract policy
      let policy: DNSCheckResult['dmarc']['policy'] = 'none';
      const policyMatch = dmarcRecord.match(/p=(\w+)/);
      if (policyMatch) {
        const p = policyMatch[1] as DNSCheckResult['dmarc']['policy'];
        if (['none', 'quarantine', 'reject'].includes(p)) {
          policy = p;
        }
      }

      return {
        valid: true,
        record: dmarcRecord,
        policy,
      };
    } catch (error) {
      return {
        valid: false,
        error: `DMARC lookup failed: ${(error as Error).message}`,
      };
    }
  }

  // ============================================
  // Scoring & Recommendations
  // ============================================

  private calculateScore(result: DNSCheckResult): number {
    let score = 0;

    // MX (25 points)
    if (result.mx.valid) score += 25;

    // SPF (25 points)
    if (result.spf.valid) {
      score += 15;
      if (result.spf.policy === 'fail') score += 10;
      else if (result.spf.policy === 'softfail') score += 5;
    }

    // DKIM (25 points)
    if (result.dkim.valid) score += 25;

    // DMARC (25 points)
    if (result.dmarc.valid) {
      score += 10;
      if (result.dmarc.policy === 'reject') score += 15;
      else if (result.dmarc.policy === 'quarantine') score += 10;
      else if (result.dmarc.policy === 'none') score += 5;
    }

    return score;
  }

  private generateRecommendations(result: DNSCheckResult): string[] {
    const recommendations: string[] = [];

    if (!result.mx.valid) {
      recommendations.push('Add MX records to receive emails');
    }

    if (!result.spf.valid) {
      recommendations.push('Add SPF record to prevent spoofing (e.g., "v=spf1 include:_spf.google.com ~all")');
    } else if (result.spf.policy === 'neutral' || result.spf.policy === 'pass') {
      recommendations.push('Strengthen SPF policy to ~all (softfail) or -all (hardfail)');
    }

    if (!result.dkim.valid) {
      recommendations.push('Add DKIM record for email authentication');
    }

    if (!result.dmarc.valid) {
      recommendations.push('Add DMARC record: "v=DMARC1; p=quarantine; rua=mailto:dmarc@yourdomain.com"');
    } else if (result.dmarc.policy === 'none') {
      recommendations.push('Strengthen DMARC policy to p=quarantine or p=reject');
    }

    return recommendations;
  }

  // ============================================
  // Quick Checks
  // ============================================

  async isValidForSending(domain: string): Promise<boolean> {
    const result = await this.checkDomain(domain);
    return result.score >= 75; // At least 75/100 for good deliverability
  }

  async checkSMTPDomain(smtpHost: string): Promise<{ valid: boolean; score: number; issues: string[] }> {
    // Extract domain from SMTP host
    const domain = smtpHost.replace(/^smtp\./, '');
    const result = await this.checkDomain(domain);

    return {
      valid: result.score >= 60,
      score: result.score,
      issues: result.recommendations,
    };
  }
}

// Singleton
let dnsCheckService: DNSCheckService | null = null;

export function getDNSCheckService(): DNSCheckService {
  if (!dnsCheckService) {
    dnsCheckService = new DNSCheckService();
  }
  return dnsCheckService;
}

export default DNSCheckService;
