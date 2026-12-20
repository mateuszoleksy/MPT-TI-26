// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['offers', `page=1&pageSize=48&sort=price&activeOn=${warsawDate()}`], {
    items: [offer],
    total: 1,
  });
  return render(
    <QueryClientProvider client={client}>
      <App />
    </QueryClientProvider>,
  );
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
