/**
 * Webhook Routes - Handle incoming webhooks from email providers
 * 
 * Supported providers:
 * - SendGrid
 * - Mailgun
 * - AWS SES
 * - Postmark
 * - Generic webhook format
 */

import { Router, Request, Response } from 'express';
import { config } from '../config';
import { getTrackingService } from '../services/TrackingService';
import { logger } from '../utils/logger';
import type { WebhookPayload } from '../types';

const router = Router();
const trackingService = getTrackingService();

// ============================================
// Middleware - Verify Webhook Secret
// ============================================

function verifyWebhookSecret(req: Request, res: Response, next: Function) {
  const secret = req.headers['x-webhook-secret'] || req.query.secret;
  
  if (secret !== config.webhook.secret) {
    logger.warn('Webhook authentication failed', {
      ip: req.ip,
      path: req.path,
    });
    return res.status(401).json({ error: 'Unauthorized' });
  }
  
  next();
}

// ============================================
// Generic Webhook Handler
// ============================================

router.post(config.webhook.path, verifyWebhookSecret, async (req: Request, res: Response) => {
  try {
    const events = Array.isArray(req.body) ? req.body : [req.body];
    
    logger.info(`Received ${events.length} webhook events`);

    for (const event of events) {
      await trackingService.processWebhookEvent(event as WebhookPayload);
    }

    res.json({ success: true, processed: events.length });
  } catch (error) {
    logger.error('Webhook processing error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================
// SendGrid Webhook
// ============================================

router.post('/webhooks/sendgrid', verifyWebhookSecret, async (req: Request, res: Response) => {
  try {
    const events = req.body as Array<{
      event: string;
      email: string;
      sg_message_id: string;
      timestamp: number;
      'smtp-id'?: string;
      response?: string;
      reason?: string;
      url?: string;
      useragent?: string;
      ip?: string;
    }>;

    for (const event of events) {
      const eventTypeMap: Record<string, WebhookPayload['event']> = {
        processed: 'sent',
        delivered: 'delivered',
        open: 'open',
        click: 'click',
        bounce: 'bounce',
        dropped: 'bounce',
        spamreport: 'complaint',
        unsubscribe: 'unsubscribe',
        group_unsubscribe: 'unsubscribe',
      };

      const eventType = eventTypeMap[event.event];
      if (!eventType) continue;

      await trackingService.processWebhookEvent({
        event: eventType,
        email: event.email,
        messageId: event.sg_message_id,
        timestamp: new Date(event.timestamp * 1000).toISOString(),
        provider: 'sendgrid',
        metadata: {
          ip: event.ip,
          userAgent: event.useragent,
          url: event.url,
          reason: event.reason,
          response: event.response,
        },
      });
    }

    res.json({ success: true, processed: events.length });
  } catch (error) {
    logger.error('SendGrid webhook error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================
// Mailgun Webhook
// ============================================

router.post('/webhooks/mailgun', verifyWebhookSecret, async (req: Request, res: Response) => {
  try {
    const event = req.body;
    const eventTypeMap: Record<string, WebhookPayload['event']> = {
      delivered: 'delivered',
      opened: 'open',
      clicked: 'click',
      bounced: 'bounce',
      dropped: 'bounce',
      complained: 'complaint',
      unsubscribed: 'unsubscribe',
    };

    const eventType = eventTypeMap[event.event];
    if (!eventType) {
      return res.json({ success: true, message: 'Event type ignored' });
    }

    await trackingService.processWebhookEvent({
      event: eventType,
      email: event.recipient,
      messageId: event['message-id'],
      timestamp: event.timestamp,
      provider: 'mailgun',
      metadata: {
        ip: event.ip,
        userAgent: event['user-agent'],
        url: event.url,
        code: event.code,
        description: event.description,
      },
    });

    res.json({ success: true });
  } catch (error) {
    logger.error('Mailgun webhook error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================
// AWS SES Webhook (via SNS)
// ============================================

router.post('/webhooks/ses', verifyWebhookSecret, async (req: Request, res: Response) => {
  try {
    const message = req.body;

    // Handle SNS subscription confirmation
    if (message.Type === 'SubscriptionConfirmation') {
      logger.info('SES SNS subscription confirmation received', {
        topicArn: message.TopicArn,
      });
      return res.json({ success: true, message: 'Subscription confirmed' });
    }

    // Handle notification
    if (message.Type === 'Notification') {
      const snsMessage = JSON.parse(message.Message);
      const eventType = snsMessage.eventType || snsMessage.notificationType;

      const eventTypeMap: Record<string, WebhookPayload['event']> = {
        Send: 'sent',
        Delivery: 'delivered',
        Open: 'open',
        Click: 'click',
        Bounce: 'bounce',
        Complaint: 'complaint',
      };

      const event = eventTypeMap[eventType];
      if (!event) {
        return res.json({ success: true, message: 'Event type ignored' });
      }

      const mail = snsMessage.mail;
      const eventData = snsMessage[eventType.toLowerCase()] || {};

      await trackingService.processWebhookEvent({
        event,
        email: mail.destination[0],
        messageId: mail.messageId,
        timestamp: mail.timestamp,
        provider: 'ses',
        metadata: {
          ip: eventData.ipAddress,
          userAgent: eventData.userAgent,
          url: eventData.link,
          bounceType: eventData.bounceType,
          bounceSubType: eventData.bounceSubType,
          complaintFeedbackType: eventData.complaintFeedbackType,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error('SES webhook error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================
// Tracking Pixel (Open Tracking)
// ============================================

router.get('/track/open/:emailId', async (req: Request, res: Response) => {
  try {
    const { emailId } = req.params;
    
    await trackingService.trackOpen(emailId, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    // Return 1x1 transparent GIF
    const transparentGif = Buffer.from(
      'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
      'base64'
    );

    res.set('Content-Type', 'image/gif');
    res.set('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.send(transparentGif);
  } catch (error) {
    logger.error('Open tracking error:', error);
    // Still return the pixel to avoid broken images
    res.set('Content-Type', 'image/gif');
    res.status(200).send();
  }
});

// ============================================
// Link Click Tracking
// ============================================

router.get('/track/click/:emailId', async (req: Request, res: Response) => {
  try {
    const { emailId } = req.params;
    const url = req.query.url as string;

    if (!url) {
      return res.status(400).send('Missing URL parameter');
    }

    await trackingService.trackClick(emailId, url, {
      ipAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    // Redirect to actual URL
    res.redirect(url);
  } catch (error) {
    logger.error('Click tracking error:', error);
    // Still redirect to avoid broken links
    const url = req.query.url as string;
    if (url) {
      res.redirect(url);
    } else {
      res.status(500).send('Error processing click');
    }
  }
});

export default router;
