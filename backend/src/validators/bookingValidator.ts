import { prisma } from '../lib/prisma';
import {
  assertBookingCapacity,
  assertValidBookingWindow,
  BookingRuleError,
} from '../services/bookingService';
import {
  FieldErrors,
  type FacilityLine,
  readFacilityLines,
  readInt,
  readIsoDate,
  readString,
} from '../utils/validation';

export const MAX_PURPOSE_LENGTH = 500;

export interface BookingInput {
  roomId: number;
  startAt: Date;
  endAt: Date;
  participantCount: number;
  purpose: string;
  details: FacilityLine[];
}

/** Baca field booking dari body. `partial` = untuk update (semua opsional). */
export function readBookingBody(
  body: Record<string, unknown>,
  errors: FieldErrors,
  partial = false,
): Partial<BookingInput> {
  const required = !partial;
  return {
    roomId: readInt(body, 'roomId', errors, { required, min: 1, label: 'Ruang' }),
    startAt: readIsoDate(body, 'startAt', errors, { required, label: 'Waktu mulai' }),
    endAt: readIsoDate(body, 'endAt', errors, { required, label: 'Waktu selesai' }),
    participantCount: readInt(body, 'participantCount', errors, {
      required,
      min: 1,
      label: 'Jumlah peserta',
    }),
    purpose: readString(body, 'purpose', errors, {
      required,
      min: 3,
      max: MAX_PURPOSE_LENGTH,
      label: 'Tujuan',
    }) ?? undefined,
    details: readFacilityLines(body, 'details', errors),
  };
}

/** Jalankan aturan Anggota 1 dan ubah error-nya menjadi error per field. */
function collectRule(errors: FieldErrors, field: string, check: () => void) {
  try {
    check();
  } catch (error) {
    if (error instanceof BookingRuleError) errors.add(field, error.message);
    else throw error;
  }
}

/**
 * Validasi booking terhadap data tersimpan sebelum disimpan sebagai DRAFT
 * atau diperbarui. Validasi final (bentrok jadwal & stok pada rentang waktu
 * yang overlap) tetap dilakukan di dalam transaksi approval (bookingService).
 */
export async function validateBookingAgainstData(
  input: BookingInput,
  errors: FieldErrors,
  now = new Date(),
) {
  collectRule(errors, 'endAt', () => assertValidBookingWindow(input.startAt, input.endAt));
  if (!errors.has('endAt') && input.startAt <= now) {
    errors.add('startAt', 'Waktu mulai harus di masa depan.');
  }

  const room = await prisma.room.findUnique({
    where: { id: input.roomId },
    include: { roomFacilities: { include: { facility: true } } },
  });
  if (!room) {
    errors.add('roomId', `Ruang dengan ID ${input.roomId} tidak ditemukan.`);
    return;
  }
  if (!room.isActive) {
    errors.add('roomId', `Ruang "${room.name}" sedang tidak aktif.`);
  }
  collectRule(errors, 'participantCount', () =>
    assertBookingCapacity(input.participantCount, room.capacity),
  );

  const roomFacilityById = new Map(
    room.roomFacilities.map((item) => [item.facilityId, item]),
  );
  input.details.forEach((line, index) => {
    const path = `details[${index}]`;
    const roomFacility = roomFacilityById.get(line.facilityId);
    if (!roomFacility) {
      errors.add(`${path}.facilityId`, 'Fasilitas tidak tersedia di ruang yang dipilih.');
      return;
    }
    if (!roomFacility.facility.isActive) {
      errors.add(`${path}.facilityId`, `Fasilitas "${roomFacility.facility.name}" sedang tidak aktif.`);
      return;
    }
    const maxQuantity = Math.min(roomFacility.quantity, roomFacility.facility.totalStock);
    if (line.quantity > maxQuantity) {
      errors.add(
        `${path}.quantity`,
        `Jumlah "${roomFacility.facility.name}" maksimal ${maxQuantity} untuk ruang ini.`,
      );
    }
  });
}
