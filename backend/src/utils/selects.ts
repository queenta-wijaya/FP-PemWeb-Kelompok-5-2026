import type { Prisma } from '@prisma/client';

/** Data user yang aman ditampilkan (tanpa kolom internal). */
export const publicUserSelect = {
  id: true,
  name: true,
  email: true,
  role: true,
} satisfies Prisma.UserSelect;

export const roomWithFacilitiesInclude = {
  roomFacilities: {
    include: { facility: true },
    orderBy: { facility: { name: 'asc' } },
  },
} satisfies Prisma.RoomInclude;

/** Include untuk baris daftar booking (ringan). */
export const bookingListInclude = {
  room: { select: { id: true, name: true, building: true, capacity: true, isActive: true } },
  requester: { select: publicUserSelect },
  reviewer: { select: publicUserSelect },
  details: {
    include: { facility: { select: { id: true, name: true, totalStock: true } } },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.BookingInclude;

/** Include untuk halaman detail booking (lengkap dengan log). */
export const bookingDetailInclude = {
  ...bookingListInclude,
  logs: {
    include: { actor: { select: { id: true, name: true, role: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.BookingInclude;

type RoomWithFacilities = Prisma.RoomGetPayload<{ include: typeof roomWithFacilitiesInclude }>;

/** Ubah relasi roomFacilities menjadi field `facilities` sesuai kontrak RoomDTO. */
export function toRoomDTO(room: RoomWithFacilities) {
  const { roomFacilities, ...rest } = room;
  return {
    ...rest,
    facilities: roomFacilities.map((item) => ({
      facilityId: item.facilityId,
      quantity: item.quantity,
      facility: item.facility,
    })),
  };
}
