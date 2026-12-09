import { BookingStatus, Prisma, Role } from '@prisma/client';
import type { AuthUser } from '../types/express';
import { FieldErrors, readInt, readIsoDate, readString } from './validation';

const STATUS_VALUES = Object.values(BookingStatus) as BookingStatus[];

/** Parse "APPROVED,IN_USE" → [APPROVED, IN_USE] dengan validasi enum. */
export function readStatusList(
  query: Record<string, unknown>,
  errors: FieldErrors,
): BookingStatus[] | undefined {
  const raw = query.status;
  if (raw === undefined || raw === '') return undefined;
  const parts = (Array.isArray(raw) ? raw : [raw])
    .flatMap((value) => String(value).split(','))
    .map((value) => value.trim().toUpperCase())
    .filter(Boolean);

  const invalid = parts.filter((value) => !STATUS_VALUES.includes(value as BookingStatus));
  if (invalid.length > 0) {
    errors.add('status', `Status tidak dikenal: ${invalid.join(', ')}. Gunakan: ${STATUS_VALUES.join(', ')}.`);
    return undefined;
  }
  return [...new Set(parts)] as BookingStatus[];
}

/**
 * Membangun filter booking yang SAMA untuk daftar booking dan dashboard,
 * sehingga angka dashboard selalu cocok dengan total seluruh data daftar
 * (bukan hanya halaman pertama).
 *
 * Query yang didukung: search, status, roomId, requesterId (admin),
 * startFrom, startTo.
 * Pemohon (REQUESTER) selalu dibatasi pada booking miliknya sendiri.
 */
export function buildBookingWhere(
  query: Record<string, unknown>,
  user: AuthUser,
  errors: FieldErrors,
  options: { includeStatus?: boolean } = { includeStatus: true },
): Prisma.BookingWhereInput {
  const search = readString(query, 'search', errors, { max: 100 });
  const statuses = options.includeStatus === false ? undefined : readStatusList(query, errors);
  const roomId = readInt(query, 'roomId', errors, { min: 1 });
  const requesterIdParam = readInt(query, 'requesterId', errors, { min: 1 });
  const startFrom = readIsoDate(query, 'startFrom', errors);
  const startTo = readIsoDate(query, 'startTo', errors);
  if (startFrom && startTo && startTo < startFrom) {
    errors.add('startTo', 'startTo harus sama atau setelah startFrom.');
  }

  const requesterId = user.role === Role.ADMIN ? requesterIdParam : user.id;
  const and: Prisma.BookingWhereInput[] = [];

  if (requesterId) and.push({ requesterId });
  if (roomId) and.push({ roomId });
  if (statuses && statuses.length > 0) and.push({ status: { in: statuses } });
  if (startFrom || startTo) {
    and.push({
      startAt: {
        ...(startFrom ? { gte: startFrom } : {}),
        ...(startTo ? { lte: startTo } : {}),
      },
    });
  }
  if (search) {
    const or: Prisma.BookingWhereInput[] = [
      { purpose: { contains: search, mode: 'insensitive' } },
      { room: { name: { contains: search, mode: 'insensitive' } } },
      { room: { building: { contains: search, mode: 'insensitive' } } },
    ];
    if (user.role === Role.ADMIN) {
      or.push(
        { requester: { name: { contains: search, mode: 'insensitive' } } },
        { requester: { email: { contains: search, mode: 'insensitive' } } },
      );
    }
    const numeric = Number(search.replace(/^#/, ''));
    if (Number.isInteger(numeric) && numeric > 0 && numeric <= 2_147_483_647) {
      or.push({ id: numeric });
    }
    and.push({ OR: or });
  }

  return and.length > 0 ? { AND: and } : {};
}
