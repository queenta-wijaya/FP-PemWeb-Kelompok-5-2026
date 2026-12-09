import type { Role } from '@prisma/client';

export interface AuthUser {
  id: number;
  name: string;
  email: string;
  role: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      /** Diisi oleh middleware authenticate (data diambil dari database). */
      user?: AuthUser;
    }
  }
}

export {};
