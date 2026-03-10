/**
 * Global Error Handler Middleware
 */

import { Request, Response, NextFunction } from 'express';
import { logger } from '../utils/logger';
import { config } from '../config';

export interface ApiError extends Error {
  statusCode?: number;
  code?: string;
  details?: Record<string, unknown>;
}

/**
 * Create a custom error
 */
export function createError(
  message: string, 
  statusCode: number = 500, 
  code?: string,
  details?: Record<string, unknown>
): ApiError {
  const error = new Error(message) as ApiError;
  error.statusCode = statusCode;
  error.code = code;
  error.details = details;
  return error;
}

/**
 * Global error handler
 */
export function errorHandler(
  err: ApiError,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const statusCode = err.statusCode || 500;
  const code = err.code || 'INTERNAL_ERROR';
  
  // Log error
  logger.error('Request error', {
    error: err.message,
    stack: err.stack,
    statusCode,
    code,
    path: req.path,
    method: req.method,
    ip: req.ip,
  });

  // Send response
  const response: any = {
    success: false,
    error: err.message,
    code,
  };

  // Include details if available
  if (err.details) {
    response.details = err.details;
  }

  // Include stack trace in development
  if (config.isDevelopment()) {
    response.stack = err.stack;
  }

  res.status(statusCode).json(response);
}

/**
 * 404 Not Found handler
 */
export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    error: `Route ${req.method} ${req.path} not found`,
    code: 'ROUTE_NOT_FOUND',
  });
}
