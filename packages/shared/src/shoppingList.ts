import { z } from 'zod';
import { StoreSchema } from './stores.js';

export const SHOPPING_LIST_STORAGE_KEY = 'promo-shopping-list';

export const ShoppingListItemSchema = z.object({
  offerId: z.string().min(1),
  name: z.string().min(1),
  store: StoreSchema,
  pricePromo: z.number().finite().nonnegative(),
  priceRegular: z.number().finite().nonnegative().nullable(),
  pricePrevious: z.number().finite().nonnegative().nullable(),
  conditions: z.string().nullable().optional(),
  requiredQuantity: z.number().int().positive().optional(),
  unit: z.string().nullable(),
  unitQuantity: z.number().finite().positive().nullable(),
  quantity: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  imageUrl: z.string().url().nullable(),
  validFrom: z.string().date(),
  validTo: z.string().date(),
});
export type ShoppingListItem = z.infer<typeof ShoppingListItemSchema>;

export function getShoppingListRequiredQuantity(
  item: Pick<ShoppingListItem, 'conditions' | 'requiredQuantity'>,
): number {
  if (item.requiredQuantity && item.requiredQuantity > 1) return item.requiredQuantity;
  const match = item.conditions?.match(/\bprzy\s+zakupie\s+(\d+)\s*(?:szt(?:uk)?\.?)?/i);
  const quantity = match ? Number(match[1]) : 1;
  return Number.isSafeInteger(quantity) && quantity > 1 ? quantity : 1;
}

export const ShoppingListItemInputSchema = ShoppingListItemSchema.omit({
  quantity: true,
}).extend({
  quantity: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional(),
});
export type ShoppingListItemInput = z.input<typeof ShoppingListItemInputSchema>;

export const ShoppingListStateSchema = z
  .object({
    items: z.array(ShoppingListItemSchema),
  })
  .refine((state) => new Set(state.items.map((item) => item.offerId)).size === state.items.length);
export type ShoppingListState = z.infer<typeof ShoppingListStateSchema>;

export type ShoppingListSummary = {
  totalPriceGrosze: number;
  totalSavingsGrosze: number;
  itemsWithKnownSavingsCount: number;
  totalItemsCount: number;
  totalQuantity: number;
};

export function calculateShoppingListSummary(
  items: readonly ShoppingListItem[],
): ShoppingListSummary {
  return items.reduce<ShoppingListSummary>(
    (summary, item) => {
      const promoGrosze = Math.round(item.pricePromo * 100);
      const referencePrice = item.priceRegular ?? item.pricePrevious;
      const belowRequiredQuantity = item.quantity < getShoppingListRequiredQuantity(item);
      const needsMoreItems = belowRequiredQuantity && referencePrice !== null;
      const chargedGrosze = needsMoreItems ? Math.round(referencePrice * 100) : promoGrosze;
      const savingsGrosze =
        referencePrice === null || needsMoreItems
          ? 0
          : Math.max(0, Math.round(referencePrice * 100) - promoGrosze);

      summary.totalPriceGrosze += chargedGrosze * item.quantity;
      summary.totalSavingsGrosze += savingsGrosze * item.quantity;
      summary.totalItemsCount += 1;
      summary.totalQuantity += item.quantity;
      if (referencePrice !== null) summary.itemsWithKnownSavingsCount += 1;
      return summary;
    },
    {
      totalPriceGrosze: 0,
      totalSavingsGrosze: 0,
      itemsWithKnownSavingsCount: 0,
      totalItemsCount: 0,
      totalQuantity: 0,
    },
  );
}

function formatGrosze(grosze: number): string {
  return `${new Intl.NumberFormat('pl-PL', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(grosze / 100)} zł`;
}

export function formatShoppingListAsChecklist(
  items: readonly ShoppingListItem[],
  summary: ShoppingListSummary,
): string {
  const lines = ['Lista zakupów — Promki dla studenta', ''];
  const storeNames = { biedronka: 'Biedronka', lidl: 'Lidl' } as const;

  for (const store of ['biedronka', 'lidl'] as const) {
    const storeItems = items.filter((item) => item.store === store);
    if (storeItems.length === 0) continue;

    lines.push(`${storeNames[store]}:`);
    for (const item of storeItems) {
      const promoGrosze = Math.round(item.pricePromo * 100) * item.quantity;
      const referencePrice = item.priceRegular ?? item.pricePrevious;
      const requiredQuantity = getShoppingListRequiredQuantity(item);
      const belowRequiredQuantity = item.quantity < requiredQuantity;
      const needsMoreItems = belowRequiredQuantity && referencePrice !== null;
      const chargedGrosze = needsMoreItems
        ? Math.round(referencePrice * 100) * item.quantity
        : promoGrosze;
      const savingsGrosze =
        referencePrice === null || needsMoreItems
          ? null
          : Math.max(0, Math.round(referencePrice * 100) - Math.round(item.pricePromo * 100)) *
            item.quantity;
      const savings =
        savingsGrosze === null
          ? ''
          : ` (oszczędzasz ${formatGrosze(savingsGrosze)})`;
      const quantityHint = belowRequiredQuantity
        ? referencePrice === null
          ? ` (Brak ceny regularnej — pokazano cenę promocyjną (wymagane ${requiredQuantity} szt.))`
          : ` (dodaj jeszcze ${requiredQuantity - item.quantity} szt., aby aktywować cenę promocyjną)`
        : '';
      lines.push(
        `☐ ${item.name} × ${item.quantity} — ${formatGrosze(chargedGrosze)}${savings}${quantityHint}`,
      );
    }
    lines.push('');
  }

  lines.push(
    `Razem: ${formatGrosze(summary.totalPriceGrosze)} | Szacowana oszczędność: ${formatGrosze(summary.totalSavingsGrosze)}`,
  );
  return lines.join('\n');
}

export type ShoppingListStorageError =
  'unavailable' | 'read-failed' | 'write-failed' | 'invalid-data';

export type ShoppingListStorage = Pick<Storage, 'getItem' | 'setItem'>;

export type ShoppingListReadResult =
  | { state: ShoppingListState; error?: never }
  | { state: ShoppingListState; error: ShoppingListStorageError };

export type ShoppingListWriteResult = { ok: true } | { ok: false; error: ShoppingListStorageError };

function getBrowserStorage(): ShoppingListStorage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function createEmptyShoppingList(): ShoppingListState {
  return { items: [] };
}

export function addShoppingListItem(
  state: ShoppingListState,
  input: ShoppingListItemInput,
): ShoppingListState {
  const item = ShoppingListItemInputSchema.parse(input);
  const quantity = item.quantity ?? 1;
  const existing = state.items.find((entry) => entry.offerId === item.offerId);

  if (existing) {
    return {
      items: state.items.map((entry) =>
        entry.offerId === item.offerId
          ? ShoppingListItemSchema.parse({ ...entry, quantity: entry.quantity + quantity })
          : entry,
      ),
    };
  }

  return {
    items: [...state.items, ShoppingListItemSchema.parse({ ...item, quantity })],
  };
}

export function setShoppingListItemQuantity(
  state: ShoppingListState,
  offerId: string,
  quantity: number,
): ShoppingListState {
  if (!Number.isSafeInteger(quantity)) {
    throw new RangeError('Shopping-list quantity must be a safe integer');
  }
  if (quantity <= 0) return removeShoppingListItem(state, offerId);

  return {
    items: state.items.map((item) => (item.offerId === offerId ? { ...item, quantity } : item)),
  };
}

export function changeShoppingListItemQuantity(
  state: ShoppingListState,
  offerId: string,
  delta: number,
): ShoppingListState {
  if (!Number.isSafeInteger(delta)) {
    throw new RangeError('Shopping-list quantity change must be a safe integer');
  }
  const item = state.items.find((entry) => entry.offerId === offerId);
  return item ? setShoppingListItemQuantity(state, offerId, item.quantity + delta) : state;
}

export function removeShoppingListItem(
  state: ShoppingListState,
  offerId: string,
): ShoppingListState {
  return { items: state.items.filter((item) => item.offerId !== offerId) };
}

export function clearShoppingList(): ShoppingListState {
  return createEmptyShoppingList();
}

export function readShoppingList(
  storage: ShoppingListStorage | null = getBrowserStorage(),
): ShoppingListReadResult {
  if (!storage) return { state: createEmptyShoppingList(), error: 'unavailable' };

  let serialized: string | null;
  try {
    serialized = storage.getItem(SHOPPING_LIST_STORAGE_KEY);
  } catch {
    return { state: createEmptyShoppingList(), error: 'read-failed' };
  }

  if (serialized === null) return { state: createEmptyShoppingList() };

  let data: unknown;
  try {
    data = JSON.parse(serialized);
  } catch {
    return { state: createEmptyShoppingList(), error: 'invalid-data' };
  }

  const parsed = ShoppingListStateSchema.safeParse(data);
  return parsed.success
    ? { state: parsed.data }
    : { state: createEmptyShoppingList(), error: 'invalid-data' };
}

export function writeShoppingList(
  state: ShoppingListState,
  storage: ShoppingListStorage | null = getBrowserStorage(),
): ShoppingListWriteResult {
  if (!storage) return { ok: false, error: 'unavailable' };

  const parsed = ShoppingListStateSchema.safeParse(state);
  if (!parsed.success) return { ok: false, error: 'invalid-data' };

  try {
    storage.setItem(SHOPPING_LIST_STORAGE_KEY, JSON.stringify(parsed.data));
    return { ok: true };
  } catch {
    return { ok: false, error: 'write-failed' };
  }
}
