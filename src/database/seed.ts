/**
 * Database Seeding Script
 * Creates sample data for testing
 */

import { initDatabase, closeDatabase } from './connection';
import { campaignRepository } from './repositories/CampaignRepository';
import { emailRepository } from './repositories/EmailRepository';
import { logger } from '../utils/logger';

async function seed() {
  logger.info('Seeding database...');
  
  initDatabase();

  // Create sample campaign
  const campaign = campaignRepository.create({
    name: 'Welcome Newsletter Test',
    description: 'Test campaign for new users',
    subject: 'Welcome to our service!',
    htmlContent: `
      <html>
        <body>
          <h1>Welcome!</h1>
          <p>Thank you for joining our service.</p>
          <p><a href="https://example.com">Visit our website</a></p>
          <img src="http://localhost:3000/track/open/{{emailId}}" width="1" height="1" />
        </body>
      </html>
    `,
    textContent: 'Welcome! Thank you for joining our service. Visit: https://example.com',
    fromEmail: 'test@example.com',
    fromName: 'Test Service',
    recipients: [
      'test1@example.com',
      'test2@example.com',
      'test3@example.com',
    ],
  });

  logger.info(`Created campaign: ${campaign.id}`);

  // Create a larger campaign for load testing
  const largeRecipients = Array.from({ length: 100 }, (_, i) => `user${i + 1}@example.com`);
  
  const largeCampaign = campaignRepository.create({
    name: 'Product Update - Large Campaign',
    description: 'Large campaign for load testing',
    subject: '🚀 New Features Released!',
    htmlContent: `
      <html>
        <body>
          <h1>New Features!</h1>
          <p>Check out our latest updates.</p>
        </body>
      </html>
    `,
    fromEmail: 'updates@example.com',
    fromName: 'Product Team',
    recipients: largeRecipients,
  });

  logger.info(`Created large campaign: ${largeCampaign.id} with ${largeRecipients.length} recipients`);

  // Create some emails with different statuses for testing stats
  const statuses = ['sent', 'delivered', 'opened', 'clicked', 'bounced', 'failed'] as const;
  
  for (let i = 0; i < 10; i++) {
    const email = emailRepository.createSingle({
      campaignId: campaign.id,
      recipient: `status-test${i}@example.com`,
      subject: 'Status Test',
    });

    // Randomly assign status
    const randomStatus = statuses[Math.floor(Math.random() * statuses.length)];
    emailRepository.updateStatus(email.id, randomStatus, {
      smtpId: 'smtp-1',
      messageId: `<msg-${i}@example.com>`,
    });

    // Add tracking events for opened/clicked
    if (randomStatus === 'opened' || randomStatus === 'clicked') {
      emailRepository.recordEvent(email.id, 'open', {
        ipAddress: '192.168.1.1',
        userAgent: 'Mozilla/5.0',
      });
    }
    
    if (randomStatus === 'clicked') {
      emailRepository.recordEvent(email.id, 'click', {
        ipAddress: '192.168.1.1',
        userAgent: 'Mozilla/5.0',
        url: 'https://example.com',
      });
    }
  }

  logger.info('Created test emails with various statuses');

  closeDatabase();
  logger.info('Seeding completed!');
}

// Run if called directly
if (require.main === module) {
  seed()
    .then(() => process.exit(0))
    .catch((error) => {
      logger.error('Seeding failed:', error);
      process.exit(1);
    });
}

export default seed;
