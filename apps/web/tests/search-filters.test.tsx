// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { warsawDate } from '@promo/shared';
import { App } from '../src/App';

const clients: QueryClient[] = [];

function renderAt(search: string, total = 120) {
  window.history.replaceState({}, '', `/${search}`);
  const params = new URLSearchParams(search);
  const page = params.get('page') ?? '1';
  const sort = params.get('sort') ?? 'price';
  const activeOn = params.get('activeOn') ?? warsawDate();
  const query = new URLSearchParams({
    page,
    pageSize: params.get('pageSize') ?? '48',
    sort,
    activeOn,
  });
  for (const key of ['q', 'store', 'maxPrice', 'excludeAppOnly', 'quickCategory']) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }

  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  clients.push(client);
  client.setQueryData(['offers', query.toString()], { items: [], total });
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ items: [], total }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    ),
  );

  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  clients.splice(0).forEach((client) => client.clear());
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

describe('search, active filter chips, and pagination', () => {
  it('opens from the header and closes with Escape or the shortcut', () => {
    renderAt('');

    fireEvent.click(screen.getByRole('button', { name: 'Szukaj promocji (Ctrl+K)' }));
    expect(screen.getByRole('dialog', { name: 'Szukaj promocji' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Produkt' }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Szukaj promocji' })).toBeNull();

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByRole('dialog', { name: 'Szukaj promocji' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Zamknij wyszukiwanie' }));
    expect(screen.queryByRole('dialog', { name: 'Szukaj promocji' })).toBeNull();
  });

  it('opens with a cleared draft and removes the query only after applying', async () => {
    renderAt('?q=maslo');
    expect(screen.getByRole('button', { name: /Fraza:.*maslo/ })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Szukaj promocji (Ctrl+K)' }));
    expect((screen.getByRole('searchbox', { name: 'Produkt' }) as HTMLInputElement).value).toBe('');
    expect(window.location.search).toContain('q=maslo');
    fireEvent.click(screen.getByRole('button', { name: 'Pokaż wyniki' }));
    await waitFor(() => expect(window.location.search).not.toContain('q='));
    expect(screen.queryByRole('button', { name: /Fraza:/ })).toBeNull();
  });

  it('opens with clean draft filters and preserves results when dismissed without applying', () => {
    renderAt('?q=maslo&store=lidl&quickCategory=student');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });

    expect((screen.getByRole('searchbox', { name: 'Produkt' }) as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('button', { name: 'Wszystkie', pressed: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Student', pressed: false })).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(window.location.search).toContain('q=maslo');
    expect(window.location.search).toContain('store=lidl');
    expect(window.location.search).toContain('quickCategory=student');
  });

  it('applies a phrase and store selected in the modal', async () => {
    renderAt('');
    fireEvent.click(screen.getByRole('button', { name: 'Szukaj promocji (Ctrl+K)' }));
    fireEvent.change(screen.getByRole('searchbox', { name: 'Produkt' }), {
      target: { value: 'croissant' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lidl' }));
    fireEvent.click(screen.getByRole('button', { name: 'Pokaż wyniki' }));

    expect(screen.getByRole('button', { name: 'Usuń filtr Fraza: „croissant”' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Usuń filtr Sklep: Lidl' })).toBeTruthy();
    await waitFor(() => {
      expect(window.location.search).toContain('q=croissant');
      expect(window.location.search).toContain('store=lidl');
    });
  });

  it('applies a quick category, exposes it as a removable chip, and supports page size selection', async () => {
    renderAt('');
    fireEvent.click(screen.getByRole('button', { name: 'Szukaj promocji (Ctrl+K)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Student' }));
    expect(screen.getByRole('button', { name: 'Student', pressed: true })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pokaż wyniki' }));

    const removeFilter = screen.getByRole('button', { name: 'Usuń filtr Kategoria: Student' });
    expect(removeFilter).toBeTruthy();
    expect(removeFilter.querySelector('svg')?.getAttribute('width')).toBe('10');
    expect(removeFilter.querySelector('svg')?.getAttribute('height')).toBe('10');
    expect(removeFilter.querySelector('svg')?.getAttribute('stroke')).toBe('currentColor');
    await waitFor(() => expect(window.location.search).toContain('quickCategory=student'));
    fireEvent.click(screen.getByRole('button', { name: '96 ofert na stronę' }));
    await waitFor(() => expect(window.location.search).toContain('pageSize=96'));
    fireEvent.click(screen.getByRole('button', { name: 'Usuń filtr Kategoria: Student' }));
    await waitFor(() => expect(window.location.search).not.toContain('quickCategory='));
  });

  it('removes an active store chip and resets the store filter', () => {
    renderAt('?store=lidl');

    fireEvent.click(screen.getByRole('button', { name: 'Usuń filtr Sklep: Lidl' }));

    expect(screen.queryByRole('button', { name: 'Usuń filtr Sklep: Lidl' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Szukaj promocji (Ctrl+K)' }));
    expect(screen.getByRole('button', { name: 'Wszystkie', pressed: true })).toBeTruthy();
  });

  it('switches page from a numbered button and scrolls to the result list', async () => {
    Object.defineProperty(window, 'scrollTo', { configurable: true, value: vi.fn() });
    renderAt('?page=5', 480);

    await waitFor(() => expect(screen.getByRole('button', { name: 'Strona 6' })).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Strona 6' }));

    expect(screen.getByRole('button', { name: 'Strona 6' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(window.scrollTo).toHaveBeenCalledWith({ top: expect.any(Number), behavior: 'smooth' });
    await waitFor(() => expect(window.location.search).toContain('page=6'));
    expect(screen.getByRole('navigation', { name: 'Strony wyników' }).textContent).toContain(
      'Strona 6 z 10',
    );
  });
});
