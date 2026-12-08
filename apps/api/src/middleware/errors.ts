import type { ApiErrorBody } from '@zevora/contracts';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { AppError } from '../lib/app-error.js';

function body(error: AppError, requestId: string | undefined): ApiErrorBody {
  return {
    error: {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      ...(requestId ? { requestId } : {}),
    },
  };
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError('NOT_FOUND', `Route ${req.method} ${req.path} not found`));
};

/** Express body-parser errors carry a `type` and `status`. */
function isBodyParserError(error: unknown): error is { type: string; status: number } {
  return typeof error === 'object' && error !== null && 'type' in error && 'status' in error;
}

/** Converts anything thrown into the documented error envelope. Unknown errors never leak details. */
export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, _next) => {
  const requestId = typeof req.id === 'string' ? req.id : undefined;
  let appError: AppError;

  if (error instanceof AppError) {
    appError = error;
  } else if (error instanceof ZodError) {
    appError = new AppError('VALIDATION_FAILED', 'Request validation failed', {
      details: error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  } else if (error instanceof multer.MulterError) {
    appError =
      error.code === 'LIMIT_FILE_SIZE'
        ? new AppError('PAYLOAD_TOO_LARGE', 'File is too large')
        : new AppError('VALIDATION_FAILED', `Upload rejected: ${error.message}`);
  } else if (isBodyParserError(error) && error.type === 'entity.too.large') {
    appError = new AppError('PAYLOAD_TOO_LARGE', 'Request body is too large');
  } else if (isBodyParserError(error) && error.type === 'entity.parse.failed') {
    appError = new AppError('VALIDATION_FAILED', 'Malformed JSON body');
  } else {
    appError = new AppError('INTERNAL_ERROR', 'Something went wrong', { cause: error });
  }

  if (appError.status >= 500) {
    req.log.error({ err: error }, 'request failed');
  }

  res.status(appError.status).json(body(appError, requestId));
};
