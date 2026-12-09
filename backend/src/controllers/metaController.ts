import type { Request, Response } from 'express';
import { BookingStatus } from '@prisma/client';
import { sendSuccess } from '../utils/response';
import type { StatusOptionDTO } from '../types/api';

/** Label status dalam Bahasa Indonesia untuk dropdown/badge di frontend. */
export const bookingStatusLabels: Record<BookingStatus, string> = {
  DRAFT: 'Draf',
  SUBMITTED: 'Diajukan',
  UNDER_REVIEW: 'Sedang Direview',
  APPROVED: 'Disetujui',
  REJECTED: 'Ditolak',
  IN_USE: 'Sedang Digunakan',
  COMPLETED: 'Selesai',
  CANCELLED: 'Dibatalkan',
};

export const bookingStatusValues = Object.values(BookingStatus) as BookingStatus[];

/** GET /api/meta/booking-statuses — opsi filter/dropdown status dari backend. */
export function listBookingStatuses(_req: Request, res: Response) {
  const data: StatusOptionDTO[] = bookingStatusValues.map((value) => ({
    value,
    label: bookingStatusLabels[value],
  }));
  sendSuccess(res, data, 'Daftar status booking berhasil diambil.');
}
