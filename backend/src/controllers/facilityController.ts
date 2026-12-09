import type { Request, Response } from 'express';
import { Prisma, Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { currentUser } from '../middlewares/auth';
import { AppError } from '../utils/AppError';
import { readPagination, readSort, wantsPagination } from '../utils/pagination';
import { buildMeta, sendPaginated, sendSuccess } from '../utils/response';
import {
  asObject,
  FieldErrors,
  parseIdParam,
  readBoolean,
  readInt,
  readString,
} from '../utils/validation';

const FACILITY_SORT_FIELDS = ['name', 'totalStock', 'createdAt'] as const;

async function findFacilityOrThrow(id: number) {
  const facility = await prisma.facility.findUnique({ where: { id } });
  if (!facility) throw AppError.notFound(`Fasilitas dengan ID ${id} tidak ditemukan.`);
  return facility;
}

async function assertUniqueFacilityName(name: string, excludeId?: number) {
  const duplicate = await prisma.facility.findFirst({
    where: {
      name: { equals: name, mode: 'insensitive' },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  if (duplicate) throw AppError.conflict(`Fasilitas "${name}" sudah ada.`, 'DUPLICATE_FACILITY');
}

/**
 * GET /api/facilities
 * Query: search, isActive, roomId, sortBy, sortOrder, page, limit.
 * Dengan ?roomId= hanya fasilitas yang tersedia di ruang tersebut yang
 * dikembalikan, beserta `roomQuantity` (untuk dropdown form booking).
 */
export async function listFacilities(req: Request, res: Response) {
  const user = currentUser(req);
  const query = req.query as Record<string, unknown>;
  const errors = new FieldErrors();
  const search = readString(query, 'search', errors, { max: 100 });
  const isActiveParam = readBoolean(query, 'isActive', errors);
  const roomId = readInt(query, 'roomId', errors, { min: 1 });
  const { sortBy, sortOrder } = readSort(query, FACILITY_SORT_FIELDS, 'name', errors, 'asc');
  const paginate = wantsPagination(query);
  const { page, limit, skip } = readPagination(query, errors);
  errors.throwIfAny('Parameter query tidak valid.');

  const isActive = user.role === Role.ADMIN ? isActiveParam : true;
  const where: Prisma.FacilityWhereInput = {
    ...(isActive !== undefined ? { isActive } : {}),
    ...(roomId ? { roomFacilities: { some: { roomId } } } : {}),
    ...(search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' } },
            { description: { contains: search, mode: 'insensitive' } },
          ],
        }
      : {}),
  };

  const [total, facilities] = await prisma.$transaction([
    prisma.facility.count({ where }),
    prisma.facility.findMany({
      where,
      orderBy: [{ [sortBy]: sortOrder }, { id: 'asc' }],
      include: roomId
        ? { roomFacilities: { where: { roomId }, select: { quantity: true } } }
        : undefined,
      ...(paginate ? { skip, take: limit } : {}),
    }),
  ]);

  const data = facilities.map((facility) => {
    const { roomFacilities, ...rest } = facility as typeof facility & {
      roomFacilities?: { quantity: number }[];
    };
    return roomFacilities ? { ...rest, roomQuantity: roomFacilities[0]?.quantity ?? 0 } : rest;
  });
  const meta = paginate ? buildMeta(total, page, limit) : buildMeta(total, 1, total);
  sendPaginated(res, data, meta, 'Daftar fasilitas berhasil diambil.');
}

/** GET /api/facilities/:id */
export async function getFacility(req: Request, res: Response) {
  const id = parseIdParam(req.params.id, 'ID fasilitas');
  const facility = await prisma.facility.findUnique({
    where: { id },
    include: {
      roomFacilities: {
        include: { room: { select: { id: true, name: true, building: true, isActive: true } } },
        orderBy: { roomId: 'asc' },
      },
    },
  });
  if (!facility) throw AppError.notFound(`Fasilitas dengan ID ${id} tidak ditemukan.`);
  const { roomFacilities, ...rest } = facility;
  sendSuccess(
    res,
    { ...rest, rooms: roomFacilities.map((item) => ({ ...item.room, quantity: item.quantity })) },
    'Detail fasilitas berhasil diambil.',
  );
}

/** POST /api/facilities (ADMIN) */
export async function createFacility(req: Request, res: Response) {
  const body = asObject(req.body);
  const errors = new FieldErrors();
  const name = readString(body, 'name', errors, { required: true, max: 100, label: 'Nama fasilitas' });
  const description = readString(body, 'description', errors, { max: 500, nullable: true, label: 'Deskripsi' });
  const totalStock = readInt(body, 'totalStock', errors, { required: true, min: 0, max: 100000, label: 'Total stok' });
  const isActive = readBoolean(body, 'isActive', errors);
  errors.throwIfAny();
  await assertUniqueFacilityName(name!);

  const facility = await prisma.facility.create({
    data: {
      name: name!,
      description: description ?? null,
      totalStock: totalStock!,
      ...(isActive !== undefined ? { isActive } : {}),
    },
  });
  sendSuccess(res, facility, 'Fasilitas berhasil ditambahkan.', 201);
}

/** PUT /api/facilities/:id (ADMIN) — field yang dikirim saja yang diubah. */
export async function updateFacility(req: Request, res: Response) {
  const id = parseIdParam(req.params.id, 'ID fasilitas');
  const body = asObject(req.body);
  const errors = new FieldErrors();
  const name = readString(body, 'name', errors, { max: 100, label: 'Nama fasilitas' });
  const description = readString(body, 'description', errors, { max: 500, nullable: true, label: 'Deskripsi' });
  const totalStock = readInt(body, 'totalStock', errors, { min: 0, max: 100000, label: 'Total stok' });
  const isActive = readBoolean(body, 'isActive', errors);
  if (name === '') errors.add('name', 'Nama fasilitas wajib diisi.');
  errors.throwIfAny();

  await findFacilityOrThrow(id);
  if (name) await assertUniqueFacilityName(name, id);

  if (totalStock !== undefined) {
    // Jumlah fasilitas yang dialokasikan ke satu ruang tidak boleh melebihi stok total.
    const overAllocated = await prisma.roomFacility.findFirst({
      where: { facilityId: id, quantity: { gt: totalStock } },
      include: { room: { select: { name: true } } },
    });
    if (overAllocated) {
      throw AppError.validation({
        totalStock: `Total stok tidak boleh lebih kecil dari jumlah di ruang "${overAllocated.room.name}" (${overAllocated.quantity}).`,
      });
    }
  }

  const facility = await prisma.facility.update({
    where: { id },
    data: {
      ...(name ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      ...(totalStock !== undefined ? { totalStock } : {}),
      ...(isActive !== undefined ? { isActive } : {}),
    },
  });
  sendSuccess(res, facility, 'Fasilitas berhasil diperbarui.');
}

/**
 * DELETE /api/facilities/:id (ADMIN)
 * Ditolak jika fasilitas sudah pernah dipakai di booking (riwayat harus utuh).
 * Relasi RoomFacility ikut terhapus (onDelete: Cascade).
 */
export async function deleteFacility(req: Request, res: Response) {
  const id = parseIdParam(req.params.id, 'ID fasilitas');
  await findFacilityOrThrow(id);
  const usedCount = await prisma.bookingDetail.count({ where: { facilityId: id } });
  if (usedCount > 0) {
    throw AppError.conflict(
      'Fasilitas sudah dipakai pada booking sehingga tidak dapat dihapus. Nonaktifkan fasilitas sebagai gantinya.',
      'FACILITY_IN_USE',
    );
  }
  await prisma.facility.delete({ where: { id } });
  sendSuccess(res, { id }, 'Fasilitas berhasil dihapus.');
}
