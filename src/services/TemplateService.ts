/**
 * Template Service - Handlebars-based email templating with personalization
 * 
 * Features:
 * - Dynamic variables: {{firstName}}, {{company}}, etc.
 * - Conditional blocks: {{#if isPremium}}...{{/if}}
 * - Partials for reusable components
 * - A/B Testing support (variant A/B)
 * - Auto-tracking pixel injection
 */

import Handlebars from 'handlebars';
import { config } from '../config';
import { logger } from '../utils/logger';
import type { EmailAttachment } from '../types';

// ============================================
// Types
// ============================================

export interface TemplateVariables {
  [key: string]: string | number | boolean | undefined;
  email?: string;
  firstName?: string;
  lastName?: string;
  company?: string;
  unsubscribeUrl?: string;
}

export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  htmlContent: string;
  textContent?: string;
  variables?: string[]; // List of required variables
}

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
  attachments?: EmailAttachment[];
}

export interface ABTestVariant {
  name: string;
  subject: string;
  htmlContent: string;
  weight: number; // Percentage (e.g., 50 for 50%)
}

// ============================================
// Handlebars Helpers Registration
// ============================================

// Format date helper
Handlebars.registerHelper('formatDate', function(date: string | Date, format: string = 'YYYY-MM-DD') {
  const d = new Date(date);
  if (format === 'YYYY-MM-DD') return d.toISOString().split('T')[0];
  if (format === 'DD/MM/YYYY') return d.toLocaleDateString('en-GB');
  if (format === 'MM/DD/YYYY') return d.toLocaleDateString('en-US');
  return d.toISOString();
});

// Uppercase helper
Handlebars.registerHelper('uppercase', (str: string) => str?.toUpperCase());

// Lowercase helper
Handlebars.registerHelper('lowercase', (str: string) => str?.toLowerCase());

// Default value helper
Handlebars.registerHelper('default', function(value: any, defaultValue: string) {
  return value || defaultValue;
});

// ============================================
// Template Service Class
// ============================================

export class TemplateService {
  private templates: Map<string, EmailTemplate> = new Map();
  private compiledTemplates: Map<string, HandlebarsTemplateDelegate> = new Map();
  private abTests: Map<string, ABTestVariant[]> = new Map();

  constructor() {
    this.registerDefaultTemplates();
    logger.info('TemplateService initialized with Handlebars');
  }

  // ============================================
  // Template Management
  // ============================================

  /**
   * Register a new template
   */
  registerTemplate(template: EmailTemplate): void {
    this.templates.set(template.id, template);
    
    // Pre-compile for performance
    this.compiledTemplates.set(`${template.id}_html`, Handlebars.compile(template.htmlContent));
    if (template.textContent) {
      this.compiledTemplates.set(`${template.id}_text`, Handlebars.compile(template.textContent));
    }
    
    // Extract variables from template
    template.variables = this.extractVariables(template.htmlContent);
    
    logger.debug(`Template registered: ${template.id}`);
  }

  /**
   * Get template by ID
   */
  getTemplate(id: string): EmailTemplate | undefined {
    return this.templates.get(id);
  }

  /**
   * Extract variable names from template
   */
  private extractVariables(content: string): string[] {
    const regex = /\{\{([^{}#\/\s]+)\}\}/g;
    const matches = new Set<string>();
    let match;
    
    while ((match = regex.exec(content)) !== null) {
      matches.add(match[1]);
    }
    
    return Array.from(matches);
  }

  // ============================================
  // Template Rendering
  // ============================================

  /**
   * Render email template with variables
   */
  render(
    templateId: string, 
    variables: TemplateVariables,
    options: {
      emailId?: string;
      campaignId?: string;
      enableTracking?: boolean;
    } = {}
  ): RenderedEmail {
    const template = this.templates.get(templateId);
    
    if (!template) {
      throw new Error(`Template not found: ${templateId}`);
    }

    // Validate required variables
    this.validateVariables(template, variables);

    // Compile and render
    const htmlCompiler = this.compiledTemplates.get(`${templateId}_html`) || Handlebars.compile(template.htmlContent);
    let html = htmlCompiler(variables);

    // Render text version
    let text: string;
    if (template.textContent) {
      const textCompiler = this.compiledTemplates.get(`${templateId}_text`) || Handlebars.compile(template.textContent);
      text = textCompiler(variables);
    } else {
      // Auto-generate text from HTML
      text = this.htmlToText(html);
    }

    // Inject tracking pixel if enabled
    if (options.enableTracking && options.emailId) {
      html = this.injectTrackingPixel(html, options.emailId);
      html = this.injectClickTracking(html, options.emailId);
    }

    // Compile subject
    const subjectCompiler = Handlebars.compile(template.subject);
    const subject = subjectCompiler(variables);

    return { subject, html, text };
  }

  /**
   * Render inline content (no template registration needed)
   */
  renderInline(
    content: { subject: string; html: string; text?: string },
    variables: TemplateVariables,
    options: {
      emailId?: string;
      campaignId?: string;
      enableTracking?: boolean;
    } = {}
  ): RenderedEmail {
    const htmlCompiler = Handlebars.compile(content.html);
    let html = htmlCompiler(variables);

    const subjectCompiler = Handlebars.compile(content.subject);
    const subject = subjectCompiler(variables);

    let text: string;
    if (content.text) {
      const textCompiler = Handlebars.compile(content.text);
      text = textCompiler(variables);
    } else {
      text = this.htmlToText(html);
    }

    if (options.enableTracking && options.emailId) {
      html = this.injectTrackingPixel(html, options.emailId);
      html = this.injectClickTracking(html, options.emailId);
    }

    return { subject, html, text };
  }

  /**
   * Validate that all required variables are provided
   */
  private validateVariables(template: EmailTemplate, variables: TemplateVariables): void {
    const missing: string[] = [];
    
    for (const variable of template.variables || []) {
      if (variables[variable] === undefined) {
        missing.push(variable);
      }
    }

    if (missing.length > 0) {
      logger.warn(`Missing template variables: ${missing.join(', ')}`);
      // Don't throw - use empty string as default
    }
  }

  // ============================================
  // A/B Testing
  // ============================================

  /**
   * Setup A/B test for a campaign
   */
  setupABTest(campaignId: string, variants: ABTestVariant[]): void {
    // Normalize weights
    const totalWeight = variants.reduce((sum, v) => sum + v.weight, 0);
    const normalizedVariants = variants.map(v => ({
      ...v,
      weight: (v.weight / totalWeight) * 100,
    }));

    this.abTests.set(campaignId, normalizedVariants);
    logger.info(`A/B Test setup for campaign ${campaignId} with ${variants.length} variants`);
  }

  /**
   * Select variant based on recipient (deterministic)
   */
  selectVariant(campaignId: string, recipientEmail: string): ABTestVariant | null {
    const variants = this.abTests.get(campaignId);
    if (!variants || variants.length === 0) return null;

    // Deterministic selection based on email hash
    const hash = recipientEmail.split('').reduce((a, b) => {
      a = ((a << 5) - a) + b.charCodeAt(0);
      return a & a;
    }, 0);

    const random = Math.abs(hash) % 100;
    let cumulativeWeight = 0;

    for (const variant of variants) {
      cumulativeWeight += variant.weight;
      if (random < cumulativeWeight) {
        return variant;
      }
    }

    return variants[variants.length - 1];
  }

  /**
   * Render with A/B testing
   */
  renderWithABTest(
    campaignId: string,
    recipientEmail: string,
    baseVariables: TemplateVariables,
    options: { emailId?: string; enableTracking?: boolean } = {}
  ): RenderedEmail & { variantName: string } {
    const variant = this.selectVariant(campaignId, recipientEmail);

    if (!variant) {
      throw new Error('No variant found for A/B test');
    }

    // Create template on the fly
    const htmlCompiler = Handlebars.compile(variant.htmlContent);
    let html = htmlCompiler(baseVariables);

    const subjectCompiler = Handlebars.compile(variant.subject);
    const subject = subjectCompiler(baseVariables);

    const text = this.htmlToText(html);

    if (options.enableTracking && options.emailId) {
      html = this.injectTrackingPixel(html, options.emailId);
      html = this.injectClickTracking(html, options.emailId);
    }

    return {
      subject,
      html,
      text,
      variantName: variant.name,
    };
  }

  // ============================================
  // Tracking Injection
  // ============================================

  /**
   * Inject tracking pixel for open tracking
   */
  private injectTrackingPixel(html: string, emailId: string): string {
    if (html.includes('{{trackingPixel}}')) {
      // Replace placeholder
      const trackingUrl = `${config.tracking.trackingDomain}/track/open/${emailId}`;
      return html.replace('{{trackingPixel}}', `<img src="${trackingUrl}" width="1" height="1" alt="" />`);
    }

    // Auto-inject before closing body tag
    const trackingUrl = `${config.tracking.trackingDomain}/track/open/${emailId}`;
    const pixel = `<img src="${trackingUrl}" width="1" height="1" alt="" />`;
    
    if (html.includes('</body>')) {
      return html.replace('</body>', `${pixel}</body>`);
    }
    
    return html + pixel;
  }

  /**
   * Inject click tracking for all links
   */
  private injectClickTracking(html: string, emailId: string): string {
    // Replace all <a href="..."> with tracking URLs
    const linkRegex = /<a\s+([^>]*?)href=["']([^"']+)["']([^>]*)>/gi;
    
    return html.replace(linkRegex, (match, before, url, after) => {
      // Skip tracking URLs and anchors
      if (url.startsWith('{{') || url.startsWith('#') || url.includes('/track/click/')) {
        return match;
      }
      
      const trackingUrl = `${config.tracking.trackingDomain}/track/click/${emailId}?url=${encodeURIComponent(url)}`;
      return `<a ${before}href="${trackingUrl}"${after}>`;
    });
  }

  // ============================================
  // Utilities
  // ============================================

  /**
   * Convert HTML to plain text
   */
  private htmlToText(html: string): string {
    return html
      .replace(/<style[^>]*>.*?<\/style>/gi, '')
      .replace(/<script[^>]*>.*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * Preview template with sample data
   */
  preview(templateId: string, sampleVariables: TemplateVariables = {}): RenderedEmail {
    const template = this.templates.get(templateId);
    if (!template) {
      throw new Error(`Template not found: ${templateId}`);
    }

    // Fill missing variables with sample data
    const defaultVariables: TemplateVariables = {
      email: 'john@example.com',
      firstName: 'John',
      lastName: 'Doe',
      company: 'Acme Inc',
      unsubscribeUrl: 'https://example.com/unsubscribe',
    };

    const variables = { ...defaultVariables, ...sampleVariables };
    return this.render(templateId, variables);
  }

  // ============================================
  // Default Templates
  // ============================================

  private registerDefaultTemplates(): void {
    // Welcome email template
    this.registerTemplate({
      id: 'welcome-email',
      name: 'Welcome Email',
      subject: 'Welcome to {{company}}, {{firstName}}!',
      htmlContent: `
        <html>
          <body style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h1 style="color: #333;">Welcome, {{firstName}}!</h1>
            <p>We're excited to have you at <strong>{{company}}</strong>.</p>
            {{#if isPremium}}
              <p style="background: #f0f0f0; padding: 15px; border-radius: 5px;">
                🌟 You have Premium access!
              </p>
            {{/if}}
            <p>Get started: <a href="{{loginUrl}}">Login to your account</a></p>
            <hr />
            <p style="font-size: 12px; color: #666;">
              {{company}} Team<br />
              <a href="{{unsubscribeUrl}}">Unsubscribe</a>
            </p>
            {{trackingPixel}}
          </body>
        </html>
      `,
      textContent: `
Welcome, {{firstName}}!

We're excited to have you at {{company}}.

Get started: {{loginUrl}}

---
{{company}} Team
Unsubscribe: {{unsubscribeUrl}}
      `,
    });

    // Newsletter template
    this.registerTemplate({
      id: 'newsletter',
      name: 'Monthly Newsletter',
      subject: '{{month}} Newsletter from {{company}}',
      htmlContent: `
        <html>
          <body style="font-family: Georgia, serif; max-width: 600px; margin: 0 auto; color: #333;">
            <header style="border-bottom: 2px solid #333; padding-bottom: 20px; margin-bottom: 30px;">
              <h1>{{company}} Newsletter</h1>
              <p>{{month}} {{year}}</p>
            </header>
            <article>
              <h2>{{articleTitle}}</h2>
              <p>{{articleContent}}</p>
              <a href="{{readMoreUrl}}" style="color: #0066cc;">Read more →</a>
            </article>
            <footer style="margin-top: 50px; padding-top: 20px; border-top: 1px solid #ccc; font-size: 12px; color: #666;">
              <p>You're receiving this because you subscribed to {{company}}.</p>
              <p><a href="{{unsubscribeUrl}}">Unsubscribe</a></p>
            </footer>
            {{trackingPixel}}
          </body>
        </html>
      `,
    });
  }
}

// ============================================
// Singleton
// ============================================

let templateService: TemplateService | null = null;

export function getTemplateService(): TemplateService {
  if (!templateService) {
    templateService = new TemplateService();
  }
  return templateService;
}

export default TemplateService;
