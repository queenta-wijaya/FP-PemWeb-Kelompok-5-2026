/**
 * Pengujian API end-to-end (Express + PostgreSQL).
 * Membutuhkan DATABASE_URL yang sudah dimigrasi. Data uji dibuat dengan
 * nama unik dan dihapus kembali setelah pengujian selesai.
 *
 * Jalankan: npm run test:api
 */
import 'dotenv/config';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { BookingStatus, Role } from '@prisma/client';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const suffix = randomUUID().slice(0, 8);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// Jadwal jauh di masa depan + offset acak agar tidak bertabrakan dengan data lain.
const base = new Date(Date.now() + 200 * DAY + Math.floor(Math.random() * 100) * DAY);
base.setUTCMinutes(0, 0, 0);
const at = (hours: number) => new Date(base.getTime() + hours * HOUR).toISOString();

let server: Server;
let baseUrl = '';
const ids = {
  admin: 0,
  requester: 0,
  otherRequester: 0,
  roomA: 0,
  roomB: 0,
  facility: 0,
  extraFacility: 0,
};

async function api(method: string, path: string, userId?: number, body?: unknown) {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(userId ? { 'X-User-Id': String(userId) } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const json = (await response.json()) as any;
  return { status: response.status, json };
}

async function createSubmittedAndReviewed(payload: Record<string, unknown>) {
  const created = await api('POST', '/bookings', ids.requester, { ...payload, submit: true });
  assert.equal(created.status, 201, JSON.stringify(created.json));
  const reviewed = await api('POST', `/bookings/${created.json.data.id}/review`, ids.admin);
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.json.data.status, BookingStatus.UNDER_REVIEW);
  return created.json.data.id as number;
}

before(async () => {
  const [admin, requester, other] = await Promise.all([
    prisma.user.create({ data: { name: 'API Admin', email: `api-admin-${suffix}@test.local`, role: Role.ADMIN } }),
    prisma.user.create({ data: { name: 'API Pemohon', email: `api-req-${suffix}@test.local` } }),
    prisma.user.create({ data: { name: 'API Pemohon Lain', email: `api-req2-${suffix}@test.local` } }),
  ]);
  ids.admin = admin.id;
  ids.requester = requester.id;
  ids.otherRequester = other.id;

  server = createApp().listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  const userIds = [ids.admin, ids.requester, ids.otherRequester];
  await prisma.bookingLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.booking.deleteMany({ where: { requesterId: { in: userIds } } });
  await prisma.room.deleteMany({ where: { id: { in: [ids.roomA, ids.roomB] } } });
  await prisma.facility.deleteMany({ where: { id: { in: [ids.facility, ids.extraFacility] } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
  await new Promise((resolve) => server.close(resolve));
  await prisma.$disconnect();
});

describe('autentikasi & hak akses', () => {
  test('tanpa header X-User-Id ditolak 401', async () => {
    const res = await api('GET', '/bookings');
    assert.equal(res.status, 401);
    assert.equal(res.json.code, 'UNAUTHORIZED');
  });

  test('login demo dengan email mengembalikan user', async () => {
    const res = await api('POST', '/auth/login', undefined, { email: `API-ADMIN-${suffix}@test.local` });
    assert.equal(res.status, 200);
    assert.equal(res.json.data.user.id, ids.admin);
  });

  test('pemohon tidak boleh membuat ruang (403)', async () => {
    const res = await api('POST', '/rooms', ids.requester, { name: 'X', building: 'Y', capacity: 2 });
    assert.equal(res.status, 403);
  });
});

describe('master data ruang & fasilitas', () => {
  test('admin membuat fasilitas dan ruang dengan relasi RoomFacility', async () => {
    const facility = await api('POST', '/facilities', ids.admin, {
      name: `Proyektor Uji ${suffix}`,
      description: 'Untuk pengujian API',
      totalStock: 1,
    });
    assert.equal(facility.status, 201);
    ids.facility = facility.json.data.id;

    const extra = await api('POST', '/facilities', ids.admin, { name: `Spidol Uji ${suffix}`, totalStock: 5 });
    ids.extraFacility = extra.json.data.id;

    const duplicate = await api('POST', '/facilities', ids.admin, { name: `proyektor uji ${suffix}`, totalStock: 1 });
    assert.equal(duplicate.status, 409);

    const invalid = await api('POST', '/rooms', ids.admin, {
      name: '',
      building: 'Gedung Uji',
      capacity: 0,
      facilities: [{ facilityId: ids.facility, quantity: 9 }],
    });
    assert.equal(invalid.status, 422);
    assert.ok(invalid.json.errors.name);
    assert.ok(invalid.json.errors.capacity);

    for (const name of ['A', 'B']) {
      const room = await api('POST', '/rooms', ids.admin, {
        name: `Ruang Uji ${name} ${suffix}`,
        building: `Gedung Uji ${suffix}`,
        capacity: 4,
        facilities: [{ facilityId: ids.facility, quantity: 1 }],
      });
      assert.equal(room.status, 201, JSON.stringify(room.json));
      assert.equal(room.json.data.facilities.length, 1);
      if (name === 'A') ids.roomA = room.json.data.id;
      else ids.roomB = room.json.data.id;
    }
  });

  test('dropdown fasilitas per ruang memuat roomQuantity', async () => {
    const res = await api('GET', `/facilities?roomId=${ids.roomA}`, ids.requester);
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.json.data.map((item: { id: number; roomQuantity: number }) => [item.id, item.roomQuantity]),
      [[ids.facility, 1]],
    );
  });

  test('ruang nonaktif tidak muncul untuk pemohon, tetap terlihat oleh admin', async () => {
    await api('PUT', `/rooms/${ids.roomB}`, ids.admin, { isActive: false });
    const forRequester = await api('GET', `/rooms?search=${suffix}`, ids.requester);
    assert.deepEqual(forRequester.json.data.map((room: { id: number }) => room.id), [ids.roomA]);
    const forAdmin = await api('GET', `/rooms?search=${suffix}&page=1&limit=1&sortBy=name&sortOrder=desc`, ids.admin);
    assert.equal(forAdmin.json.meta.total, 2);
    assert.equal(forAdmin.json.data.length, 1);
    assert.equal(forAdmin.json.data[0].id, ids.roomB);
    await api('PUT', `/rooms/${ids.roomB}`, ids.admin, { isActive: true });
  });
});

describe('alur booking', () => {
  let approvedId = 0;

  test('positive: buat → ajukan → review → setujui, log tercatat', async () => {
    approvedId = await createSubmittedAndReviewed({
      roomId: ids.roomA,
      startAt: at(1),
      endAt: at(3),
      participantCount: 4,
      purpose: 'Diskusi kelompok pengujian',
      details: [{ facilityId: ids.facility, quantity: 1 }],
    });
    const approved = await api('POST', `/bookings/${approvedId}/approve`, ids.admin, { note: 'OK' });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    assert.equal(approved.json.data.status, BookingStatus.APPROVED);
    assert.equal(approved.json.data.reviewedBy, ids.admin);
    assert.deepEqual(
      approved.json.data.logs.map((log: { action: string }) => log.action),
      ['CREATE', 'SUBMIT', 'START_REVIEW', 'APPROVE'],
    );
  });

  test('negative: approval ganda ditolak dan log tidak bertambah', async () => {
    const second = await api('POST', `/bookings/${approvedId}/approve`, ids.admin);
    assert.equal(second.status, 409);
    assert.equal(second.json.code, 'INVALID_TRANSITION');
    const logCount = await prisma.bookingLog.count({ where: { bookingId: approvedId, action: 'APPROVE' } });
    assert.equal(logCount, 1);
  });

  test('negative: kapasitas terlampaui ditolak saat pengajuan (422)', async () => {
    const res = await api('POST', '/bookings', ids.requester, {
      roomId: ids.roomA,
      startAt: at(10),
      endAt: at(11),
      participantCount: 5,
      purpose: 'Terlalu banyak peserta',
    });
    assert.equal(res.status, 422);
    assert.ok(res.json.errors.participantCount);
  });

  test('negative: waktu selesai <= waktu mulai dan format tanggal salah', async () => {
    const res = await api('POST', '/bookings', ids.requester, {
      roomId: ids.roomA,
      startAt: at(5),
      endAt: at(5),
      participantCount: 2,
      purpose: 'Waktu tidak valid',
    });
    assert.equal(res.status, 422);
    assert.ok(res.json.errors.endAt);

    const badFormat = await api('POST', '/bookings', ids.requester, {
      roomId: ids.roomA,
      startAt: '10-12-2026 09:00',
      endAt: at(5),
      participantCount: 2,
      purpose: 'Format tanggal',
    });
    assert.equal(badFormat.status, 422);
    assert.ok(badFormat.json.errors.startAt);
  });

  test('negative: jadwal bentrok → approval ditolak, status tetap UNDER_REVIEW', async () => {
    const id = await createSubmittedAndReviewed({
      roomId: ids.roomA,
      startAt: at(2),
      endAt: at(4),
      participantCount: 2,
      purpose: 'Booking yang bentrok',
    });
    const res = await api('POST', `/bookings/${id}/approve`, ids.admin);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'BOOKING_CONFLICT');
    const detail = await api('GET', `/bookings/${id}`, ids.admin);
    assert.equal(detail.json.data.status, BookingStatus.UNDER_REVIEW);
  });

  test('negative: stok fasilitas tidak cukup → rollback penuh tanpa log APPROVE', async () => {
    const id = await createSubmittedAndReviewed({
      roomId: ids.roomB,
      startAt: at(2),
      endAt: at(3),
      participantCount: 2,
      purpose: 'Butuh proyektor yang sudah terpakai',
      details: [{ facilityId: ids.facility, quantity: 1 }],
    });
    const res = await api('POST', `/bookings/${id}/approve`, ids.admin);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'FACILITY_STOCK_UNAVAILABLE');
    const booking = await prisma.booking.findUniqueOrThrow({ where: { id } });
    assert.equal(booking.status, BookingStatus.UNDER_REVIEW);
    assert.equal(booking.reviewedBy, null);
    assert.equal(await prisma.bookingLog.count({ where: { bookingId: id, action: 'APPROVE' } }), 0);

    const rejected = await api('POST', `/bookings/${id}/reject`, ids.admin, { reason: 'Stok proyektor habis.' });
    assert.equal(rejected.status, 200);
    assert.equal(rejected.json.data.rejectionReason, 'Stok proyektor habis.');
  });

  test('negative: transisi ilegal (complete saat SUBMITTED) ditolak', async () => {
    const created = await api('POST', '/bookings', ids.requester, {
      roomId: ids.roomB,
      startAt: at(30),
      endAt: at(31),
      participantCount: 1,
      purpose: 'Transisi ilegal',
      submit: true,
    });
    assert.equal(created.json.data.status, BookingStatus.SUBMITTED);
    const res = await api('POST', `/bookings/${created.json.data.id}/complete`, ids.admin);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'INVALID_TRANSITION');
  });

  test('reject tanpa alasan ditolak 422', async () => {
    const id = await createSubmittedAndReviewed({
      roomId: ids.roomB,
      startAt: at(40),
      endAt: at(41),
      participantCount: 1,
      purpose: 'Tanpa alasan tolak',
    });
    const res = await api('POST', `/bookings/${id}/reject`, ids.admin, {});
    assert.equal(res.status, 422);
    assert.ok(res.json.errors.reason);
  });

  test('draf bisa diubah & dihapus pemilik; tidak bisa diakses pemohon lain', async () => {
    const draft = await api('POST', '/bookings', ids.requester, {
      roomId: ids.roomB,
      startAt: at(50),
      endAt: at(51),
      participantCount: 1,
      purpose: 'Draf awal',
    });
    assert.equal(draft.json.data.status, BookingStatus.DRAFT);
    const id = draft.json.data.id;

    const forbidden = await api('GET', `/bookings/${id}`, ids.otherRequester);
    assert.equal(forbidden.status, 403);

    const updated = await api('PUT', `/bookings/${id}`, ids.requester, {
      purpose: 'Draf diperbarui',
      details: [{ facilityId: ids.facility, quantity: 1 }],
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.json.data.purpose, 'Draf diperbarui');
    assert.equal(updated.json.data.details.length, 1);

    const removed = await api('DELETE', `/bookings/${id}`, ids.requester);
    assert.equal(removed.status, 200);
    assert.equal(await prisma.booking.count({ where: { id } }), 0);
  });

  test('pembatalan: pemohon membatalkan booking APPROVED sebelum waktu mulai', async () => {
    const id = await createSubmittedAndReviewed({
      roomId: ids.roomB,
      startAt: at(60),
      endAt: at(61),
      participantCount: 1,
      purpose: 'Akan dibatalkan',
    });
    await api('POST', `/bookings/${id}/approve`, ids.admin);
    const cancelled = await api('POST', `/bookings/${id}/cancel`, ids.requester, { note: 'Tidak jadi' });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.json.data.status, BookingStatus.CANCELLED);

    const again = await api('POST', `/bookings/${id}/cancel`, ids.requester);
    assert.equal(again.status, 409);
  });

  test('start & complete oleh admin', async () => {
    const started = await api('POST', `/bookings/${approvedId}/start`, ids.admin);
    assert.equal(started.json.data.status, BookingStatus.IN_USE);
    const completed = await api('POST', `/bookings/${approvedId}/complete`, ids.admin, { note: 'Selesai' });
    assert.equal(completed.json.data.status, BookingStatus.COMPLETED);
  });
});

describe('daftar booking & dashboard', () => {
  test('search, filter, sort, pagination dan validasi query', async () => {
    const page1 = await api(
      'GET',
      `/bookings?roomId=${ids.roomB}&page=1&limit=2&sortBy=startAt&sortOrder=asc`,
      ids.admin,
    );
    assert.equal(page1.status, 200);
    assert.equal(page1.json.data.length, 2);
    assert.equal(page1.json.meta.limit, 2);
    assert.ok(page1.json.meta.total >= 4);
    assert.equal(page1.json.meta.totalPages, Math.ceil(page1.json.meta.total / 2));
    const starts = page1.json.data.map((b: { startAt: string }) => b.startAt);
    assert.deepEqual(starts, [...starts].sort());

    const filtered = await api('GET', `/bookings?status=REJECTED,CANCELLED&search=${suffix}`, ids.admin);
    assert.equal(filtered.status, 200);
    // suffix ada di nama ruang uji → 1 REJECTED + 1 CANCELLED dari pengujian di atas
    assert.equal(filtered.json.meta.total, 2);
    assert.ok(
      filtered.json.data.every((b: { status: string }) => ['REJECTED', 'CANCELLED'].includes(b.status)),
    );

    const byRoomName = await api('GET', `/bookings?search=Ruang Uji B ${suffix}&status=REJECTED`, ids.admin);
    assert.equal(byRoomName.json.meta.total, 1);

    const invalid = await api('GET', '/bookings?status=UNKNOWN&sortBy=password&limit=500', ids.admin);
    assert.equal(invalid.status, 422);
    assert.ok(invalid.json.errors.status && invalid.json.errors.sortBy && invalid.json.errors.limit);

    const own = await api('GET', `/bookings?limit=100&requesterId=${ids.requester}`, ids.otherRequester);
    assert.equal(own.json.meta.total, 0);
  });

  test('dashboard cocok dengan total seluruh data list (bukan hanya halaman 1)', async () => {
    for (const roomId of [ids.roomA, ids.roomB]) {
      const list = await api('GET', `/bookings?roomId=${roomId}&limit=1`, ids.admin);
      const summary = await api('GET', `/dashboard/summary?roomId=${roomId}`, ids.admin);
      assert.equal(summary.status, 200);
      assert.equal(summary.json.data.totalBookings, list.json.meta.total);
      assert.equal(summary.json.data.byRoom.length, 1);
      assert.equal(summary.json.data.byRoom[0].totalBookings, list.json.meta.total);

      for (const [status, count] of Object.entries(summary.json.data.byStatus)) {
        const perStatus = await api('GET', `/bookings?roomId=${roomId}&status=${status}&limit=1`, ids.admin);
        assert.equal(perStatus.json.meta.total, count, `status ${status}`);
      }
    }
  });

  test('opsi status dropdown diambil dari backend', async () => {
    const res = await api('GET', '/meta/booking-statuses');
    assert.equal(res.status, 200);
    assert.equal(res.json.data.length, 8);
    assert.deepEqual(res.json.data[0], { value: 'DRAFT', label: 'Draf' });
  });

  test('fasilitas yang sudah dipakai booking tidak bisa dihapus (409)', async () => {
    const res = await api('DELETE', `/facilities/${ids.facility}`, ids.admin);
    assert.equal(res.status, 409);
    assert.equal(res.json.code, 'FACILITY_IN_USE');
  });
});
