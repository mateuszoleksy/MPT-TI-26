// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SourceOfferSchema, warsawDate } from '@promo/shared';
import { App } from '../src/App';
import { SHOPPING_LIST_STORAGE_KEY } from '@promo/shared';

const offer = SourceOfferSchema.parse({
  id: 'coffee-1',
  store: 'biedronka',
  name: 'Kawa testowa',
  category: null,
  priceRegular: 10,
  reportedPrice: 7.5,
  priceBasis: 'unknown',
  unit: 'szt',
  unitQuantity: 1,
  conditions: null,
  requiresApp: null,
  imageUrl: null,
  sourceUrl: 'https://example.com',
  validFrom: '2026-12-01',
  validTo: '2026-12-31',
  reviewRequired: true,
  recheckDue: false,
  leafletId: '123',
  pageNumber: 1,
});

const offerWithoutReferencePrice = SourceOfferSchema.parse({
  ...offer,
  id: 'unknown-price-1',
  name: 'Produkt bez ceny odniesienia',
  reportedPrice: 3,
  priceRegular: null,
  pricePrevious: null,
});

const multiBuyOffer = SourceOfferSchema.parse({
  ...offer,
  id: 'multi-buy-1',
  name: 'Rogalik croissant',
  reportedPrice: 0.89,
  priceRegular: 0.99,
  conditions: 'Przy zakupie 4 szt.',
});

const multiBuyOfferWithoutRegularPrice = SourceOfferSchema.parse({
  ...multiBuyOffer,
  id: 'multi-buy-no-reference-price',
  name: 'Mleko UHT Uchate Polmlek 3,2%',
  reportedPrice: 1.99,
  priceRegular: null,
  pricePrevious: null,
  conditions: '50% taniej przy zakupie 6 szt.',
});

function renderApp(items = [offer]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['offers', `page=1&pageSize=48&sort=price&activeOn=${warsawDate()}`], {
    items,
    total: items.length,
  });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
}

function mockPointerCoarse(matches: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(window, 'matchMedia');
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: vi.fn(() => ({ matches }) as MediaQueryList),
  });
  return () => {
    if (original) Object.defineProperty(window, 'matchMedia', original);
    else Reflect.deleteProperty(window, 'matchMedia');
  };
}

function mockFileDownloads() {
  const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');
  const downloads: Array<{ href: string; filename: string }> = [];
  let blob: Blob | undefined;
  const createObjectURL = vi.fn((value: Blob | MediaSource) => {
    if (value instanceof Blob) blob = value;
    return 'blob:shopping-list';
  });
  const revokeObjectURL = vi.fn();
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: createObjectURL,
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: revokeObjectURL,
  });
  const click = vi
    .spyOn(HTMLAnchorElement.prototype, 'click')
    .mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push({ href: this.href, filename: this.download });
    });

  return {
    downloads,
    createObjectURL,
    revokeObjectURL,
    get blob() {
      return blob;
    },
    restore() {
      click.mockRestore();
      if (originalCreateObjectURL)
        Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
      else Reflect.deleteProperty(URL, 'createObjectURL');
      if (originalRevokeObjectURL)
        Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
      else Reflect.deleteProperty(URL, 'revokeObjectURL');
    },
  };
}

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

afterEach(() => {
  cleanup();
  localStorage.removeItem(SHOPPING_LIST_STORAGE_KEY);
});

describe('shopping list UI', () => {
  it('adds an offer and updates the header count', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    expect(screen.getByRole('button', { name: 'Otwórz listę zakupów (1)' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /na liście 1/ })).toBeTruthy();
  });

  it('opens and closes the drawer by button, backdrop, and Escape', () => {
    const { container } = renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
    const dialog = container.querySelector('.shopping-drawer')!;
    expect(dialog.className).toContain('is-open');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog.className).not.toContain('is-open');
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
    fireEvent.click(container.querySelector('.shopping-backdrop')!);
    expect(dialog.className).not.toContain('is-open');
  });

  it('shows the empty state', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
    expect(screen.getByText('Twoja lista zakupów jest pusta')).toBeTruthy();
  });

  it('shows the cart total and estimated savings', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));

    expect(screen.getByText('Suma koszyka')).toBeTruthy();
    expect(screen.getByText(/15,00\s*zł/)).toBeTruthy();
    expect(screen.getByText('Szacowana oszczędność')).toBeTruthy();
    expect(screen.getByText(/^5,00\s*zł$/)).toBeTruthy();
  });

  it('explains when savings are calculated for only part of the list', () => {
    renderApp([offer, offerWithoutReferencePrice]);
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(
      screen.getByRole('button', { name: /Dodaj do listy: Produkt bez ceny odniesienia/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));

    expect(screen.getByText('(obliczono dla 1 z 2 produktów)')).toBeTruthy();
  });

  it('explains how many items are needed to activate a multi-buy price', () => {
    renderApp([multiBuyOffer]);
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Rogalik croissant/ }));
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));

    expect(
      screen.getByText('Dodaj jeszcze 3 szt., aby aktywować cenę promocyjną'),
    ).toBeTruthy();
    const drawer = within(screen.getByRole('dialog', { name: /Twoja lista zakupów/ }));
    expect(drawer.getByText(/^0,99\s*zł$/)).toBeTruthy();
    expect(drawer.getByText(/^0,00\s*zł$/)).toBeTruthy();
  });

  it('labels the promotional price when a multi-buy offer has no known regular price', () => {
    renderApp([multiBuyOfferWithoutRegularPrice]);
    fireEvent.click(
      screen.getByRole('button', { name: /Dodaj do listy: Mleko UHT Uchate Polmlek/ }),
    );
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));

    const drawer = within(screen.getByRole('dialog', { name: /Twoja lista zakupów/ }));
    expect(
      drawer.getByText(
        'Brak ceny regularnej — pokazano cenę promocyjną (wymagane 6 szt.)',
      ),
    ).toBeTruthy();
    expect(drawer.getByText('Suma koszyka').parentElement?.textContent).toMatch(/1,99\s*zł/);
    expect(drawer.getByText('(obliczono dla 0 z 1 produktów)')).toBeTruthy();
  });

  it('downloads the checklist on desktop even when the Web Share API exists', async () => {
    const restorePointer = mockPointerCoarse(false);
    const download = mockFileDownloads();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    try {
      renderApp();
      fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
      fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
      expect(screen.getByRole('button', { name: 'Kopiuj' })).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Pobierz .txt' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Pobierz .txt' }));

      expect(share).not.toHaveBeenCalled();
      expect(download.createObjectURL).toHaveBeenCalledOnce();
      expect(download.blob).toBeInstanceOf(Blob);
      expect(download.blob?.type).toBe('text/plain;charset=utf-8');
      expect(download.downloads).toEqual([
        { href: 'blob:shopping-list', filename: 'lista-zakupow.txt' },
      ]);
      expect(await readBlob(download.blob!)).toContain(
        '☐ Kawa testowa × 1 — 7,50 zł (oszczędzasz 2,50 zł)',
      );
      await waitFor(() =>
        expect(download.revokeObjectURL).toHaveBeenCalledWith('blob:shopping-list'),
      );
    } finally {
      restorePointer();
      download.restore();
    }
  });

  it('uses the Web Share API on touch devices', async () => {
    const restorePointer = mockPointerCoarse(true);
    const download = mockFileDownloads();
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    try {
      renderApp();
      fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
      fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
      expect(screen.getByRole('button', { name: 'Udostępnij' })).toBeTruthy();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Udostępnij' }));
        await Promise.resolve();
      });

      expect(share).toHaveBeenCalledWith({
        title: 'Lista zakupów — Promki dla studenta',
        text: expect.stringContaining('☐ Kawa testowa × 1 — 7,50 zł (oszczędzasz 2,50 zł)'),
      });
      expect(download.createObjectURL).not.toHaveBeenCalled();
    } finally {
      restorePointer();
      download.restore();
    }
  });

  it('downloads the checklist on touch devices when native sharing is unavailable', async () => {
    const restorePointer = mockPointerCoarse(true);
    const download = mockFileDownloads();
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    try {
      renderApp();
      fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
      fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
      expect(screen.getByRole('button', { name: 'Pobierz .txt' })).toBeTruthy();

      fireEvent.click(screen.getByRole('button', { name: 'Pobierz .txt' }));

      expect(download.createObjectURL).toHaveBeenCalledOnce();
      expect(download.downloads).toEqual([
        { href: 'blob:shopping-list', filename: 'lista-zakupow.txt' },
      ]);
      expect(download.blob?.type).toBe('text/plain;charset=utf-8');
      await waitFor(() =>
        expect(download.revokeObjectURL).toHaveBeenCalledWith('blob:shopping-list'),
      );
    } finally {
      restorePointer();
      download.restore();
    }
  });

  it('does not download when a touch user cancels native sharing', async () => {
    const restorePointer = mockPointerCoarse(true);
    const download = mockFileDownloads();
    const share = vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError'));
    Object.defineProperty(navigator, 'share', { configurable: true, value: share });
    try {
      renderApp();
      fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
      fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Udostępnij' }));
        await Promise.resolve();
      });

      expect(share).toHaveBeenCalledOnce();
      expect(download.createObjectURL).not.toHaveBeenCalled();
    } finally {
      restorePointer();
      download.restore();
    }
  });

  it('copies directly from the Copy button and confirms the action', async () => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Kopiuj' }));
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('☐ Kawa testowa × 1 — 7,50 zł (oszczędzasz 2,50 zł)'),
    );
    await waitFor(() => expect(screen.getByRole('button', { name: '✓ Skopiowano!' })).toBeTruthy());
  });

  it('changes quantity, removes one product, and clears all items', () => {
    renderApp();
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
    const drawer = within(screen.getByRole('dialog', { name: 'Twoja lista zakupów' }));
    expect(drawer.getByLabelText('Ilość: 2')).toBeTruthy();
    fireEvent.click(drawer.getByRole('button', { name: 'Zmniejsz ilość: Kawa testowa' }));
    expect(drawer.getByLabelText('Ilość: 1')).toBeTruthy();
    fireEvent.click(drawer.getByRole('button', { name: 'Zwiększ ilość: Kawa testowa' }));
    expect(drawer.getByLabelText('Ilość: 2')).toBeTruthy();
    fireEvent.click(drawer.getByRole('button', { name: 'Usuń: Kawa testowa' }));
    expect(drawer.getByText('Twoja lista zakupów jest pusta')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Dodaj do listy: Kawa testowa/ }));
    fireEvent.click(screen.getByRole('button', { name: /Otwórz listę zakupów/ }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Twoja lista zakupów' })).getByRole('button', {
        name: 'Wyczyść listę',
      }),
    );
    expect(screen.getByText('Twoja lista zakupów jest pusta')).toBeTruthy();
  });
});
