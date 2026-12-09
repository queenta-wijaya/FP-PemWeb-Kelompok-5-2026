import { FieldErrors, readEnum, readInt } from './validation';

export const DEFAULT_LIMIT = 10;
export const MAX_LIMIT = 100;

export type SortOrder = 'asc' | 'desc';

export interface PaginationInput {
  page: number;
  limit: number;
  skip: number;
}

/** Baca page & limit dari query string (default page=1, limit=10, maks 100). */
export function readPagination(
  query: Record<string, unknown>,
  errors: FieldErrors,
  defaultLimit = DEFAULT_LIMIT,
): PaginationInput {
  const page = readInt(query, 'page', errors, { min: 1 }) ?? 1;
  const limit = readInt(query, 'limit', errors, { min: 1, max: MAX_LIMIT }) ?? defaultLimit;
  return { page, limit, skip: (page - 1) * limit };
}

/** Baca sortBy (whitelist) & sortOrder (asc/desc). */
export function readSort<T extends string>(
  query: Record<string, unknown>,
  allowedSortBy: readonly T[],
  defaultSortBy: T,
  errors: FieldErrors,
  defaultOrder: SortOrder = 'desc',
): { sortBy: T; sortOrder: SortOrder } {
  const sortBy = readEnum(query, 'sortBy', allowedSortBy, errors) ?? defaultSortBy;
  const sortOrder =
    readEnum(query, 'sortOrder', ['asc', 'desc'] as const, errors) ?? defaultOrder;
  return { sortBy, sortOrder };
}

/** Query "?page=..." atau "?limit=..." dikirim → client meminta paginasi. */
export function wantsPagination(query: Record<string, unknown>) {
  return query.page !== undefined || query.limit !== undefined;
}
