import { z } from 'zod';

export const AUTH_SESSION_COOKIE_NAME = 'promo_session';
export const AUTH_SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
export const AUTH_PASSWORD_MIN_LENGTH = 8;
export const AUTH_PASSWORD_MAX_LENGTH = 128;
export const AUTH_DISPLAY_NAME_MAX_LENGTH = 80;

export const AUTH_ROUTES = {
  register: '/api/auth/register',
  login: '/api/auth/login',
  logout: '/api/auth/logout',
  me: '/api/auth/me',
} as const;

export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const AuthEmailSchema = z.string().trim().toLowerCase().email().max(254);

// Passwords are never trimmed so leading/trailing spaces remain significant.
export const AuthPasswordSchema = z
  .string()
  .min(AUTH_PASSWORD_MIN_LENGTH)
  .max(AUTH_PASSWORD_MAX_LENGTH);

export const AuthDisplayNameSchema = z.string().trim().min(1).max(AUTH_DISPLAY_NAME_MAX_LENGTH);

export const RegisterRequestSchema = z.object({
  email: AuthEmailSchema,
  password: AuthPasswordSchema,
  name: AuthDisplayNameSchema.optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: AuthEmailSchema,
  password: z.string().min(1).max(AUTH_PASSWORD_MAX_LENGTH),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AuthUserSchema = z.object({
  id: z.string().uuid(),
  email: AuthEmailSchema,
  name: z.string().nullable(),
  createdAt: z.string().datetime(),
});
export type AuthUser = z.infer<typeof AuthUserSchema>;

export const AuthSessionResponseSchema = z.object({
  user: AuthUserSchema,
});
export type AuthSessionResponse = z.infer<typeof AuthSessionResponseSchema>;

export const LogoutResponseSchema = z.object({
  ok: z.literal(true),
});
export type LogoutResponse = z.infer<typeof LogoutResponseSchema>;

export const AuthErrorCodeSchema = z.enum([
  'VALIDATION_ERROR',
  'EMAIL_TAKEN',
  'INVALID_CREDENTIALS',
  'UNAUTHORIZED',
  'SESSION_EXPIRED',
  'INTERNAL_ERROR',
]);
export type AuthErrorCode = z.infer<typeof AuthErrorCodeSchema>;

export const AuthErrorResponseSchema = z.object({
  code: AuthErrorCodeSchema,
  message: z.string().min(1),
  fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
});
export type AuthErrorResponse = z.infer<typeof AuthErrorResponseSchema>;
