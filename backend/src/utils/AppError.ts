export type FieldErrorMap = Record<string, string>;

/**
 * Error yang sudah "siap kirim" ke client.
 * Error handler global mengubahnya menjadi { message, code?, errors? }
 * dengan HTTP status yang sesuai.
 */
export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
    public readonly errors?: FieldErrorMap,
  ) {
    super(message);
    this.name = 'AppError';
  }

  static badRequest(message: string, errors?: FieldErrorMap) {
    return new AppError(400, message, 'BAD_REQUEST', errors);
  }

  static validation(errors: FieldErrorMap, message = 'Data yang dikirim tidak valid.') {
    return new AppError(422, message, 'VALIDATION_ERROR', errors);
  }

  static unauthorized(message = 'Silakan login atau pilih akun demo terlebih dahulu.') {
    return new AppError(401, message, 'UNAUTHORIZED');
  }

  static forbidden(message = 'Anda tidak memiliki akses untuk aksi ini.') {
    return new AppError(403, message, 'FORBIDDEN');
  }

  static notFound(message = 'Data tidak ditemukan.') {
    return new AppError(404, message, 'NOT_FOUND');
  }

  static conflict(message: string, code = 'CONFLICT') {
    return new AppError(409, message, code);
  }
}
