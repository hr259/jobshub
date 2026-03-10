/**
 * Authentication Middleware
 */

import { Request, Response, NextFunction } from 'express';
import { config } from '../config';
import { logger } from '../utils/logger';

// Extend Express Request to include user
declare global {
  namespace Express {
    interface Request {
      user?: { id: string; role: string };
    }
  }
}

/**
 * API Key Authentication
 */
export function apiKeyAuth(req: Request, res: Response, next: NextFunction): void {
  const apiKey = req.headers['x-api-key'] || req.headers.authorization?.replace('Bearer ', '');

  if (!apiKey) {
    logger.warn('API key missing', { ip: req.ip, path: req.path });
    res.status(401).json({ 
      success: false, 
      error: 'API key required. Provide it in X-API-Key header or Authorization: Bearer header' 
    });
    return;
  }

  if (apiKey !== config.apiKey) {
    logger.warn('Invalid API key', { ip: req.ip, path: req.path });
    res.status(401).json({ success: false, error: 'Invalid API key' });
    return;
  }

  req.user = { id: 'api', role: 'admin' };
  next();
}

/**
 * Optional API Key Auth (for public endpoints with optional access)
 */
export function optionalAuth(req: Request, res: Response, next: NextFunction): void {
  const apiKey = req.headers['x-api-key'] || req.headers.authorization?.replace('Bearer ', '');
  
  if (apiKey === config.apiKey) {
    req.user = { id: 'api', role: 'admin' };
  }
  
  next();
}
