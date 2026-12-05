import assert from 'node:assert/strict';
import test from 'node:test';
import { BookingStatus } from '@prisma/client';
import {
  assertBookingCapacity,
  assertFacilityStockAvailable,
  assertStatusTransition,
  assertValidBookingWindow,
  BookingRuleError,
} from '../src/services/bookingService';

test('allows valid booking lifecycle transitions and rejects duplicate approval', () => {
  assert.doesNotThrow(() =>
    assertStatusTransition(BookingStatus.UNDER_REVIEW, BookingStatus.APPROVED),
  );
  assert.throws(
    () =>
      assertStatusTransition(BookingStatus.APPROVED, BookingStatus.APPROVED),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'INVALID_TRANSITION',
  );
  assert.throws(
    () =>
      assertStatusTransition(BookingStatus.SUBMITTED, BookingStatus.COMPLETED),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'INVALID_TRANSITION',
  );
});

test('validates room capacity and a strictly increasing valid time window', () => {
  assert.doesNotThrow(() => assertBookingCapacity(8, 8));
  assert.throws(
    () => assertBookingCapacity(9, 8),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'CAPACITY_EXCEEDED',
  );
  assert.throws(
    () =>
      assertBookingCapacity(1.5, 8),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'CAPACITY_EXCEEDED',
  );
  assert.doesNotThrow(() =>
    assertValidBookingWindow(
      new Date('2026-12-10T09:00:00.000Z'),
      new Date('2026-12-10T10:00:00.000Z'),
    ),
  );
  assert.throws(
    () =>
      assertValidBookingWindow(
        new Date('2026-12-10T10:00:00.000Z'),
        new Date('2026-12-10T10:00:00.000Z'),
      ),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'INVALID_TIME_RANGE',
  );
});

test('counts overlapping facility reservations against total stock', () => {
  assert.doesNotThrow(() =>
    assertFacilityStockAvailable('Proyektor', 3, 1, 2),
  );
  assert.throws(
    () => assertFacilityStockAvailable('Proyektor', 3, 2, 2),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'FACILITY_STOCK_UNAVAILABLE',
  );
  assert.throws(
    () => assertFacilityStockAvailable('Kabel HDMI', 3, 0, 0),
    (error: unknown) =>
      error instanceof BookingRuleError &&
      error.code === 'FACILITY_STOCK_UNAVAILABLE',
  );
});
