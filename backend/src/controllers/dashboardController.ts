import type { Request, Response } from 'express';
import { BookingStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { currentUser } from '../middlewares/auth';
import { buildBookingWhere } from '../utils/bookingFilters';
import { sendSuccess } from '../utils/response';
import { FieldErrors } from '../utils/validation';
import type { DashboardSummaryDTO } from '../types/api';

const ACTIVE_STATUSES: BookingStatus[] = [BookingStatus.APPROVED, BookingStatus.IN_USE];

/**
 * GET /api/dashboard/summary
 * Menerima filter yang sama dengan GET /api/bookings (search, status, roomId,
 * requesterId, startFrom, startTo). Agregasi dihitung dengan groupBy pada
 * SELURUH data yang cocok di database, bukan dari data satu halaman.
 * Frontend melakukan polling berkala (mis. setiap 10–30 detik).
 */
export async function getSummary(req: Request, res: Response) {
  const user = currentUser(req);
  const query = req.query as Record<string, unknown>;
  const errors = new FieldErrors();
  const where = buildBookingWhere(query, user, errors);
  errors.throwIfAny('Parameter query tidak valid.');

  const roomFilter =
    typeof query.roomId === 'string' && query.roomId !== '' ? Number(query.roomId) : undefined;

  const [statusGroups, roomStatusGroups, rooms] = await prisma.$transaction([
    prisma.booking.groupBy({
      by: ['status'],
      where,
      orderBy: { status: 'asc' },
      _count: { _all: true },
    }),
    prisma.booking.groupBy({
      by: ['roomId', 'status'],
      where,
      orderBy: [{ roomId: 'asc' }, { status: 'asc' }],
      _count: { _all: true },
    }),
    prisma.room.findMany({
      where: roomFilter ? { id: roomFilter } : {},
      select: { id: true, name: true, building: true },
      orderBy: [{ building: 'asc' }, { name: 'asc' }],
    }),
  ]);

  const countOf = (group: { _count?: true | { _all?: number } }) =>
    typeof group._count === 'object' ? group._count._all ?? 0 : 0;

  const byStatus = Object.fromEntries(
    (Object.values(BookingStatus) as BookingStatus[]).map((status) => [status, 0]),
  ) as Record<BookingStatus, number>;
  for (const group of statusGroups) byStatus[group.status] = countOf(group);

  const roomTotals = new Map<number, { total: number; active: number }>();
  for (const group of roomStatusGroups) {
    const current = roomTotals.get(group.roomId) ?? { total: 0, active: 0 };
    const count = countOf(group);
    current.total += count;
    if (ACTIVE_STATUSES.includes(group.status)) current.active += count;
    roomTotals.set(group.roomId, current);
  }

  const summary: DashboardSummaryDTO = {
    byStatus,
    byRoom: rooms.map((room) => ({
      roomId: room.id,
      roomName: room.name,
      building: room.building,
      totalBookings: roomTotals.get(room.id)?.total ?? 0,
      approvedOrActiveCount: roomTotals.get(room.id)?.active ?? 0,
    })),
    totalBookings: Object.values(byStatus).reduce((sum, value) => sum + value, 0),
  };

  res.set('Cache-Control', 'no-store');
  sendSuccess(res, summary, 'Ringkasan dashboard berhasil diambil.');
}
