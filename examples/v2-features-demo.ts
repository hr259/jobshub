/**
 * V2 Features Demo
 * 
 * This file demonstrates the new features in v2:
 * - Template engine with personalization
 * - Email verification
 * - Blacklist management
 * - Reputation-based SMTP routing
 * - A/B testing
 */

import { getTemplateService } from '../src/services/TemplateService';
import { getEmailVerificationService } from '../src/services/EmailVerificationService';
import { getBlacklistService } from '../src/services/BlacklistService';
import { getSMTPManagerV2 } from '../src/services/SMTPManagerV2';

// ============================================
// 1. Template Engine Demo
// ============================================

async function demoTemplates() {
  console.log('\n=== Template Engine Demo ===\n');

  const templateService = getTemplateService();

  // Register a custom template
  templateService.registerTemplate({
    id: 'welcome-premium',
    name: 'Welcome Premium',
    subject: 'Welcome {{firstName}}! Your Premium benefits inside 🌟',
    htmlContent: `
      <html>
        <body style="font-family: Arial, sans-serif;">
          <h1>Hi {{firstName}} {{lastName}}!</h1>
          <p>Welcome to {{company}}!</p>
          {{#if isPremium}}
            <div style="background: gold; padding: 20px; border-radius: 10px;">
              <h2>🌟 Premium Member Benefits</h2>
              <ul>
                <li>Unlimited access</li>
                <li>Priority support</li>
                <li>Exclusive content</li>
              </ul>
            </div>
          {{/if}}
          <p>Your login email: {{email}}</p>
          <p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>
          {{trackingPixel}}
        </body>
      </html>
    `,
  });

  // Render with personalization
  const rendered = templateService.render('welcome-premium', {
    firstName: 'Ahmed',
    lastName: 'Ali',
    email: 'ahmed@example.com',
    company: 'TechCorp',
    isPremium: true,
    unsubscribeUrl: 'https://example.com/unsubscribe/123',
  }, {
    emailId: 'email-123',
    enableTracking: true,
  });

  console.log('Subject:', rendered.subject);
  console.log('HTML length:', rendered.html.length, 'chars');
  console.log('Text preview:', rendered.text.substring(0, 200));
}

// ============================================
// 2. Email Verification Demo
// ============================================

async function demoEmailVerification() {
  console.log('\n=== Email Verification Demo ===\n');

  const verifier = getEmailVerificationService();

  // Single verification
  const testEmails = [
    'valid@gmail.com',
    'invalid-email',
    'user@mailinator.com', // disposable
    'admin@company.com', // role-based
  ];

  for (const email of testEmails) {
    const result = await verifier.verify(email);
    console.log(`${email}: ${result.valid ? '✅' : '❌'} (${result.reason || 'Valid'}) Score: ${result.score}`);
  }

  // Bulk verification
  console.log('\n--- Bulk Verification ---');
  const bulkEmails = Array.from({ length: 100 }, (_, i) => `user${i}@example.com`);
  const bulkResult = await verifier.verifyMany(bulkEmails);
  
  console.log(`Total: ${bulkResult.summary.total}`);
  console.log(`Valid: ${bulkResult.summary.valid}`);
  console.log(`Invalid: ${bulkResult.summary.invalid}`);
  console.log(`Risky: ${bulkResult.summary.risky}`);
  console.log(`Average Score: ${bulkResult.summary.averageScore}`);
}

// ============================================
// 3. Blacklist Management Demo
// ============================================

async function demoBlacklist() {
  console.log('\n=== Blacklist Management Demo ===\n');

  const blacklist = getBlacklistService();

  // Add emails to blacklist for different reasons
  blacklist.processBounce('bounced@example.com', 'hard', {
    campaignId: 'campaign-123',
    smtpResponse: '550 Recipient not found',
  });

  blacklist.processComplaint('complainer@example.com', {
    campaignId: 'campaign-123',
    complaintType: 'spam',
  });

  blacklist.processUnsubscribe('unsubscriber@example.com', {
    source: 'email_link',
  });

  // Check if emails are blacklisted
  const emailsToCheck = [
    'bounced@example.com',
    'complainer@example.com',
    'good@example.com',
  ];

  for (const email of emailsToCheck) {
    const check = blacklist.isBlacklisted(email);
    console.log(`${email}: ${check.blacklisted ? '🚫 Blacklisted' : '✅ OK'} ${check.reason || ''}`);
  }

  // Get statistics
  const stats = blacklist.getStats();
  console.log('\nBlacklist Stats:');
  console.log(`Total: ${stats.total}`);
  console.log(`By Reason:`, stats.byReason);
}

// ============================================
// 4. A/B Testing Demo
// ============================================

async function demoABTesting() {
  console.log('\n=== A/B Testing Demo ===\n');

  const templateService = getTemplateService();

  // Setup A/B test
  templateService.setupABTest('campaign-456', [
    {
      name: 'Variant A - Direct',
      subject: '🎉 Special Offer Inside!',
      htmlContent: '<h1>Get 50% off today!</h1><p>Limited time offer...</p>',
      weight: 50,
    },
    {
      name: 'Variant B - Curiosity',
      subject: 'You won\'t believe this deal...',
      htmlContent: '<h1>We have a surprise for you!</h1><p>Open to reveal...</p>',
      weight: 50,
    },
  ]);

  // Simulate recipients
  const recipients = ['user1@email.com', 'user2@email.com', 'user3@email.com', 'user4@email.com'];

  for (const recipient of recipients) {
    const variant = templateService.renderWithABTest(
      'campaign-456',
      recipient,
      { firstName: 'User' },
      { emailId: `email-${recipient}`, enableTracking: true }
    );
    console.log(`${recipient} → ${variant.variantName}`);
  }
}

// ============================================
// 5. Reputation-Based SMTP Selection
// ============================================

async function demoSMTPReputation() {
  console.log('\n=== SMTP Reputation Demo ===\n');

  const smtpManager = getSMTPManagerV2();

  // Get analytics
  const analytics = smtpManager.getAnalytics();
  console.log('SMTP Analytics:');
  console.log(`Overall Health: ${analytics.overallHealth.toFixed(1)}%`);
  console.log(`Active Servers: ${analytics.activeServers}`);
  console.log(`Cooling Servers: ${analytics.coolingServers}`);
  console.log(`Degraded Servers: ${analytics.degradedServers}`);
  console.log(`Avg Reputation Score: ${analytics.avgReputationScore}`);

  // Show individual reputations
  console.log('\nServer Reputations:');
  const reputations = smtpManager.getAllReputations();
  for (const rep of reputations) {
    console.log(`  ${rep.smtpId}: Score ${Math.round(rep.reputationScore)} | Status: ${rep.status} | Sent: ${rep.totalSent}`);
  }
}

// ============================================
// Run All Demos
// ============================================

async function runAllDemos() {
  console.log('╔══════════════════════════════════════════╗');
  console.log('║    Bulk Email Sender V2 - Features Demo  ║');
  console.log('╚══════════════════════════════════════════╝');

  try {
    await demoTemplates();
    await demoEmailVerification();
    await demoBlacklist();
    await demoABTesting();
    await demoSMTPReputation();

    console.log('\n✅ All demos completed!');
  } catch (error) {
    console.error('\n❌ Demo failed:', error);
  }
}

// Run if called directly
if (require.main === module) {
  runAllDemos();
}

export { runAllDemos };
