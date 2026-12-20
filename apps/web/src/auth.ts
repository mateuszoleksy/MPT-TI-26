import {
  AUTH_DISPLAY_NAME_MAX_LENGTH,
  AUTH_PASSWORD_MAX_LENGTH,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_ROUTES,
  AuthSessionResponseSchema,
  LoginRequestSchema,
  RegisterRequestSchema,
  type AuthErrorCode,
  type AuthUser,
  type LoginRequest,
  type RegisterRequest,
} from '@promo/shared';

export type FieldErrors = Record<string, string[]>;

export class AuthError extends Error {
  constructor(
    public code: AuthErrorCode | 'NETWORK_ERROR',
    message: string,
    public fieldErrors?: FieldErrors,
  ) {
    super(message);
  }
}

const messages: Record<string, string> = {
  VALIDATION_ERROR: 'Popraw zaznaczone pola.',
  EMAIL_TAKEN: 'Konto z tym adresem e-mail już istnieje.',
  INVALID_CREDENTIALS: 'Nieprawidłowy e-mail lub hasło.',
  UNAUTHORIZED: 'Zaloguj się ponownie.',
  SESSION_EXPIRED: 'Sesja wygasła. Zaloguj się ponownie.',
  NETWORK_ERROR: 'Brak połączenia z serwerem. Spróbuj ponownie.',
  INTERNAL_ERROR: 'Coś poszło nie tak. Spróbuj ponownie.',
};

const fieldMessages: Record<string, string> = {
  email: 'Podaj poprawny adres e-mail.',
  password: `Hasło musi mieć od ${AUTH_PASSWORD_MIN_LENGTH} do ${AUTH_PASSWORD_MAX_LENGTH} znaków.`,
  name: `Imię może mieć od 1 do ${AUTH_DISPLAY_NAME_MAX_LENGTH} znaków.`,
};

function validate<T>(
  schema: typeof RegisterRequestSchema | typeof LoginRequestSchema,
  input: T,
  isLogin = false,
): T {
  const res = schema.safeParse(input);
  if (res.success) return res.data as T;
  const fieldErrors: FieldErrors = {};
  for (const issue of res.error.issues) {
    const field = String(issue.path[0]);
    fieldErrors[field] = [
      isLogin && field === 'password' ? 'Podaj hasło.' : (fieldMessages[field] ?? issue.message),
    ];
  }
  throw new AuthError('VALIDATION_ERROR', messages.VALIDATION_ERROR, fieldErrors);
}

const useMock = () => import.meta.env.VITE_AUTH_MOCK === 'true';

async function request<T>(path: string, body?: unknown): Promise<T> {
  const api = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
  let res: Response;
  try {
    res = await fetch(api + path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'include',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new AuthError('NETWORK_ERROR', messages.NETWORK_ERROR);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const code = data?.code ?? 'INTERNAL_ERROR';
    throw new AuthError(
      code,
      messages[code] ?? data?.message ?? messages.INTERNAL_ERROR,
      data?.fieldErrors,
    );
  }
  return data as T;
}

export async function register(input: RegisterRequest): Promise<AuthUser> {
  const body = validate(RegisterRequestSchema, { ...input, name: input.name?.trim() || undefined });
  if (useMock()) return mock.register(body);
  return (await request<{ user: AuthUser }>(AUTH_ROUTES.register, body)).user;
}

export async function login(input: LoginRequest): Promise<AuthUser> {
  const body = validate(LoginRequestSchema, input, true);
  if (useMock()) return mock.login(body);
  return (await request<{ user: AuthUser }>(AUTH_ROUTES.login, body)).user;
}

export async function logout(): Promise<void> {
  if (useMock()) return mock.logout();
  await request(AUTH_ROUTES.logout, {});
}

// null = nobody logged in
export async function me(): Promise<AuthUser | null> {
  if (useMock()) return mock.me();
  try {
    const response = await request<unknown>(AUTH_ROUTES.me);
    const parsed = AuthSessionResponseSchema.safeParse(response);

    if (!parsed.success) {
      throw new AuthError('INTERNAL_ERROR', messages.INTERNAL_ERROR);
    }

    return parsed.data.user;
  } catch (err) {
    if (
      err instanceof AuthError &&
      (err.code === 'UNAUTHORIZED' || err.code === 'SESSION_EXPIRED')
    ) {
      return null;
    }
    throw err;
  }
}

// Fake backend for working before MPT26-103 lands (VITE_AUTH_MOCK=true).
// Keeps everything in localStorage, passwords in plain text, so dev only.
const MOCK_KEY = 'promo-auth-mock';
type MockState = { users: { user: AuthUser; password: string }[]; session: string | null };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function load(): MockState {
  try {
    return JSON.parse(localStorage.getItem(MOCK_KEY) ?? '') as MockState;
  } catch {
    return { users: [], session: null };
  }
}

const save = (state: MockState) => localStorage.setItem(MOCK_KEY, JSON.stringify(state));

export const mock = {
  delay: 400,

  async register(body: RegisterRequest): Promise<AuthUser> {
    await sleep(mock.delay);
    const state = load();
    if (state.users.some((u) => u.user.email === body.email)) {
      throw new AuthError('EMAIL_TAKEN', messages.EMAIL_TAKEN);
    }
    const user: AuthUser = {
      id: crypto.randomUUID(),
      email: body.email,
      name: body.name ?? null,
      createdAt: new Date().toISOString(),
    };
    state.users.push({ user, password: body.password });
    state.session = user.id;
    save(state);
    return user;
  },

  async login(body: LoginRequest): Promise<AuthUser> {
    await sleep(mock.delay);
    const state = load();
    const found = state.users.find(
      (u) => u.user.email === body.email && u.password === body.password,
    );
    if (!found) throw new AuthError('INVALID_CREDENTIALS', messages.INVALID_CREDENTIALS);
    state.session = found.user.id;
    save(state);
    return found.user;
  },

  async logout(): Promise<void> {
    await sleep(mock.delay);
    save({ ...load(), session: null });
  },

  async me(): Promise<AuthUser | null> {
    const state = load();
    return state.users.find((u) => u.user.id === state.session)?.user ?? null;
  },
};
