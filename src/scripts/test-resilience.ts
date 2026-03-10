#!/usr/bin/env ts-node
/**
 * Test Resilience Service
 * 
 * Tests:
 * 1. Rate limiting
 * 2. Circuit breaker
 * 3. Bounce rate protection
 * 4. Audit trail
 */

import { getResilienceService } from '../services/ResilienceService';
import { ZapmailResilientService } from '../services/ZapmailResilientService';

async function testRateLimiting() {
  console.log('\n🧪 Testing Rate Limiting...\n');
  
  const resilience = getResilienceService();
  const mailbox = 'test@yourdomain.com';
  
  // Test 1: Within limit
  const check1 = await resilience.checkZapmailLimits(mailbox);
  console.log(`✅ Rate check 1: ${check1.allowed ? 'ALLOWED' : 'DENIED'}`);
  
  // Test 2: Simulate 25 requests (over limit)
  for (let i = 0; i < 25; i++) {
    await resilience.checkZapmailLimits(mailbox);
  }
  
  const check2 = await resilience.checkZapmailLimits(mailbox);
  console.log(`🚫 Rate check 2: ${check2.allowed ? 'ALLOWED' : 'DENIED'} (should be DENIED)`);
  console.log(`   Reason: ${check2.reason}`);
}

async function testCircuitBreaker() {
  console.log('\n🧪 Testing Circuit Breaker...\n');
  
  const resilience = getResilienceService();
  let circuitOpenCount = 0;
  
  // Simulate 10 failures
  for (let i = 0; i < 10; i++) {
    const result = await resilience.executeWithCircuitBreaker(
      'test-circuit',
      async () => {
        throw new Error('Simulated failure');
      },
      () => { circuitOpenCount++; }
    );
    
    if (result === null) {
      console.log(`🚫 Circuit OPEN (attempt ${i + 1})`);
    }
  }
  
  console.log(`✅ Circuit opened ${circuitOpenCount} time(s)`);
}

async function testBounceProtection() {
  console.log('\n🧪 Testing Bounce Protection...\n');
  
  const resilience = getResilienceService();
  const campaignId = 'test-campaign-123';
  
  // Simulate 100 sends with 10 bounces (10% - should trigger pause)
  for (let i = 0; i < 100; i++) {
    await resilience.recordSend(campaignId, `email-${i}`);
    if (i % 10 === 0) {
      await resilience.recordBounce(campaignId, `email-${i}`);
    }
  }
  
  const check = await resilience.checkBounceRate(campaignId);
  console.log(`📊 Bounce rate: ${(check.bounceRate * 100).toFixed(2)}%`);
  console.log(`🚨 Action: ${check.action || 'NONE'}`);
  console.log(`✅ Healthy: ${check.healthy ? 'YES' : 'NO'}`);
}

async function testAuditTrail() {
  console.log('\n🧪 Testing Audit Trail...\n');
  
  const resilience = getResilienceService();
  
  // Add test logs
  for (let i = 0; i < 5; i++) {
    await resilience.audit({
      id: `test-${Date.now()}-${i}`,
      timestamp: new Date(),
      action: i % 2 === 0 ? 'SEND' : 'BOUNCE',
      campaignId: 'test-campaign',
      emailId: `email-${i}`,
      recipient: `user${i}@example.com`,
      metadata: { test: true },
    });
  }
  
  const logs = await resilience.getAuditTrail({ 
    campaignId: 'test-campaign',
    limit: 5 
  });
  
  console.log(`✅ Retrieved ${logs.length} audit logs`);
  logs.forEach(log => {
    console.log(`   ${log.action}: ${log.recipient} at ${log.timestamp}`);
  });
}

async function runAllTests() {
  console.log('═══════════════════════════════════════════════════');
  console.log('  🛡️ Resilience Service Test Suite');
  console.log('═══════════════════════════════════════════════════');
  
  try {
    await testRateLimiting();
    await testCircuitBreaker();
    await testBounceProtection();
    await testAuditTrail();
    
    console.log('\n═══════════════════════════════════════════════════');
    console.log('  ✅ All tests completed!');
    console.log('═══════════════════════════════════════════════════\n');
    
  } catch (error) {
    console.error('❌ Test failed:', error);
    process.exit(1);
  } finally {
    const resilience = getResilienceService();
    await resilience.close();
  }
}

// Run tests
runAllTests();
