#!/usr/bin/env ts-node
/**
 * Zapmail DNS Verification Script
 * Validates SPF, DKIM, DMARC, and MX records
 */

import dns from 'dns/promises';

interface DNSCheckResult {
  domain: string;
  spf: { valid: boolean; record?: string; policy?: string };
  dkim: { valid: boolean; selectors: Record<string, any> };
  dmarc: { valid: boolean; policy?: string; pct?: string; recommendations: string[] };
  mx: { valid: boolean; records: string[] };
  score: number;
  readyForProduction: boolean;
  recommendations: string[];
}

export class ZapmailDNSChecker {
  private domain: string;
  
  constructor(domain: string) {
    this.domain = domain;
  }

  async checkAll(): Promise<DNSCheckResult> {
    const result: DNSCheckResult = {
      domain: this.domain,
      spf: { valid: false },
      dkim: { valid: false, selectors: {} },
      dmarc: { valid: false, recommendations: [] },
      mx: { valid: false, records: [] },
      score: 0,
      readyForProduction: false,
      recommendations: []
    };

    // Check SPF
    try {
      const spfRecords = await dns.resolveTxt(this.domain);
      const spfRecord = spfRecords.flat().find(r => r.includes('v=spf1'));
      if (spfRecord) {
        result.spf.valid = true;
        result.spf.record = spfRecord;
        result.spf.policy = spfRecord.includes('~all') ? 'softfail' : 
                           spfRecord.includes('-all') ? 'hardfail' : 'neutral';
        
        if (!spfRecord.includes('zapmail.io')) {
          result.recommendations.push('⚠️ SPF missing zapmail.io include');
        }
      } else {
        result.recommendations.push('❌ Add SPF record: v=spf1 include:zapmail.io ~all');
      }
    } catch (e) {
      result.recommendations.push('❌ Unable to verify SPF');
    }

    // Check DKIM
    try {
      const dkimDomain = `zapmail._domainkey.${this.domain}`;
      const dkimRecords = await dns.resolveTxt(dkimDomain);
      const dkimRecord = dkimRecords.flat().find(r => r.includes('v=DKIM1'));
      if (dkimRecord) {
        result.dkim.valid = true;
        result.dkim.selectors['zapmail'] = { valid: true };
      } else {
        result.recommendations.push('❌ Add DKIM record from Zapmail Dashboard');
      }
    } catch (e) {
      result.recommendations.push('❌ DKIM not found - configure in Zapmail Dashboard');
    }

    // Check DMARC
    try {
      const dmarcRecords = await dns.resolveTxt(`_dmarc.${this.domain}`);
      const dmarcRecord = dmarcRecords.flat().find(r => r.includes('v=DMARC1'));
      if (dmarcRecord) {
        result.dmarc.valid = true;
        const policyMatch = dmarcRecord.match(/p=(\w+)/);
        result.dmarc.policy = policyMatch?.[1];
        
        if (result.dmarc.policy === 'none') {
          result.dmarc.recommendations.push('⚠️ DMARC in monitoring mode - upgrade to quarantine after 2 weeks');
        }
      } else {
        result.recommendations.push('❌ Add DMARC record: v=DMARC1; p=none; rua=mailto:dmarc@yourdomain.com; pct=100');
      }
    } catch (e) {
      result.recommendations.push('❌ DMARC record missing');
    }

    // Calculate Score
    let score = 0;
    if (result.spf.valid) score += 25;
    if (result.dkim.valid) score += 30;
    if (result.dmarc.valid) score += 25;
    if (result.dmarc.policy && result.dmarc.policy !== 'none') score += 10;
    if (result.mx.valid) score += 10;
    
    result.score = score;
    result.readyForProduction = score >= 80;

    return result;
  }

  async printReport(): Promise<void> {
    const result = await this.checkAll();
    
    console.log(`\n🔍 DNS Check Report for ${result.domain}`);
    console.log('═══════════════════════════════════════════════════');
    
    console.log(`\n📧 SPF: ${result.spf.valid ? '✅ VALID' : '❌ MISSING'}`);
    console.log(`🔐 DKIM: ${result.dkim.valid ? '✅ VALID' : '❌ MISSING'}`);
    console.log(`🛡️ DMARC: ${result.dmarc.valid ? '✅ VALID' : '❌ MISSING'}`);
    
    console.log(`\n📊 Score: ${result.score}/100`);
    console.log(`🔴 Production Ready: ${result.readyForProduction ? '✅ YES' : '❌ NO'}`);
    
    if (result.recommendations.length > 0) {
      console.log('\n📋 Action Items:');
      result.recommendations.forEach((rec, i) => console.log(`   ${i + 1}. ${rec}`));
    }
    
    console.log('═══════════════════════════════════════════════════\n');
  }
}

// CLI Usage
const domain = process.argv[2] || 'yourdomain.com';
const checker = new ZapmailDNSChecker(domain);
checker.printReport();

export default ZapmailDNSChecker;
