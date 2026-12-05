import { BookingStatus, Prisma, PrismaClient } from '@prisma/client';

type DatabaseClient = PrismaClient;
type TransactionClient = Prisma.TransactionClient;
type BookingWithDetails = Prisma.BookingGetPayload<{
  include: { room: true; details: true };
}>;

const activeBookingStatuses: BookingStatus[] = [
  BookingStatus.APPROVED,
  BookingStatus.IN_USE,
];

export type BookingRuleErrorCode =
  | 'BOOKING_NOT_FOUND'
  | 'INVALID_TRANSITION'
  | 'INVALID_TIME_RANGE'
  | 'CAPACITY_EXCEEDED'
  | 'ROOM_INACTIVE'
  | 'BOOKING_CONFLICT'
  | 'FACILITY_UNAVAILABLE'
  | 'FACILITY_NOT_IN_ROOM'
  | 'FACILITY_STOCK_UNAVAILABLE'
  | 'REJECTION_REASON_REQUIRED'
  | 'BOOKING_CHANGED';

export class BookingRuleError extends Error {
  constructor(
    public readonly code: BookingRuleErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BookingRuleError';
  }
}

export function assertStatusTransition(
  current: BookingStatus,
  next: BookingStatus,
): void {
  const allowedTransitions: Partial<Record<BookingStatus, BookingStatus[]>> = {
    [BookingStatus.DRAFT]: [BookingStatus.SUBMITTED, BookingStatus.CANCELLED],
    [BookingStatus.SUBMITTED]: [
      BookingStatus.UNDER_REVIEW,
      BookingStatus.CANCELLED,
    ],
    [BookingStatus.UNDER_REVIEW]: [
      BookingStatus.APPROVED,
      BookingStatus.REJECTED,
      BookingStatus.CANCELLED,
    ],
    [BookingStatus.APPROVED]: [
      BookingStatus.IN_USE,
      BookingStatus.CANCELLED,
    ],
    [BookingStatus.IN_USE]: [BookingStatus.COMPLETED],
  };

  if (!allowedTransitions[current]?.includes(next)) {
    throw new BookingRuleError(
      'INVALID_TRANSITION',
      `Booking tidak dapat berpindah dari ${current} ke ${next}.`,
    );
  }
}

export function assertValidBookingWindow(startAt: Date, endAt: Date): void {
  if (
    Number.isNaN(startAt.getTime()) ||
    Number.isNaN(endAt.getTime()) ||
    endAt <= startAt
  ) {
    throw new BookingRuleError(
      'INVALID_TIME_RANGE',
      'Waktu selesai harus setelah waktu mulai yang valid.',
    );
  }
}

export function assertBookingCapacity(
  participantCount: number,
  capacity: number,
): void {
  if (
    !Number.isInteger(participantCount) ||
    participantCount < 1 ||
    participantCount > capacity
  ) {
    throw new BookingRuleError(
      'CAPACITY_EXCEEDED',
      `Jumlah peserta harus antara 1 dan kapasitas ruang (${capacity}).`,
    );
  }
}

export function assertFacilityStockAvailable(
  facilityName: string,
  totalStock: number,
  overlappingReservedQuantity: number,
  requestedQuantity: number,
): void {
  if (
    !Number.isInteger(requestedQuantity) ||
    requestedQuantity < 1 ||
    totalStock - overlappingReservedQuantity < requestedQuantity
  ) {
    throw new BookingRuleError(
      'FACILITY_STOCK_UNAVAILABLE',
      `Stok fasilitas "${facilityName}" tidak mencukupi pada rentang waktu tersebut.`,
    );
  }
}

async function lockBookingAndResources(
  transaction: TransactionClient,
  bookingId: number,
): Promise<BookingWithDetails> {
  const lockedBookings = await transaction.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Booking" WHERE "id" = ${bookingId} FOR UPDATE
  `;

  if (lockedBookings.length === 0) {
    throw new BookingRuleError(
      'BOOKING_NOT_FOUND',
      `Booking dengan ID ${bookingId} tidak ditemukan.`,
    );
  }

  const booking = await transaction.booking.findUnique({
    where: { id: bookingId },
    include: { room: true, details: true },
  });

  if (!booking) {
    throw new BookingRuleError(
      'BOOKING_NOT_FOUND',
      `Booking dengan ID ${bookingId} tidak ditemukan.`,
    );
  }

  await transaction.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Room" WHERE "id" = ${booking.roomId} FOR UPDATE
  `;

  const facilityIds = booking.details.map((detail) => detail.facilityId);
  if (facilityIds.length > 0) {
    await transaction.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "Facility"
      WHERE "id" IN (${Prisma.join(facilityIds)})
      ORDER BY "id"
      FOR UPDATE
    `;
  }

  return booking;
}

async function withLockedBooking<T>(
  database: DatabaseClient,
  bookingId: number,
  action: (
    transaction: TransactionClient,
    booking: BookingWithDetails,
  ) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await database.$transaction(
        async (transaction) => {
          const booking = await lockBookingAndResources(transaction, bookingId);
          return action(transaction, booking);
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      const isSerializationConflict =
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2034';

      if (!isSerializationConflict || attempt === 2) throw error;
    }
  }

  throw new Error('Booking transaction ended without a result.');
}

async function changeStatus(
  transaction: TransactionClient,
  booking: BookingWithDetails,
  actorId: number,
  nextStatus: BookingStatus,
  action: string,
  note?: string,
  rejectionReason?: string,
) {
  assertStatusTransition(booking.status, nextStatus);

  const result = await transaction.booking.updateMany({
    where: { id: booking.id, status: booking.status },
    data: {
      status: nextStatus,
      ...(nextStatus === BookingStatus.APPROVED ||
      nextStatus === BookingStatus.REJECTED
        ? { reviewedBy: actorId }
        : {}),
      ...(nextStatus === BookingStatus.REJECTED ? { rejectionReason } : {}),
    },
  });

  if (result.count !== 1) {
    throw new BookingRuleError(
      'BOOKING_CHANGED',
      'Status booking telah berubah; muat ulang data dan coba kembali.',
    );
  }

  await transaction.bookingLog.create({
    data: {
      bookingId: booking.id,
      actorId,
      action,
      oldStatus: booking.status,
      newStatus: nextStatus,
      note: note ?? null,
    },
  });

  return transaction.booking.findUniqueOrThrow({
    where: { id: booking.id },
    include: { room: true, details: true, logs: true },
  });
}

async function validateApproval(
  transaction: TransactionClient,
  booking: BookingWithDetails,
): Promise<void> {
  assertValidBookingWindow(booking.startAt, booking.endAt);

  if (!booking.room.isActive) {
    throw new BookingRuleError(
      'ROOM_INACTIVE',
      'Ruang tidak aktif dan tidak dapat disetujui.',
    );
  }
  assertBookingCapacity(booking.participantCount, booking.room.capacity);

  const conflictingBooking = await transaction.booking.findFirst({
    where: {
      id: { not: booking.id },
      roomId: booking.roomId,
      status: { in: activeBookingStatuses },
      startAt: { lt: booking.endAt },
      endAt: { gt: booking.startAt },
    },
    select: { id: true },
  });

  if (conflictingBooking) {
    throw new BookingRuleError(
      'BOOKING_CONFLICT',
      'Ruang sudah memiliki booking aktif pada rentang waktu tersebut.',
    );
  }

  if (booking.details.length === 0) return;

  const facilityIds = booking.details.map((detail) => detail.facilityId);
  const [facilities, roomFacilities, overlappingDetails] = await Promise.all([
    transaction.facility.findMany({
      where: { id: { in: facilityIds } },
      select: { id: true, name: true, totalStock: true, isActive: true },
    }),
    transaction.roomFacility.findMany({
      where: { roomId: booking.roomId, facilityId: { in: facilityIds } },
      select: { facilityId: true, quantity: true },
    }),
    transaction.bookingDetail.findMany({
      where: {
        facilityId: { in: facilityIds },
        bookingId: { not: booking.id },
        booking: {
          status: { in: activeBookingStatuses },
          startAt: { lt: booking.endAt },
          endAt: { gt: booking.startAt },
        },
      },
      select: { facilityId: true, quantity: true },
    }),
  ]);
  const facilityById = new Map(facilities.map((facility) => [facility.id, facility]));
  const roomFacilityById = new Map(
    roomFacilities.map((roomFacility) => [
      roomFacility.facilityId,
      roomFacility.quantity,
    ]),
  );
  const reservedByFacilityId = new Map<number, number>();

  for (const detail of overlappingDetails) {
    reservedByFacilityId.set(
      detail.facilityId,
      (reservedByFacilityId.get(detail.facilityId) ?? 0) + detail.quantity,
    );
  }

  for (const detail of booking.details) {
    const facility = facilityById.get(detail.facilityId);
    if (!facility || !facility.isActive) {
      throw new BookingRuleError(
        'FACILITY_UNAVAILABLE',
        'Salah satu fasilitas booking tidak aktif atau tidak ditemukan.',
      );
    }

    const roomQuantity = roomFacilityById.get(detail.facilityId);
    if (roomQuantity === undefined || detail.quantity > roomQuantity) {
      throw new BookingRuleError(
        'FACILITY_NOT_IN_ROOM',
        `Fasilitas "${facility.name}" tidak tersedia dalam jumlah yang diminta di ruang ini.`,
      );
    }

    assertFacilityStockAvailable(
      facility.name,
      facility.totalStock,
      reservedByFacilityId.get(detail.facilityId) ?? 0,
      detail.quantity,
    );
  }
}

export function submitBooking(
  database: DatabaseClient,
  bookingId: number,
  requesterId: number,
) {
  return withLockedBooking(database, bookingId, async (transaction, booking) => {
    if (booking.requesterId !== requesterId) {
      throw new BookingRuleError(
        'INVALID_TRANSITION',
        'Hanya pemohon booking yang dapat mengajukannya.',
      );
    }
    return changeStatus(
      transaction,
      booking,
      requesterId,
      BookingStatus.SUBMITTED,
      'SUBMIT',
    );
  });
}

export function startReview(
  database: DatabaseClient,
  bookingId: number,
  adminId: number,
) {
  return withLockedBooking(database, bookingId, (transaction, booking) =>
    changeStatus(
      transaction,
      booking,
      adminId,
      BookingStatus.UNDER_REVIEW,
      'START_REVIEW',
    ),
  );
}

export function approveBooking(
  database: DatabaseClient,
  bookingId: number,
  adminId: number,
  note?: string,
) {
  return withLockedBooking(database, bookingId, async (transaction, booking) => {
    assertStatusTransition(booking.status, BookingStatus.APPROVED);
    await validateApproval(transaction, booking);
    return changeStatus(
      transaction,
      booking,
      adminId,
      BookingStatus.APPROVED,
      'APPROVE',
      note,
    );
  });
}

export function rejectBooking(
  database: DatabaseClient,
  bookingId: number,
  adminId: number,
  reason: string,
) {
  const normalizedReason = reason.trim();
  if (!normalizedReason) {
    throw new BookingRuleError(
      'REJECTION_REASON_REQUIRED',
      'Alasan penolakan wajib diisi.',
    );
  }

  return withLockedBooking(database, bookingId, (transaction, booking) =>
    changeStatus(
      transaction,
      booking,
      adminId,
      BookingStatus.REJECTED,
      'REJECT',
      normalizedReason,
      normalizedReason,
    ),
  );
}

export function startBooking(
  database: DatabaseClient,
  bookingId: number,
  adminId: number,
) {
  return withLockedBooking(database, bookingId, (transaction, booking) =>
    changeStatus(
      transaction,
      booking,
      adminId,
      BookingStatus.IN_USE,
      'START',
    ),
  );
}

export function completeBooking(
  database: DatabaseClient,
  bookingId: number,
  adminId: number,
  note?: string,
) {
  return withLockedBooking(database, bookingId, (transaction, booking) =>
    changeStatus(
      transaction,
      booking,
      adminId,
      BookingStatus.COMPLETED,
      'COMPLETE',
      note,
    ),
  );
}

export function cancelBooking(
  database: DatabaseClient,
  bookingId: number,
  actorId: number,
  note?: string,
) {
  return withLockedBooking(database, bookingId, (transaction, booking) =>
    changeStatus(
      transaction,
      booking,
      actorId,
      BookingStatus.CANCELLED,
      'CANCEL',
      note,
    ),
  );
}
