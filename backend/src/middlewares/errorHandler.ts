import type { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { AppError } from '../utils/AppError';
import { BookingRuleError, type BookingRuleErrorCode } from '../services/bookingService';
import type { ApiErrorResponse } from '../types/api';

/**
 * Pemetaan kode error aturan bisnis (dari bookingService milik Anggota 1)
 * ke HTTP status.
 * - 404: data tidak ada
 * - 409: bertentangan dengan kondisi data saat ini (status/jadwal/stok)
 * - 422: data permintaan melanggar aturan validasi
 */
export const bookingRuleStatus: Record<BookingRuleErrorCode, number> = {
  BOOKING_NOT_FOUND: 404,
  INVALID_TRANSITION: 409,
  BOOKING_CHANGED: 409,
  BOOKING_CONFLICT: 409,
  FACILITY_STOCK_UNAVAILABLE: 409,
  INVALID_TIME_RANGE: 422,
  CAPACITY_EXCEEDED: 422,
  ROOM_INACTIVE: 422,
  FACILITY_UNAVAILABLE: 422,
  FACILITY_NOT_IN_ROOM: 422,
  REJECTION_REASON_REQUIRED: 422,
};

export function toErrorResponse(error: unknown): { status: number; body: ApiErrorResponse } {
  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      body: {
        message: error.message,
        ...(error.code ? { code: error.code } : {}),
        ...(error.errors ? { errors: error.errors } : {}),
      },
    };
  }

  if (error instanceof BookingRuleError) {
    return {
      status: bookingRuleStatus[error.code] ?? 400,
      body: { message: error.message, code: error.code },
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    switch (error.code) {
      case 'P2002':
        return { status: 409, body: { message: 'Data dengan nilai unik yang sama sudah ada.', code: 'DUPLICATE' } };
      case 'P2003':
        return { status: 409, body: { message: 'Data masih dipakai oleh data lain.', code: 'FOREIGN_KEY' } };
      case 'P2025':
        return { status: 404, body: { message: 'Data tidak ditemukan.', code: 'NOT_FOUND' } };
      case 'P2034':
        return {
          status: 409,
          body: { message: 'Data sedang diproses oleh pengguna lain. Silakan coba lagi.', code: 'WRITE_CONFLICT' },
        };
      default:
        break;
    }
  }

  // Body JSON rusak (dari express.json()).
  if (
    typeof error === 'object' &&
    error !== null &&
    'type' in error &&
    (error as { type?: string }).type === 'entity.parse.failed'
  ) {
    return { status: 400, body: { message: 'Format JSON pada body request tidak valid.', code: 'INVALID_JSON' } };
  }

  return { status: 500, body: { message: 'Terjadi kesalahan pada server.', code: 'INTERNAL_ERROR' } };
}

export function notFoundHandler(req: Request, _res: Response, next: NextFunction) {
  next(AppError.notFound(`Endpoint ${req.method} ${req.originalUrl} tidak ditemukan.`));
}

// Express mengenali error handler dari 4 parameter.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  const { status, body } = toErrorResponse(error);
  if (status >= 500) console.error(error);
  res.status(status).json(body);
}
