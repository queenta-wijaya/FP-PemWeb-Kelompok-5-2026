import type { Request, Response } from 'express';
import { prisma } from '../lib/prisma';
import { currentUser } from '../middlewares/auth';
import { AppError } from '../utils/AppError';
import { sendSuccess } from '../utils/response';
import { publicUserSelect } from '../utils/selects';
import { asObject, FieldErrors, readString } from '../utils/validation';

/** GET /api/auth/demo-users — daftar akun untuk role switcher di localhost. */
export async function listDemoUsers(_req: Request, res: Response) {
  const users = await prisma.user.findMany({
    select: publicUserSelect,
    orderBy: [{ role: 'asc' }, { id: 'asc' }],
  });
  sendSuccess(res, users, 'Daftar akun demo berhasil diambil.');
}

/** POST /api/auth/login — login sederhana memakai email akun seed. */
export async function login(req: Request, res: Response) {
  const body = asObject(req.body);
  const errors = new FieldErrors();
  const email = readString(body, 'email', errors, { required: true, max: 150, label: 'Email' });
  errors.throwIfAny();

  const user = await prisma.user.findUnique({
    where: { email: email!.toLowerCase() },
    select: publicUserSelect,
  });
  if (!user) throw AppError.unauthorized('Email tidak terdaftar.');

  sendSuccess(
    res,
    { user, headers: { 'X-User-Id': String(user.id) } },
    `Login berhasil sebagai ${user.role}.`,
  );
}

/** GET /api/auth/me — profil user dari header X-User-Id. */
export async function me(req: Request, res: Response) {
  sendSuccess(res, currentUser(req), 'Profil pengguna berhasil diambil.');
}
