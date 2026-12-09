import type { Request, Response } from 'express';
import { BookingStatus, Prisma, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { currentUser } from '../middlewares/auth';
import {
  approveBooking,
  cancelBooking,
  completeBooking,
  rejectBooking,
  startBooking,
  startReview,
  submitBooking,
} from '../services/bookingService';
import type { AuthUser } from '../types/express';
import { AppError } from '../utils/AppError';
import { buildBookingWhere } from '../utils/bookingFilters';
import { readPagination, readSort } from '../utils/pagination';
import { buildMeta, sendPaginated, sendSuccess } from '../utils/response';
import { bookingDetailInclude, bookingListInclude } from '../utils/selects';
import { asObject, FieldErrors, parseIdParam, readString } from '../utils/validation';
import {
  type BookingInput,
  readBookingBody,
  validateBookingAgainstData,
} from '../validators/bookingValidator';

const BOOKING_SORT_FIELDS = [
  'id',
  'createdAt',
  'updatedAt',
  'startAt',
  'endAt',
  'participantCount',
  'status',
  'roomName',
] as const;

/** Status yang masih boleh dibatalkan oleh pemohon (kebijakan pembatalan). */
const REQUESTER_CANCELLABLE: BookingStatus[] = [
  BookingStatus.DRAFT,
  BookingStatus.SUBMITTED,
  BookingStatus.UNDER_REVIEW,
  BookingStatus.APPROVED,
];

/* ----------------------------- helper ----------------------------- */

async function findBookingOrThrow(id: number) {
  const booking = await prisma.booking.findUnique({ where: { id } });
  if (!booking) throw AppError.notFound(`Booking dengan ID ${id} tidak ditemukan.`);
  return booking;
}

/** Pemohon hanya boleh mengakses booking miliknya; admin boleh semua. */
function assertCanAccess(user: AuthUser, booking: { requesterId: number }) {
  if (user.role !== Role.ADMIN && booking.requesterId !== user.id) {
    throw AppError.forbidden('Anda hanya dapat mengakses booking milik Anda sendiri.');
  }
}

function getBookingDetail(id: number) {
  return prisma.booking.findUniqueOrThrow({ where: { id }, include: bookingDetailInclude });
}

function readNote(req: Request) {
  const errors = new FieldErrors();
  const note = readString(asObject(req.body), 'note', errors, { max: 500, label: 'Catatan' });
  errors.throwIfAny();
  return note || undefined;
}

/* ------------------------------ list ------------------------------ */

/**
 * GET /api/bookings
 * Query: page, limit, search, status (boleh dipisah koma), roomId,
 * requesterId (admin), startFrom, startTo, sortBy, sortOrder.
 */
export async function listBookings(req: Request, res: Response) {
  const user = currentUser(req);
  const query = req.query as Record<string, unknown>;
  const errors = new FieldErrors();
  const where = buildBookingWhere(query, user, errors);
  const { page, limit, skip } = readPagination(query, errors);
  const { sortBy, sortOrder } = readSort(query, BOOKING_SORT_FIELDS, 'createdAt', errors);
  errors.throwIfAny('Parameter query tidak valid.');

  const orderBy: Prisma.BookingOrderByWithRelationInput[] = [
    sortBy === 'roomName' ? { room: { name: sortOrder } } : { [sortBy]: sortOrder },
    { id: sortOrder },
  ];

  const [total, bookings] = await prisma.$transaction([
    prisma.booking.count({ where }),
    prisma.booking.findMany({ where, orderBy, skip, take: limit, include: bookingListInclude }),
  ]);
  sendPaginated(res, bookings, buildMeta(total, page, limit), 'Daftar booking berhasil diambil.');
}

/** GET /api/bookings/:id — detail lengkap beserta fasilitas & log. */
export async function getBooking(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const booking = await prisma.booking.findUnique({ where: { id }, include: bookingDetailInclude });
  if (!booking) throw AppError.notFound(`Booking dengan ID ${id} tidak ditemukan.`);
  assertCanAccess(user, booking);
  sendSuccess(res, booking, 'Detail booking berhasil diambil.');
}

/* ------------------------------ CRUD ------------------------------ */

/**
 * POST /api/bookings (REQUESTER)
 * Membuat booking DRAFT + detail fasilitas + log CREATE dalam satu transaksi.
 * Jika body.submit = true, booking langsung diajukan (DRAFT → SUBMITTED)
 * melalui service milik Anggota 1.
 */
export async function createBooking(req: Request, res: Response) {
  const user = currentUser(req);
  const body = asObject(req.body);
  const errors = new FieldErrors();
  const input = readBookingBody(body, errors);
  const submit = body.submit === true;
  errors.throwIfAny();

  const data: BookingInput = { ...(input as BookingInput), details: input.details ?? [] };
  await validateBookingAgainstData(data, errors);
  errors.throwIfAny();

  const created = await prisma.$transaction(async (tx) => {
    const booking = await tx.booking.create({
      data: {
        requesterId: user.id,
        roomId: data.roomId,
        startAt: data.startAt,
        endAt: data.endAt,
        participantCount: data.participantCount,
        purpose: data.purpose,
        status: BookingStatus.DRAFT,
        details: { create: data.details },
      },
    });
    await tx.bookingLog.create({
      data: {
        bookingId: booking.id,
        actorId: user.id,
        action: 'CREATE',
        oldStatus: null,
        newStatus: BookingStatus.DRAFT,
        note: 'Booking dibuat sebagai draf.',
      },
    });
    return booking;
  });

  if (submit) await submitBooking(prisma, created.id, user.id);

  sendSuccess(
    res,
    await getBookingDetail(created.id),
    submit ? 'Booking berhasil dibuat dan diajukan.' : 'Booking berhasil disimpan sebagai draf.',
    201,
  );
}

/**
 * PUT /api/bookings/:id (pemilik, hanya status DRAFT)
 * Field yang dikirim saja yang diubah. Jika `details` dikirim, daftar
 * fasilitas booking diganti seluruhnya.
 */
export async function updateBooking(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const errors = new FieldErrors();
  const input = readBookingBody(asObject(req.body), errors, true);
  errors.throwIfAny();

  const existing = await prisma.booking.findUnique({ where: { id }, include: { details: true } });
  if (!existing) throw AppError.notFound(`Booking dengan ID ${id} tidak ditemukan.`);
  if (existing.requesterId !== user.id) {
    throw AppError.forbidden('Hanya pemohon yang dapat mengubah booking ini.');
  }
  if (existing.status !== BookingStatus.DRAFT) {
    throw AppError.conflict('Booking hanya dapat diubah selama berstatus DRAFT.', 'INVALID_TRANSITION');
  }

  const merged: BookingInput = {
    roomId: input.roomId ?? existing.roomId,
    startAt: input.startAt ?? existing.startAt,
    endAt: input.endAt ?? existing.endAt,
    participantCount: input.participantCount ?? existing.participantCount,
    purpose: input.purpose ?? existing.purpose,
    details:
      input.details ??
      existing.details.map((detail) => ({ facilityId: detail.facilityId, quantity: detail.quantity })),
  };
  await validateBookingAgainstData(merged, errors);
  errors.throwIfAny();

  await prisma.$transaction(async (tx) => {
    // updateMany + filter status = guard agar tidak menimpa booking yang
    // baru saja diajukan/dibatalkan oleh request lain.
    const result = await tx.booking.updateMany({
      where: { id, status: BookingStatus.DRAFT, requesterId: user.id },
      data: {
        roomId: merged.roomId,
        startAt: merged.startAt,
        endAt: merged.endAt,
        participantCount: merged.participantCount,
        purpose: merged.purpose,
      },
    });
    if (result.count !== 1) {
      throw AppError.conflict('Status booking telah berubah; muat ulang data.', 'BOOKING_CHANGED');
    }
    await tx.bookingDetail.deleteMany({ where: { bookingId: id } });
    if (merged.details.length > 0) {
      await tx.bookingDetail.createMany({
        data: merged.details.map((line) => ({ bookingId: id, ...line })),
      });
    }
    await tx.bookingLog.create({
      data: {
        bookingId: id,
        actorId: user.id,
        action: 'UPDATE',
        oldStatus: BookingStatus.DRAFT,
        newStatus: BookingStatus.DRAFT,
        note: 'Draf booking diperbarui.',
      },
    });
  });

  sendSuccess(res, await getBookingDetail(id), 'Booking berhasil diperbarui.');
}

/** DELETE /api/bookings/:id (pemilik, hanya status DRAFT) */
export async function deleteBooking(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const booking = await findBookingOrThrow(id);
  if (booking.requesterId !== user.id) {
    throw AppError.forbidden('Hanya pemohon yang dapat menghapus booking ini.');
  }
  const result = await prisma.booking.deleteMany({
    where: { id, requesterId: user.id, status: BookingStatus.DRAFT },
  });
  if (result.count !== 1) {
    throw AppError.conflict(
      'Hanya booking berstatus DRAFT yang dapat dihapus. Gunakan pembatalan untuk status lain.',
      'INVALID_TRANSITION',
    );
  }
  sendSuccess(res, { id }, 'Draf booking berhasil dihapus.');
}

/* ------------------------- aksi status ---------------------------- */
// Seluruh transisi status memanggil service Anggota 1 (bookingService)
// yang berjalan di dalam prisma.$transaction + BookingLog + row locking.

/** POST /api/bookings/:id/submit (pemilik) — DRAFT → SUBMITTED */
export async function submit(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const booking = await findBookingOrThrow(id);
  if (booking.requesterId !== user.id) {
    throw AppError.forbidden('Hanya pemohon booking yang dapat mengajukannya.');
  }
  // Data bisa saja berubah sejak draf dibuat (ruang dinonaktifkan, dsb.).
  const details = await prisma.bookingDetail.findMany({ where: { bookingId: id } });
  const errors = new FieldErrors();
  await validateBookingAgainstData(
    {
      roomId: booking.roomId,
      startAt: booking.startAt,
      endAt: booking.endAt,
      participantCount: booking.participantCount,
      purpose: booking.purpose,
      details: details.map((detail) => ({ facilityId: detail.facilityId, quantity: detail.quantity })),
    },
    errors,
  );
  errors.throwIfAny('Draf booking tidak valid lagi. Perbarui draf sebelum mengajukan.');

  await submitBooking(prisma, id, user.id);
  sendSuccess(res, await getBookingDetail(id), 'Booking berhasil diajukan.');
}

/** POST /api/bookings/:id/review (ADMIN) — SUBMITTED → UNDER_REVIEW */
export async function review(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  await startReview(prisma, id, user.id);
  sendSuccess(res, await getBookingDetail(id), 'Booking mulai direview.');
}

/** POST /api/bookings/:id/approve (ADMIN) — UNDER_REVIEW → APPROVED (transaksi utama) */
export async function approve(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const note = readNote(req);
  await approveBooking(prisma, id, user.id, note);
  sendSuccess(res, await getBookingDetail(id), 'Booking berhasil disetujui.');
}

/** POST /api/bookings/:id/reject (ADMIN) — UNDER_REVIEW → REJECTED, wajib alasan */
export async function reject(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const errors = new FieldErrors();
  const reason = readString(asObject(req.body), 'reason', errors, {
    required: true,
    max: 500,
    label: 'Alasan penolakan',
  });
  errors.throwIfAny();
  await rejectBooking(prisma, id, user.id, reason!);
  sendSuccess(res, await getBookingDetail(id), 'Booking berhasil ditolak.');
}

/** POST /api/bookings/:id/start (ADMIN) — APPROVED → IN_USE */
export async function start(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  await startBooking(prisma, id, user.id);
  sendSuccess(res, await getBookingDetail(id), 'Ruang ditandai sedang digunakan.');
}

/** POST /api/bookings/:id/complete (ADMIN) — IN_USE → COMPLETED */
export async function complete(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const note = readNote(req);
  await completeBooking(prisma, id, user.id, note);
  sendSuccess(res, await getBookingDetail(id), 'Penggunaan ruang ditandai selesai.');
}

/**
 * POST /api/bookings/:id/cancel (pemilik atau ADMIN)
 * Kebijakan pembatalan pemohon: boleh pada DRAFT/SUBMITTED/UNDER_REVIEW,
 * dan APPROVED selama waktu mulai belum lewat. Admin mengikuti aturan
 * transisi di service.
 */
export async function cancel(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID booking');
  const note = readNote(req);
  const booking = await findBookingOrThrow(id);
  assertCanAccess(user, booking);

  if (user.role !== Role.ADMIN) {
    if (!REQUESTER_CANCELLABLE.includes(booking.status)) {
      throw AppError.conflict(
        `Booking berstatus ${booking.status} tidak dapat dibatalkan oleh pemohon.`,
        'INVALID_TRANSITION',
      );
    }
    if (booking.status === BookingStatus.APPROVED && booking.startAt <= new Date()) {
      throw AppError.conflict(
        'Booking yang sudah disetujui hanya dapat dibatalkan sebelum waktu mulai.',
        'CANCELLATION_POLICY',
      );
    }
  }

  await cancelBooking(prisma, id, user.id, note);
  sendSuccess(res, await getBookingDetail(id), 'Booking berhasil dibatalkan.');
}
