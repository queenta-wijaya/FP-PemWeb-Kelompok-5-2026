import type { Response } from 'express';
import type { PaginationMeta } from '../types/api';

/** Response sukses standar: { data, message }. */
export function sendSuccess<T>(res: Response, data: T, message: string, statusCode = 200) {
  return res.status(statusCode).json({ data, message });
}

/** Response daftar standar: { data, meta, message }. */
export function sendPaginated<T>(res: Response, data: T[], meta: PaginationMeta, message: string) {
  return res.status(200).json({ data, meta, message });
}

export function buildMeta(total: number, page: number, limit: number): PaginationMeta {
  return {
    total,
    page,
    limit,
    totalPages: limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1,
  };
}
