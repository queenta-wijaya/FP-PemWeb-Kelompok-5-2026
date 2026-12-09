import assert from 'node:assert/strict';
import test from 'node:test';
import { BookingStatus, Role } from '@prisma/client';
import { toErrorResponse } from '../src/middlewares/errorHandler';
import { BookingRuleError } from '../src/services/bookingService';
import { AppError } from '../src/utils/AppError';
import { buildBookingWhere, readStatusList } from '../src/utils/bookingFilters';
import { readPagination, readSort } from '../src/utils/pagination';
import {
  FieldErrors,
  parseIdParam,
  readFacilityLines,
  readInt,
  readIsoDate,
  readString,
} from '../src/utils/validation';

const admin = { id: 1, name: 'Admin', email: 'a@x', role: Role.ADMIN };
const requester = { id: 7, name: 'Mhs', email: 'm@x', role: Role.REQUESTER };

test('readString/readInt memvalidasi wajib, tipe, dan batas', () => {
  const errors = new FieldErrors();
  assert.equal(readString({ name: '  Ruang A ' }, 'name', errors, { required: true }), 'Ruang A');
  assert.equal(readString({}, 'name', errors, { required: true }), undefined);
  assert.equal(readInt({ capacity: '12' }, 'capacity', errors, { min: 1 }), 12);
  assert.equal(readInt({ n: 1.5 }, 'n', errors), undefined);
  assert.equal(readInt({ m: 0 }, 'm', errors, { min: 1 }), undefined);
  assert.deepEqual(Object.keys(errors.toJSON()).sort(), ['m', 'n', 'name']);
  assert.throws(() => errors.throwIfAny(), (error: unknown) => error instanceof AppError && error.statusCode === 422);
});

test('readIsoDate mewajibkan ISO 8601 dengan zona waktu', () => {
  const errors = new FieldErrors();
  const date = readIsoDate({ startAt: '2026-12-10T09:00:00+07:00' }, 'startAt', errors);
  assert.equal(date?.toISOString(), '2026-12-10T02:00:00.000Z');
  assert.equal(readIsoDate({ a: '2026-12-10 09:00' }, 'a', errors), undefined);
  assert.equal(readIsoDate({ b: '2026-12-10T09:00:00' }, 'b', errors), undefined);
  assert.ok(errors.has('a') && errors.has('b'));
});

test('readFacilityLines menolak facilityId ganda dan quantity < 1', () => {
  const errors = new FieldErrors();
  const lines = readFacilityLines(
    { details: [{ facilityId: 1, quantity: 2 }, { facilityId: 1, quantity: 1 }, { facilityId: 2, quantity: 0 }] },
    'details',
    errors,
  );
  assert.deepEqual(lines, [{ facilityId: 1, quantity: 2 }]);
  assert.ok(errors.has('details[1].facilityId'));
  assert.ok(errors.has('details[2].quantity'));
});

test('parseIdParam menolak ID yang bukan bilangan bulat positif', () => {
  assert.equal(parseIdParam('5'), 5);
  for (const value of ['0', '-1', 'abc', '1.5', undefined]) {
    assert.throws(() => parseIdParam(value), (error: unknown) => error instanceof AppError && error.statusCode === 400);
  }
});

test('pagination & sort memakai default dan whitelist', () => {
  const errors = new FieldErrors();
  assert.deepEqual(readPagination({}, errors), { page: 1, limit: 10, skip: 0 });
  assert.deepEqual(readPagination({ page: '3', limit: '20' }, errors), { page: 3, limit: 20, skip: 40 });
  assert.deepEqual(readSort({}, ['startAt', 'createdAt'] as const, 'createdAt', errors), {
    sortBy: 'createdAt',
    sortOrder: 'desc',
  });
  assert.equal(errors.hasAny(), false);

  readPagination({ limit: '1000' }, errors);
  readSort({ sortBy: 'password' }, ['startAt'] as const, 'startAt', errors);
  assert.ok(errors.has('limit') && errors.has('sortBy'));
});

test('filter status mendukung banyak nilai dan menolak status tidak dikenal', () => {
  const errors = new FieldErrors();
  assert.deepEqual(readStatusList({ status: 'approved,IN_USE' }, errors), [
    BookingStatus.APPROVED,
    BookingStatus.IN_USE,
  ]);
  assert.equal(readStatusList({ status: 'DONE' }, errors), undefined);
  assert.ok(errors.has('status'));
});

test('pemohon selalu dibatasi ke booking miliknya, admin boleh memfilter requesterId', () => {
  const requesterWhere = buildBookingWhere({ requesterId: '99' }, requester, new FieldErrors());
  assert.deepEqual(requesterWhere, { AND: [{ requesterId: 7 }] });

  const adminWhere = buildBookingWhere({ requesterId: '99', roomId: '2' }, admin, new FieldErrors());
  assert.deepEqual(adminWhere, { AND: [{ requesterId: 99 }, { roomId: 2 }] });

  assert.deepEqual(buildBookingWhere({}, admin, new FieldErrors()), {});
});

test('error handler memetakan error aturan bisnis ke HTTP status yang konsisten', () => {
  const conflict = toErrorResponse(new BookingRuleError('BOOKING_CONFLICT', 'bentrok'));
  assert.equal(conflict.status, 409);
  assert.deepEqual(conflict.body, { message: 'bentrok', code: 'BOOKING_CONFLICT' });

  assert.equal(toErrorResponse(new BookingRuleError('CAPACITY_EXCEEDED', 'x')).status, 422);
  assert.equal(toErrorResponse(new BookingRuleError('BOOKING_NOT_FOUND', 'x')).status, 404);
  assert.equal(toErrorResponse(new BookingRuleError('INVALID_TRANSITION', 'x')).status, 409);

  const validation = toErrorResponse(AppError.validation({ name: 'wajib' }));
  assert.deepEqual(validation, {
    status: 422,
    body: { message: 'Data yang dikirim tidak valid.', code: 'VALIDATION_ERROR', errors: { name: 'wajib' } },
  });

  const unknown = toErrorResponse(new Error('rahasia internal'));
  assert.equal(unknown.status, 500);
  assert.equal(unknown.body.message, 'Terjadi kesalahan pada server.');
});
