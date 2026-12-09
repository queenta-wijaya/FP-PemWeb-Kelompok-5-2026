import type { Request, Response } from 'express';
import { BookingStatus, Prisma, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { currentUser } from '../middlewares/auth';
import { AppError } from '../utils/AppError';
import { readPagination, readSort, wantsPagination } from '../utils/pagination';
import { buildMeta, sendPaginated, sendSuccess } from '../utils/response';
import { roomWithFacilitiesInclude, toRoomDTO } from '../utils/selects';
import {
  asObject,
  FieldErrors,
  type FacilityLine,
  parseIdParam,
  readBoolean,
  readFacilityLines,
  readInt,
  readIsoDate,
  readString,
} from '../utils/validation';

const ROOM_SORT_FIELDS = ['name', 'building', 'capacity', 'createdAt'] as const;
const MAX_SCHEDULE_RANGE_DAYS = 92;
const DAY_MS = 24 * 60 * 60 * 1000;

async function findRoomOrThrow(id: number) {
  const room = await prisma.room.findUnique({ where: { id }, include: roomWithFacilitiesInclude });
  if (!room) throw AppError.notFound(`Ruang dengan ID ${id} tidak ditemukan.`);
  return room;
}

/** Pastikan semua facilityId ada dan quantity per ruang tidak melebihi totalStock. */
async function assertRoomFacilities(lines: FacilityLine[], errors: FieldErrors) {
  if (lines.length === 0) return;
  const facilities = await prisma.facility.findMany({
    where: { id: { in: lines.map((line) => line.facilityId) } },
    select: { id: true, name: true, totalStock: true },
  });
  const byId = new Map(facilities.map((facility) => [facility.id, facility]));

  lines.forEach((line, index) => {
    const facility = byId.get(line.facilityId);
    if (!facility) {
      errors.add(`facilities[${index}].facilityId`, `Fasilitas dengan ID ${line.facilityId} tidak ditemukan.`);
    } else if (line.quantity > facility.totalStock) {
      errors.add(
        `facilities[${index}].quantity`,
        `Jumlah "${facility.name}" di ruang tidak boleh melebihi total stok (${facility.totalStock}).`,
      );
    }
  });
}

async function assertUniqueRoomName(name: string, building: string, excludeId?: number) {
  const duplicate = await prisma.room.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      building: { equals: building, mode: 'insensitive' },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) {
    throw AppError.conflict(`Ruang "${name}" di gedung "${building}" sudah ada.`, 'DUPLICATE_ROOM');
  }
}

/**
 * GET /api/rooms
 * Query: search, building, isActive, minCapacity, sortBy, sortOrder, page, limit.
 * Tanpa page/limit → semua data (untuk dropdown). Pemohon hanya melihat ruang aktif.
 */
export async function listRooms(req: Request, res: Response) {
  const user = currentUser(req);
  const query = req.query as Record<string, unknown>;
  const errors = new FieldErrors();

  const search = readString(query, 'search', errors, { max: 100 });
  const building = readString(query, 'building', errors, { max: 100 });
  const isActiveParam = readBoolean(query, 'isActive', errors);
  const minCapacity = readInt(query, 'minCapacity', errors, { min: 1 });
  const { sortBy, sortOrder } = readSort(query, ROOM_SORT_FIELDS, 'name', errors, 'asc');
  const paginate = wantsPagination(query);
  const { page, limit, skip } = readPagination(query, errors);
  errors.throwIfAny('Parameter query tidak valid.');

  const isActive = user.role === Role.ADMIN ? isActiveParam : true;
  const where: Prisma.RoomWhereInput = {
    ...(isActive !== undefined ? { isActive } : {}),
    ...(building ? { building: { equals: building, mode: 'insensitive' } } : {}),
    ...(minCapacity ? { capacity: { gte: minCapacity } } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { building: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };
  const orderBy: Prisma.RoomOrderByWithRelationInput[] = [{ [sortBy]: sortOrder }, { id: 'asc' }];

  const [total, rooms] = await prisma.$transaction([
    prisma.room.count({ where }),
    prisma.room.findMany({
      where,
      orderBy,
      include: roomWithFacilitiesInclude,
      ...(paginate ? { skip, take: limit } : {}),
    }),
  ]);

  const meta = paginate ? buildMeta(total, page, limit) : buildMeta(total, 1, total);
  sendPaginated(res, rooms.map(toRoomDTO), meta, 'Daftar ruang berhasil diambil.');
}

/** GET /api/rooms/:id */
export async function getRoom(req: Request, res: Response) {
  const user = currentUser(req);
  const id = parseIdParam(req.params.id, 'ID ruang');
  const room = await findRoomOrThrow(id);
  if (!room.isActive && user.role !== Role.ADMIN) {
    throw AppError.notFound(`Ruang dengan ID ${id} tidak ditemukan.`);
  }
  sendSuccess(res, toRoomDTO(room), 'Detail ruang berhasil diambil.');
}

/**
 * GET /api/rooms/:id/schedule?from=&to=
 * Slot terpakai (APPROVED/IN_USE) untuk membantu pemohon memilih jadwal.
 * Tidak menampilkan data pribadi pemohon lain.
 */
export async function getRoomSchedule(req: Request, res: Response) {
  const id = parseIdParam(req.params.id, 'ID ruang');
  const query = req.query as Record<string, unknown>;
  const errors = new FieldErrors();
  const from = readIsoDate(query, 'from', errors) ?? new Date();
  const to = readIsoDate(query, 'to', errors) ?? new Date(from.getTime() + 30 * DAY_MS);
  errors.throwIfAny('Parameter query tidak valid.');

  if (to <= from) throw AppError.validation({ to: 'to harus setelah from.' });
  if (to.getTime() - from.getTime() > MAX_SCHEDULE_RANGE_DAYS * DAY_MS) {
    throw AppError.validation({ to: `Rentang maksimal ${MAX_SCHEDULE_RANGE_DAYS} hari.` });
  }

  await findRoomOrThrow(id);
  const slots = await prisma.booking.findMany({
    where: {
      roomId: id,
      status: { in: [BookingStatus.APPROVED, BookingStatus.IN_USE] },
      startAt: { lt: to },
      endAt: { gt: from },
    },
    select: { id: true, startAt: true, endAt: true, status: true },
    orderBy: { startAt: 'asc' },
  });
  sendSuccess(res, slots, 'Jadwal terpakai ruang berhasil diambil.');
}

/** POST /api/rooms (ADMIN) */
export async function createRoom(req: Request, res: Response) {
  const body = asObject(req.body);
  const errors = new FieldErrors();
  const name = readString(body, 'name', errors, { required: true, max: 100, label: 'Nama ruang' });
  const building = readString(body, 'building', errors, { required: true, max: 100, label: 'Gedung' });
  const capacity = readInt(body, 'capacity', errors, { required: true, min: 1, max: 1000, label: 'Kapasitas' });
  const isActive = readBoolean(body, 'isActive', errors);
  const facilities = readFacilityLines(body, 'facilities', errors) ?? [];
  errors.throwIfAny();
  await assertRoomFacilities(facilities, errors);
  errors.throwIfAny();
  await assertUniqueRoomName(name!, building!);

  const room = await prisma.room.create({
    data: {
      name: name!,
      building: building!,
      capacity: capacity!,
      ...(isActive !== undefined ? { isActive } : {}),
      roomFacilities: { create: facilities },
    },
    include: roomWithFacilitiesInclude,
  });
  sendSuccess(res, toRoomDTO(room), 'Ruang berhasil ditambahkan.', 201);
}

/**
 * PUT /api/rooms/:id (ADMIN)
 * Field yang dikirim saja yang diubah. Jika `facilities` dikirim,
 * daftar fasilitas ruang (RoomFacility) diganti seluruhnya.
 */
export async function updateRoom(req: Request, res: Response) {
  const id = parseIdParam(req.params.id, 'ID ruang');
  const body = asObject(req.body);
  const errors = new FieldErrors();
  const name = readString(body, 'name', errors, { min: 1, max: 100, label: 'Nama ruang' });
  const building = readString(body, 'building', errors, { min: 1, max: 100, label: 'Gedung' });
  const capacity = readInt(body, 'capacity', errors, { min: 1, max: 1000, label: 'Kapasitas' });
  const isActive = readBoolean(body, 'isActive', errors);
  const facilities = readFacilityLines(body, 'facilities', errors);
  if (name === '') errors.add('name', 'Nama ruang wajib diisi.');
  if (building === '') errors.add('building', 'Gedung wajib diisi.');
  errors.throwIfAny();
  if (facilities) await assertRoomFacilities(facilities, errors);
  errors.throwIfAny();

  const existing = await findRoomOrThrow(id);
  if (name || building) {
    await assertUniqueRoomName(name || existing.name, building || existing.building, id);
  }

  const room = await prisma.$transaction(async (tx) => {
    if (facilities) {
      await tx.roomFacility.deleteMany({ where: { roomId: id } });
      if (facilities.length > 0) {
        await tx.roomFacility.createMany({
          data: facilities.map((line) => ({ roomId: id, ...line })),
        });
      }
    }
    return tx.room.update({
      where: { id },
      data: {
        ...(name ? { name } : {}),
        ...(building ? { building } : {}),
        ...(capacity !== undefined ? { capacity } : {}),
        ...(isActive !== undefined ? { isActive } : {}),
      },
      include: roomWithFacilitiesInclude,
    });
  });
  sendSuccess(res, toRoomDTO(room), 'Ruang berhasil diperbarui.');
}

/**
 * DELETE /api/rooms/:id (ADMIN)
 * Ruang yang sudah punya riwayat booking tidak boleh dihapus agar riwayat
 * tetap utuh; gunakan PUT { isActive: false } untuk menonaktifkan.
 */
export async function deleteRoom(req: Request, res: Response) {
  const id = parseIdParam(req.params.id, 'ID ruang');
  await findRoomOrThrow(id);
  const bookingCount = await prisma.booking.count({ where: { roomId: id } });
  if (bookingCount > 0) {
    throw AppError.conflict(
      `Ruang memiliki ${bookingCount} riwayat booking sehingga tidak dapat dihapus. Nonaktifkan ruang sebagai gantinya.`,
      'ROOM_IN_USE',
    );
  }
  await prisma.room.delete({ where: { id } });
  sendSuccess(res, { id }, 'Ruang berhasil dihapus.');
}
