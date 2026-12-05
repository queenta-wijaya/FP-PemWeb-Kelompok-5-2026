import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import {
  BookingStatus,
  PrismaClient,
  Role,
} from '@prisma/client';
import {
  approveBooking,
  BookingRuleError,
  startReview,
} from '../src/services/bookingService';

const prisma = new PrismaClient();

type Fixture = {
  adminId: number;
  requesterId: number;
  roomId: number;
  facilityId: number;
  bookingId: number;
  bookingIds: number[];
  roomIds: number[];
  facilityIds: number[];
  userIds: number[];
  startAt: Date;
  endAt: Date;
};

async function createFixture(
  status: BookingStatus = BookingStatus.UNDER_REVIEW,
  participantCount = 3,
): Promise<Fixture> {
  const suffix = randomUUID();
  const fixture: Fixture = {
    adminId: 0,
    requesterId: 0,
    roomId: 0,
    facilityId: 0,
    bookingId: 0,
    bookingIds: [],
    roomIds: [],
    facilityIds: [],
    userIds: [],
    startAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
    endAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000 + 60 * 60 * 1000),
  };

  try {
    const admin = await prisma.user.create({
      data: {
        name: 'Integration Test Admin',
        email: `admin-${suffix}@example.test`,
        role: Role.ADMIN,
      },
    });
    fixture.adminId = admin.id;
    fixture.userIds.push(admin.id);

    const requester = await prisma.user.create({
      data: {
        name: 'Integration Test Requester',
        email: `requester-${suffix}@example.test`,
        role: Role.REQUESTER,
      },
    });
    fixture.requesterId = requester.id;
    fixture.userIds.push(requester.id);

    const room = await prisma.room.create({
      data: {
        name: `Integration Room ${suffix}`,
        building: 'Test Building',
        capacity: 4,
      },
    });
    fixture.roomId = room.id;
    fixture.roomIds.push(room.id);

    const facility = await prisma.facility.create({
      data: {
        name: `Integration Facility ${suffix}`,
        totalStock: 2,
      },
    });
    fixture.facilityId = facility.id;
    fixture.facilityIds.push(facility.id);

    await prisma.roomFacility.create({
      data: {
        roomId: room.id,
        facilityId: facility.id,
        quantity: 2,
      },
    });

    const booking = await prisma.booking.create({
      data: {
        requesterId: requester.id,
        roomId: room.id,
        startAt: fixture.startAt,
        endAt: fixture.endAt,
        participantCount,
        purpose: `Integration test ${suffix}`,
        status,
        details: {
          create: {
            facilityId: facility.id,
            quantity: 1,
          },
        },
      },
    });
    fixture.bookingId = booking.id;
    fixture.bookingIds.push(booking.id);

    return fixture;
  } catch (error) {
    await cleanupFixture(fixture);
    throw error;
  }
}

async function cleanupFixture(fixture: Fixture): Promise<void> {
  if (fixture.bookingIds.length > 0) {
    await prisma.booking.deleteMany({
      where: { id: { in: fixture.bookingIds } },
    });
  }
  if (fixture.roomIds.length > 0) {
    await prisma.roomFacility.deleteMany({
      where: { roomId: { in: fixture.roomIds } },
    });
    await prisma.room.deleteMany({
      where: { id: { in: fixture.roomIds } },
    });
  }
  if (fixture.facilityIds.length > 0) {
    await prisma.facility.deleteMany({
      where: { id: { in: fixture.facilityIds } },
    });
  }
  if (fixture.userIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: fixture.userIds } },
    });
  }
}

async function withFixture(
  action: (fixture: Fixture) => Promise<void>,
  status?: BookingStatus,
  participantCount?: number,
): Promise<void> {
  const fixture = await createFixture(status, participantCount);
  try {
    await action(fixture);
  } finally {
    await cleanupFixture(fixture);
  }
}

async function getBooking(fixture: Fixture) {
  return prisma.booking.findUniqueOrThrow({
    where: { id: fixture.bookingId },
    include: { logs: true },
  });
}

test('approval commits status and audit log together', async () => {
  await withFixture(async (fixture) => {
    const approved = await approveBooking(
      prisma,
      fixture.bookingId,
      fixture.adminId,
    );

    assert.equal(approved.status, BookingStatus.APPROVED);
    assert.equal(
      approved.logs.filter((log) => log.action === 'APPROVE').length,
      1,
    );
    assert.equal(approved.reviewedBy, fixture.adminId);
  });
});

test('capacity rejection leaves status and approval logs unchanged', async () => {
  await withFixture(
    async (fixture) => {
      await assert.rejects(
        () =>
          approveBooking(prisma, fixture.bookingId, fixture.adminId),
        (error: unknown) =>
          error instanceof BookingRuleError &&
          error.code === 'CAPACITY_EXCEEDED',
      );

      const booking = await getBooking(fixture);
      assert.equal(booking.status, BookingStatus.UNDER_REVIEW);
      assert.equal(
        booking.logs.filter((log) => log.action === 'APPROVE').length,
        0,
      );
    },
    BookingStatus.UNDER_REVIEW,
    5,
  );
});

test('overlapping approved booking rejects approval without partial changes', async () => {
  await withFixture(async (fixture) => {
    const conflictingBooking = await prisma.booking.create({
      data: {
        requesterId: fixture.requesterId,
        roomId: fixture.roomId,
        startAt: fixture.startAt,
        endAt: fixture.endAt,
        participantCount: 2,
        purpose: 'Conflicting integration booking',
        status: BookingStatus.APPROVED,
        reviewedBy: fixture.adminId,
      },
    });
    fixture.bookingIds.push(conflictingBooking.id);

    await assert.rejects(
      () => approveBooking(prisma, fixture.bookingId, fixture.adminId),
      (error: unknown) =>
        error instanceof BookingRuleError &&
        error.code === 'BOOKING_CONFLICT',
    );

    const booking = await getBooking(fixture);
    assert.equal(booking.status, BookingStatus.UNDER_REVIEW);
    assert.equal(
      booking.logs.filter((log) => log.action === 'APPROVE').length,
      0,
    );
  });
});

test('insufficient overlapping facility stock rejects approval without partial changes', async () => {
  await withFixture(async (fixture) => {
    const otherRoom = await prisma.room.create({
      data: {
        name: `Integration Other Room ${randomUUID()}`,
        building: 'Test Building',
        capacity: 4,
      },
    });
    fixture.roomIds.push(otherRoom.id);
    await prisma.roomFacility.create({
      data: {
        roomId: otherRoom.id,
        facilityId: fixture.facilityId,
        quantity: 2,
      },
    });

    const reservation = await prisma.booking.create({
      data: {
        requesterId: fixture.requesterId,
        roomId: otherRoom.id,
        startAt: fixture.startAt,
        endAt: fixture.endAt,
        participantCount: 2,
        purpose: 'Facility reservation integration test',
        status: BookingStatus.APPROVED,
        reviewedBy: fixture.adminId,
        details: {
          create: {
            facilityId: fixture.facilityId,
            quantity: 2,
          },
        },
      },
    });
    fixture.bookingIds.push(reservation.id);

    await assert.rejects(
      () => approveBooking(prisma, fixture.bookingId, fixture.adminId),
      (error: unknown) =>
        error instanceof BookingRuleError &&
        error.code === 'FACILITY_STOCK_UNAVAILABLE',
    );

    const booking = await getBooking(fixture);
    assert.equal(booking.status, BookingStatus.UNDER_REVIEW);
    assert.equal(
      booking.logs.filter((log) => log.action === 'APPROVE').length,
      0,
    );
  });
});

test('duplicate approval is rejected and does not create another log', async () => {
  await withFixture(async (fixture) => {
    await approveBooking(prisma, fixture.bookingId, fixture.adminId);

    await assert.rejects(
      () => approveBooking(prisma, fixture.bookingId, fixture.adminId),
      (error: unknown) =>
        error instanceof BookingRuleError &&
        error.code === 'INVALID_TRANSITION',
    );

    const booking = await getBooking(fixture);
    assert.equal(booking.status, BookingStatus.APPROVED);
    assert.equal(
      booking.logs.filter((log) => log.action === 'APPROVE').length,
      1,
    );
  });
});

test('failed audit-log insert rolls back the booking status update', async () => {
  await withFixture(
    async (fixture) => {
      await assert.rejects(() =>
        startReview(prisma, fixture.bookingId, 2_000_000_000),
      );

      const booking = await getBooking(fixture);
      assert.equal(booking.status, BookingStatus.SUBMITTED);
      assert.equal(
        booking.logs.filter((log) => log.action === 'START_REVIEW').length,
        0,
      );
    },
    BookingStatus.SUBMITTED,
  );
});

test.after(async () => {
  await prisma.$disconnect();
});
