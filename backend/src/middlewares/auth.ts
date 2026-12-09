import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { AppError } from '../utils/AppError';

/**
 * Autentikasi demo untuk localhost.
 *
 * Frontend mengirim header `X-User-Id: <id user>` (didapat dari
 * POST /api/auth/login atau pemilih akun demo). Backend TIDAK mempercayai
 * role dari client: user dan role selalu dibaca ulang dari database,
 * sehingga hak akses tetap ditegakkan di backend walaupun tombol
 * di frontend disembunyikan/dimanipulasi.
 */
export const USER_ID_HEADER = 'x-user-id';

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const rawId = req.header(USER_ID_HEADER);
  if (!rawId) throw AppError.unauthorized();

  const userId = Number(rawId);
  if (!Number.isInteger(userId) || userId < 1) {
    throw AppError.unauthorized('Header X-User-Id tidak valid.');
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, email: true, role: true },
  });
  if (!user) throw AppError.unauthorized('Akun tidak ditemukan. Silakan login ulang.');

  req.user = user;
  next();
}

/** Batasi endpoint untuk role tertentu, contoh: requireRole('ADMIN'). */
export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) throw AppError.unauthorized();
    if (!roles.includes(req.user.role)) {
      throw AppError.forbidden(
        `Aksi ini hanya dapat dilakukan oleh ${roles.join(' / ')}.`,
      );
    }
    next();
  };
}

/** Ambil user yang sudah diautentikasi (dipakai di controller). */
export function currentUser(req: Request) {
  if (!req.user) throw AppError.unauthorized();
  return req.user;
}
