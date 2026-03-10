/**
 * User Agent Parser Service
 * 
 * Features:
 * - Parse device type (mobile/desktop/tablet)
 * - Parse browser name and version
 * - Parse operating system
 * - Used for analytics in tracking
 */

export interface ParsedUserAgent {
  device: {
    type: 'mobile' | 'desktop' | 'tablet' | 'bot' | 'unknown';
    vendor?: string;
    model?: string;
  };
  browser: {
    name: string;
    version?: string;
  };
  os: {
    name: string;
    version?: string;
  };
  raw: string;
}

// Device patterns
const DEVICE_PATTERNS = {
  mobile: /Mobile|Android|iPhone|iPod|Windows Phone|BlackBerry|Opera Mini/i,
  tablet: /iPad|Android(?!.*Mobile)|Tablet|Kindle|Silk/i,
  bot: /Bot|Crawler|Spider|Slurp|Scraper|curl|wget/i,
};

// Browser patterns
const BROWSER_PATTERNS = [
  { name: 'Chrome', pattern: /Chrome\/([\d.]+)/ },
  { name: 'Safari', pattern: /Safari\/([\d.]+)/ },
  { name: 'Firefox', pattern: /Firefox\/([\d.]+)/ },
  { name: 'Edge', pattern: /Edge\/([\d.]+)|Edg\/([\d.]+)/ },
  { name: 'Opera', pattern: /Opera\/([\d.]+)|OPR\/([\d.]+)/ },
  { name: 'IE', pattern: /MSIE ([\d.]+)|Trident.*rv:([\d.]+)/ },
];

// OS patterns
const OS_PATTERNS = [
  { name: 'Windows', pattern: /Windows NT ([\d.]+)/ },
  { name: 'macOS', pattern: /Mac OS X ([\d_]+)/ },
  { name: 'iOS', pattern: /iPhone OS ([\d_]+)|iPad; CPU OS ([\d_]+)/ },
  { name: 'Android', pattern: /Android ([\d.]+)/ },
  { name: 'Linux', pattern: /Linux/ },
  { name: 'Ubuntu', pattern: /Ubuntu/ },
];

export class UserAgentParser {
  /**
   * Parse user agent string
   */
  parse(userAgent: string): ParsedUserAgent {
    if (!userAgent) {
      return this.getUnknown();
    }

    return {
      device: this.parseDevice(userAgent),
      browser: this.parseBrowser(userAgent),
      os: this.parseOS(userAgent),
      raw: userAgent,
    };
  }

  private parseDevice(userAgent: string): ParsedUserAgent['device'] {
    // Check for bots first
    if (DEVICE_PATTERNS.bot.test(userAgent)) {
      return { type: 'bot' };
    }

    // Check for tablet
    if (DEVICE_PATTERNS.tablet.test(userAgent)) {
      const vendor = this.extractVendor(userAgent);
      return { type: 'tablet', vendor };
    }

    // Check for mobile
    if (DEVICE_PATTERNS.mobile.test(userAgent)) {
      const vendor = this.extractVendor(userAgent);
      const model = this.extractModel(userAgent);
      return { type: 'mobile', vendor, model };
    }

    // Default to desktop
    return { type: 'desktop' };
  }

  private parseBrowser(userAgent: string): ParsedUserAgent['browser'] {
    for (const browser of BROWSER_PATTERNS) {
      const match = userAgent.match(browser.pattern);
      if (match) {
        return {
          name: browser.name,
          version: match[1] || match[2],
        };
      }
    }

    return { name: 'Unknown' };
  }

  private parseOS(userAgent: string): ParsedUserAgent['os'] {
    for (const os of OS_PATTERNS) {
      const match = userAgent.match(os.pattern);
      if (match) {
        return {
          name: os.name,
          version: match[1] ? match[1].replace(/_/g, '.') : undefined,
        };
      }
    }

    return { name: 'Unknown' };
  }

  private extractVendor(userAgent: string): string | undefined {
    const vendors = ['Apple', 'Samsung', 'Google', 'Huawei', 'Xiaomi', 'OnePlus', 'Sony'];
    for (const vendor of vendors) {
      if (userAgent.includes(vendor)) {
        return vendor;
      }
    }
    return undefined;
  }

  private extractModel(userAgent: string): string | undefined {
    // iPhone model extraction
    const iPhoneMatch = userAgent.match(/iPhone\s*([^;)]+)/);
    if (iPhoneMatch) return iPhoneMatch[1].trim();

    // Samsung model extraction
    const samsungMatch = userAgent.match(/SM-[A-Za-z0-9]+/);
    if (samsungMatch) return samsungMatch[0];

    return undefined;
  }

  private getUnknown(): ParsedUserAgent {
    return {
      device: { type: 'unknown' },
      browser: { name: 'Unknown' },
      os: { name: 'Unknown' },
      raw: '',
    };
  }

  /**
   * Quick check if mobile
   */
  isMobile(userAgent: string): boolean {
    return DEVICE_PATTERNS.mobile.test(userAgent);
  }

  /**
   * Quick check if desktop
   */
  isDesktop(userAgent: string): boolean {
    return !this.isMobile(userAgent) && !this.isTablet(userAgent);
  }

  /**
   * Quick check if tablet
   */
  isTablet(userAgent: string): boolean {
    return DEVICE_PATTERNS.tablet.test(userAgent);
  }

  /**
   * Check if bot
   */
  isBot(userAgent: string): boolean {
    return DEVICE_PATTERNS.bot.test(userAgent);
  }
}

// Singleton
let parser: UserAgentParser | null = null;

export function getUserAgentParser(): UserAgentParser {
  if (!parser) {
    parser = new UserAgentParser();
  }
  return parser;
}

export default UserAgentParser;
