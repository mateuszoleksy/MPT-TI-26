import { describe, expect, test } from 'vitest';
import {
  SHOPPING_LIST_STORAGE_KEY,
  addShoppingListItem,
  calculateShoppingListSummary,
  changeShoppingListItemQuantity,
  clearShoppingList,
  createEmptyShoppingList,
  formatShoppingListAsChecklist,
  readShoppingList,
  removeShoppingListItem,
  setShoppingListItemQuantity,
  writeShoppingList,
  type ShoppingListStorage,
  type ShoppingListState,
} from './shoppingList.js';

function createStorage(initial: Record<string, string> = {}): ShoppingListStorage & {
  values: Map<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
}

const item = {
  offerId: 'offer-1',
  name: 'Kawa mielona',
  store: 'biedronka' as const,
  pricePromo: 12.99,
  priceRegular: 16.99,
  pricePrevious: null,
  unit: 'kg',
  unitQuantity: 0.25,
  imageUrl: 'https://example.com/kawa.jpg',
  validFrom: '2026-12-01',
  validTo: '2026-12-07',
};

describe('shopping-list operations', () => {
  test('uses the reference price until a multi-buy minimum quantity is reached', () => {
    const multiBuyItem = (quantity: number) => ({
      ...item,
      pricePromo: 0.89,
      priceRegular: 0.99,
      pricePrevious: null,
      conditions: 'Przy zakupie 4 szt.',
      quantity,
    });

    const oneItem = multiBuyItem(1);
    expect(calculateShoppingListSummary([oneItem])).toMatchObject({
      totalPriceGrosze: 99,
      totalSavingsGrosze: 0,
    });

    const fourItems = multiBuyItem(4);
    const summary = calculateShoppingListSummary([fourItems]);
    expect(summary).toMatchObject({
      totalPriceGrosze: 356,
      totalSavingsGrosze: 40,
    });
    expect(
      formatShoppingListAsChecklist([oneItem], calculateShoppingListSummary([oneItem])),
    ).toContain(
      '☐ Kawa mielona × 1 — 0,99 zł (dodaj jeszcze 3 szt., aby aktywować cenę promocyjną)',
    );
  });

  test('summarizes prices in rounded grosze and prefers regular over previous price', () => {
    const summary = calculateShoppingListSummary([
      { ...item, pricePromo: 1.006, priceRegular: 2.005, pricePrevious: 3.99, quantity: 2 },
      {
        ...item,
        offerId: 'offer-2',
        pricePromo: 0.995,
        priceRegular: null,
        pricePrevious: null,
        quantity: 3,
      },
    ]);

    expect(summary).toEqual({
      totalPriceGrosze: 502,
      totalSavingsGrosze: 200,
      itemsWithKnownSavingsCount: 1,
      totalItemsCount: 2,
      totalQuantity: 5,
    });
  });

  test('formats a checklist grouped by store with per-item and total savings', () => {
    const items = [
      { ...item, name: 'Rogalik croissant', pricePromo: 1.49, priceRegular: 1.79, quantity: 2 },
      {
        ...item,
        offerId: 'offer-2',
        name: 'Mleko',
        store: 'lidl' as const,
        pricePromo: 2.5,
        priceRegular: null,
        pricePrevious: null,
        quantity: 2,
      },
    ];
    const summary = calculateShoppingListSummary(items);

    expect(formatShoppingListAsChecklist(items, summary)).toBe(
      [
        'Lista zakupów — Promki dla studenta',
        '',
        'Biedronka:',
        '☐ Rogalik croissant × 2 — 2,98 zł (oszczędzasz 0,60 zł)',
        '',
        'Lidl:',
        '☐ Mleko × 2 — 5,00 zł',
        '',
        'Razem: 7,98 zł | Szacowana oszczędność: 0,60 zł',
      ].join('\n'),
    );
  });

  test('adds items and increases quantity when the same offer is added again', () => {
    const first = addShoppingListItem(createEmptyShoppingList(), item);
    const duplicate = addShoppingListItem(first, { ...item, quantity: 2 });

    expect(duplicate.items).toHaveLength(1);
    expect(duplicate.items[0]).toMatchObject({ offerId: 'offer-1', quantity: 3 });
    expect(first.items[0].quantity).toBe(1);
  });

  test('sets and changes quantity, removing the item when quantity reaches zero', () => {
    const initial = addShoppingListItem(createEmptyShoppingList(), item);

    expect(setShoppingListItemQuantity(initial, 'offer-1', 4).items[0].quantity).toBe(4);
    expect(changeShoppingListItemQuantity(initial, 'offer-1', 2).items[0].quantity).toBe(3);
    expect(changeShoppingListItemQuantity(initial, 'offer-1', -1).items).toEqual([]);
    expect(setShoppingListItemQuantity(initial, 'offer-1', 0).items).toEqual([]);
    expect(() => setShoppingListItemQuantity(initial, 'offer-1', 1.5)).toThrow(RangeError);
  });

  test('removes one item and clears the whole list', () => {
    const withItems = addShoppingListItem(addShoppingListItem(createEmptyShoppingList(), item), {
      ...item,
      offerId: 'offer-2',
      name: 'Herbata',
    });

    expect(
      removeShoppingListItem(withItems, 'offer-1').items.map(({ offerId }) => offerId),
    ).toEqual(['offer-2']);
    expect(clearShoppingList()).toEqual({ items: [] });
  });
});

describe('shopping-list storage', () => {
  test('writes and reads a validated list from storage', () => {
    const storage = createStorage();
    const state = addShoppingListItem(createEmptyShoppingList(), item);

    expect(writeShoppingList(state, storage)).toEqual({ ok: true });
    expect(storage.values.has(SHOPPING_LIST_STORAGE_KEY)).toBe(true);
    expect(readShoppingList(storage)).toEqual({ state });
  });

  test('returns an empty list with an explicit error for corrupt or unavailable storage', () => {
    const corrupt = createStorage({ [SHOPPING_LIST_STORAGE_KEY]: '{not json' });
    expect(readShoppingList(corrupt)).toEqual({
      state: createEmptyShoppingList(),
      error: 'invalid-data',
    });
    expect(readShoppingList(null)).toEqual({
      state: createEmptyShoppingList(),
      error: 'unavailable',
    });
  });

  test('rejects invalid records and reports storage access failures', () => {
    const invalid = createStorage({
      [SHOPPING_LIST_STORAGE_KEY]: JSON.stringify({ items: [{ ...item, quantity: 0 }] }),
    });
    expect(readShoppingList(invalid).error).toBe('invalid-data');

    const failingStorage: ShoppingListStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(readShoppingList(failingStorage).error).toBe('read-failed');

    const state: ShoppingListState = { items: [] };
    expect(writeShoppingList(state, failingStorage)).toEqual({ ok: false, error: 'write-failed' });
    expect(writeShoppingList(state, null)).toEqual({ ok: false, error: 'unavailable' });
  });
});
