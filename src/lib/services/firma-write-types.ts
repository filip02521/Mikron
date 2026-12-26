import type { UserRole } from "@/types/database";

/** Odmowa z powodem dla człowieka: 400 złe dane, 404 nie ma, 409 stan się zmienił od zatwierdzenia. */
export class FirmaWriteError extends Error {
  constructor(
    readonly status: 400 | 404 | 409,
    message: string
  ) {
    super(message);
  }
}

/** Konto, którym podpisane są zapisy firmy AI. */
export type FirmaWriter = { id: string; role: UserRole; email: string };
