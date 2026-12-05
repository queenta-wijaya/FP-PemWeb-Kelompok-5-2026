import 'dotenv/config';
import {
  BookingStatus,
  PrismaClient,
  Role,
} from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const admin = await prisma.user.upsert({
    where: { email: 'admin@studyroom.local' },
    update: { name: 'Admin Study Room', role: Role.ADMIN },
    create: {
      name: 'Admin Study Room',
      email: 'admin@studyroom.local',
      role: Role.ADMIN,
    },
  });
  const requester = await prisma.user.upsert({
    where: { email: 'mahasiswa@studyroom.local' },
    update: { name: 'Mahasiswa Demo', role: Role.REQUESTER },
    create: {
      name: 'Mahasiswa Demo',
      email: 'mahasiswa@studyroom.local',
      role: Role.REQUESTER,
    },
  });

  const roomData = [
    { name: 'Ruang Belajar A', building: 'Departemen TI', capacity: 8 },
    { name: 'Ruang Diskusi B', building: 'Departemen TI', capacity: 12 },
  ];
  const rooms = await Promise.all(
    roomData.map(async (data) => {
      const existing = await prisma.room.findFirst({
        where: { name: data.name, building: data.building },
      });
      return existing
        ? prisma.room.update({ where: { id: existing.id }, data: { ...data, isActive: true } })
        : prisma.room.create({ data });
    }),
  );

  const facilityData = [
    { name: 'Proyektor', description: 'Proyektor portabel', totalStock: 2 },
    { name: 'Kabel HDMI', description: 'Kabel HDMI 2 meter', totalStock: 4 },
  ];
  const facilities = await Promise.all(
    facilityData.map(async (data) => {
      const existing = await prisma.facility.findFirst({
        where: { name: data.name },
      });
      return existing
        ? prisma.facility.update({
            where: { id: existing.id },
            data: { ...data, isActive: true },
          })
        : prisma.facility.create({ data });
    }),
  );

  for (const room of rooms) {
    for (const facility of facilities) {
      await prisma.roomFacility.upsert({
        where: { roomId_facilityId: { roomId: room.id, facilityId: facility.id } },
        update: { quantity: facility.totalStock },
        create: {
          roomId: room.id,
          facilityId: facility.id,
          quantity: facility.totalStock,
        },
      });
    }
  }

  const now = new Date();
  const bookingSeeds = [
    {
      purpose: 'Diskusi kelompok (menunggu review)',
      room: rooms[0],
      startAt: new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000),
      status: BookingStatus.UNDER_REVIEW,
    },
    {
      purpose: 'Belajar bersama (menunggu keputusan)',
      room: rooms[1],
      startAt: new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000),
      status: BookingStatus.SUBMITTED,
    },
    {
      purpose: 'Presentasi proyek (sudah disetujui)',
      room: rooms[0],
      startAt: new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000),
      status: BookingStatus.APPROVED,
    },
  ];

  for (const seed of bookingSeeds) {
    const endAt = new Date(seed.startAt.getTime() + 60 * 60 * 1000);
    const existing = await prisma.booking.findFirst({
      where: {
        requesterId: requester.id,
        roomId: seed.room.id,
        purpose: seed.purpose,
      },
    });
    const booking = existing
      ? await prisma.booking.update({
          where: { id: existing.id },
          data: {
            startAt: seed.startAt,
            endAt,
            participantCount: Math.min(4, seed.room.capacity),
            status: seed.status,
            reviewedBy:
              seed.status === BookingStatus.APPROVED ? admin.id : null,
          },
        })
      : await prisma.booking.create({
          data: {
            requesterId: requester.id,
            roomId: seed.room.id,
            startAt: seed.startAt,
            endAt,
            participantCount: Math.min(4, seed.room.capacity),
            purpose: seed.purpose,
            status: seed.status,
            reviewedBy:
              seed.status === BookingStatus.APPROVED ? admin.id : null,
          },
        });

    await prisma.bookingDetail.deleteMany({
      where: { bookingId: booking.id },
    });
    await prisma.bookingDetail.create({
      data: {
        bookingId: booking.id,
        facilityId: facilities[0].id,
        quantity: 1,
      },
    });

    const action = `SEED_${seed.status}`;
    const existingLog = await prisma.bookingLog.findFirst({
      where: { bookingId: booking.id, action },
    });
    if (!existingLog) {
      await prisma.bookingLog.create({
        data: {
          bookingId: booking.id,
          actorId:
            seed.status === BookingStatus.UNDER_REVIEW
              ? admin.id
              : requester.id,
          action,
          newStatus: seed.status,
          note: 'Data awal untuk demonstrasi.',
        },
      });
    }
  }

  console.log('Seed berhasil: akun demo, ruang, fasilitas, dan booking tersedia.');
}

main()
  .catch((error: unknown) => {
    console.error('Seed gagal:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
