import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { expect, test, vi } from 'vitest';
import { SHOPPING_LIST_STORAGE_KEY } from '@promo/shared';
import { useShoppingList } from '../src/hooks/useShoppingList.js';

test('hydrates persisted items, reacts to operations, and persists updates', async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' });
  const item = {
    offerId: 'offer-1',
    name: 'Kawa mielona',
    store: 'biedronka' as const,
    pricePromo: 12.99,
    priceRegular: 16.99,
    pricePrevious: null,
    unit: 'kg',
    unitQuantity: 0.25,
    quantity: 2,
    imageUrl: null,
    validFrom: '2026-12-01',
    validTo: '2026-12-07',
  };
  dom.window.localStorage.setItem(SHOPPING_LIST_STORAGE_KEY, JSON.stringify({ items: [item] }));

  vi.stubGlobal('window', dom.window);
  vi.stubGlobal('document', dom.window.document);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);
  let list: ReturnType<typeof useShoppingList> | undefined;

  function Probe() {
    list = useShoppingList();
    return createElement('span', null, String(list.totalQuantity));
  }

  try {
    await act(async () => root.render(createElement(Probe)));
    expect(list?.items).toHaveLength(1);
    expect(list?.totalQuantity).toBe(2);

    await act(async () => list?.incrementQuantity('offer-1'));
    expect(list?.totalQuantity).toBe(3);
    expect(
      JSON.parse(dom.window.localStorage.getItem(SHOPPING_LIST_STORAGE_KEY)!).items[0].quantity,
    ).toBe(3);

    await act(async () => list?.clear());
    expect(list?.items).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    dom.window.close();
  }
});
