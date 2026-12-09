import { AppError, type FieldErrorMap } from './AppError';

/**
 * Helper validasi request yang ringan (tanpa library tambahan).
 * Setiap fungsi read* mengembalikan nilai yang sudah dinormalisasi atau
 * undefined, lalu mencatat pesan error per field ke FieldErrors.
 * Panggil errors.throwIfAny() setelah semua field dibaca agar client
 * menerima seluruh kesalahan sekaligus.
 */
export class FieldErrors {
  private readonly errors: FieldErrorMap = {};

  add(field: string, message: string) {
    if (!(field in this.errors)) this.errors[field] = message;
  }

  has(field: string) {
    return field in this.errors;
  }

  hasAny() {
    return Object.keys(this.errors).length > 0;
  }

  toJSON() {
    return { ...this.errors };
  }

  throwIfAny(message?: string) {
    if (this.hasAny()) throw AppError.validation(this.toJSON(), message);
  }
}

type Source = Record<string, unknown>;

interface CommonOptions {
  required?: boolean;
  label?: string;
}

const isMissing = (value: unknown) => value === undefined || value === null || value === '';

/** Pastikan body request berupa objek JSON. */
export function asObject(value: unknown): Source {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw AppError.badRequest('Body request harus berupa objek JSON.');
  }
  return value as Source;
}

export function readString(
  source: Source,
  field: string,
  errors: FieldErrors,
  options: CommonOptions & { min?: number; max?: number; nullable?: boolean; path?: string } = {},
): string | null | undefined {
  const path = options.path ?? field;
  const label = options.label ?? field;
  const value = source[field];

  if (value === null && options.nullable) return null;
  if (value === undefined || value === null) {
    if (options.required) errors.add(path, `${label} wajib diisi.`);
    return undefined;
  }
  if (typeof value !== 'string') {
    errors.add(path, `${label} harus berupa teks.`);
    return undefined;
  }

  const trimmed = value.trim();
  if (trimmed === '') {
    if (options.nullable) return null;
    if (options.required) errors.add(path, `${label} wajib diisi.`);
    return options.required ? undefined : '';
  }
  if (options.min !== undefined && trimmed.length < options.min) {
    errors.add(path, `${label} minimal ${options.min} karakter.`);
    return undefined;
  }
  if (options.max !== undefined && trimmed.length > options.max) {
    errors.add(path, `${label} maksimal ${options.max} karakter.`);
    return undefined;
  }
  return trimmed;
}

/** Menerima number atau string angka ("12"), hanya bilangan bulat. */
export function readInt(
  source: Source,
  field: string,
  errors: FieldErrors,
  options: CommonOptions & { min?: number; max?: number; path?: string } = {},
): number | undefined {
  const path = options.path ?? field;
  const label = options.label ?? field;
  const value = source[field];

  if (isMissing(value)) {
    if (options.required) errors.add(path, `${label} wajib diisi.`);
    return undefined;
  }

  const parsed = typeof value === 'string' ? Number(value.trim()) : value;
  if (typeof parsed !== 'number' || !Number.isInteger(parsed)) {
    errors.add(path, `${label} harus berupa bilangan bulat.`);
    return undefined;
  }
  if (options.min !== undefined && parsed < options.min) {
    errors.add(path, `${label} minimal ${options.min}.`);
    return undefined;
  }
  if (options.max !== undefined && parsed > options.max) {
    errors.add(path, `${label} maksimal ${options.max}.`);
    return undefined;
  }
  return parsed;
}

/** Menerima boolean atau string "true"/"false" (untuk query string). */
export function readBoolean(
  source: Source,
  field: string,
  errors: FieldErrors,
  options: CommonOptions & { path?: string } = {},
): boolean | undefined {
  const path = options.path ?? field;
  const label = options.label ?? field;
  const value = source[field];

  if (isMissing(value)) {
    if (options.required) errors.add(path, `${label} wajib diisi.`);
    return undefined;
  }
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  errors.add(path, `${label} harus bernilai true atau false.`);
  return undefined;
}

/**
 * Tanggal wajib ISO 8601 lengkap dengan zona waktu (Z atau +07:00)
 * agar tidak ambigu. Contoh: 2026-12-10T09:00:00+07:00
 */
const ISO_WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

export function readIsoDate(
  source: Source,
  field: string,
  errors: FieldErrors,
  options: CommonOptions & { path?: string } = {},
): Date | undefined {
  const path = options.path ?? field;
  const label = options.label ?? field;
  const value = source[field];

  if (isMissing(value)) {
    if (options.required) errors.add(path, `${label} wajib diisi.`);
    return undefined;
  }
  if (typeof value !== 'string' || !ISO_WITH_ZONE.test(value.trim())) {
    errors.add(
      path,
      `${label} harus berformat ISO 8601 dengan zona waktu, misalnya 2026-12-10T09:00:00+07:00.`,
    );
    return undefined;
  }
  const date = new Date(value.trim());
  if (Number.isNaN(date.getTime())) {
    errors.add(path, `${label} bukan tanggal yang valid.`);
    return undefined;
  }
  return date;
}

export function readEnum<T extends string>(
  source: Source,
  field: string,
  allowed: readonly T[],
  errors: FieldErrors,
  options: CommonOptions & { path?: string } = {},
): T | undefined {
  const path = options.path ?? field;
  const label = options.label ?? field;
  const value = source[field];

  if (isMissing(value)) {
    if (options.required) errors.add(path, `${label} wajib diisi.`);
    return undefined;
  }
  if (typeof value !== 'string' || !allowed.includes(value as T)) {
    errors.add(path, `${label} harus salah satu dari: ${allowed.join(', ')}.`);
    return undefined;
  }
  return value as T;
}

/** Validasi parameter URL :id. Melempar 400 jika bukan bilangan bulat positif. */
export function parseIdParam(value: unknown, label = 'ID'): number {
  const parsed = typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw AppError.badRequest(`${label} pada URL harus berupa bilangan bulat positif.`);
  }
  return parsed;
}

export interface FacilityLine {
  facilityId: number;
  quantity: number;
}

/**
 * Validasi array [{ facilityId, quantity }] (dipakai untuk fasilitas ruang
 * maupun detail booking). facilityId tidak boleh duplikat.
 */
export function readFacilityLines(
  source: Source,
  field: string,
  errors: FieldErrors,
  options: { maxQuantity?: number } = {},
): FacilityLine[] | undefined {
  const value = source[field];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    errors.add(field, `${field} harus berupa array.`);
    return undefined;
  }

  const lines: FacilityLine[] = [];
  const seen = new Set<number>();

  value.forEach((item, index) => {
    const path = `${field}[${index}]`;
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      errors.add(path, 'Setiap item harus berupa objek { facilityId, quantity }.');
      return;
    }
    const row = item as Source;
    const facilityId = readInt(row, 'facilityId', errors, {
      required: true,
      min: 1,
      path: `${path}.facilityId`,
    });
    const quantity = readInt(row, 'quantity', errors, {
      required: true,
      min: 1,
      max: options.maxQuantity,
      path: `${path}.quantity`,
    });
    if (facilityId === undefined || quantity === undefined) return;
    if (seen.has(facilityId)) {
      errors.add(`${path}.facilityId`, 'Fasilitas yang sama tidak boleh dipilih dua kali.');
      return;
    }
    seen.add(facilityId);
    lines.push({ facilityId, quantity });
  });

  return lines;
}
