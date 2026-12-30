// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthUser } from '@promo/shared';
import { AccountRoutes } from '../src/AccountRoutes';

const user: AuthUser = {
  id: '550e8400-e29b-41d4-a716-446655440000',
  email: 'test@example.com',
  name: 'Test',
  createdAt: '2026-12-20T12:00:00.000Z',
};

const clients: QueryClient[] = [];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function setup(path: string) {
  const navigate = vi.fn();
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  clients.push(client);

  render(
    <QueryClientProvider client={client}>
      <AccountRoutes path={path} navigate={navigate} />
    </QueryClientProvider>,
  );

  return { client, navigate };
}

beforeEach(() => {
  vi.stubEnv('VITE_AUTH_MOCK', 'false');
});

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('protected account routes', () => {
  it('redirects an unauthenticated user to login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ code: 'UNAUTHORIZED' }, 401)),
    );

    const { navigate } = setup('/konto');

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/logowanie'));

    expect(screen.queryByText('Dane użytkownika')).toBeNull();
  });

  it('shows account details for an authenticated user', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => json({ user })),
    );

    const { navigate } = setup('/konto');

    expect(await screen.findByText('Dane użytkownika')).toBeTruthy();
    expect(screen.getByText('E-mail: test@example.com')).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('blocks the account after session expiration', async () => {
    let expired = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => (expired ? json({ code: 'SESSION_EXPIRED' }, 401) : json({ user }))),
    );

    const { client, navigate } = setup('/konto');

    await screen.findByText('Dane użytkownika');

    expired = true;

    await act(async () => {
      await client.invalidateQueries({ queryKey: ['auth', 'me'] });
    });

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/logowanie'));

    expect(screen.queryByText('Dane użytkownika')).toBeNull();
  });

  it('blocks protected content when the session request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Network unavailable');
      }),
    );

    const { navigate } = setup('/konto');

    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByText('Dane użytkownika')).toBeNull();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('redirects to login after logout', async () => {
    let signedIn = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/api/auth/logout')) {
          signedIn = false;
          return json({ ok: true });
        }

        return signedIn ? json({ user }) : json({ code: 'UNAUTHORIZED' }, 401);
      }),
    );

    const { navigate } = setup('/konto');

    fireEvent.click(await screen.findByRole('button', { name: 'Wyloguj' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/logowanie'));
  });

  it('returns to the account after successful login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).endsWith('/api/auth/login')) {
          return json({ user });
        }

        return json({ code: 'UNAUTHORIZED' }, 401);
      }),
    );

    const { navigate } = setup('/logowanie');

    await screen.findByRole('dialog');

    fireEvent.change(screen.getByLabelText('E-mail'), {
      target: { value: 'test@example.com' },
    });

    fireEvent.change(screen.getByLabelText('Hasło'), {
      target: { value: 'Test123456' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Zaloguj się' }));

    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/konto'));
  });
});
