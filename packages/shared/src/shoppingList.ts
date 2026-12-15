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
  unit: z.string().nullable(),
  unitQuantity: z.number().finite().positive().nullable(),
  quantity: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  imageUrl: z.string().url().nullable(),
  validFrom: z.string().date(),
  validTo: z.string().date(),
});
export type ShoppingListItem = z.infer<typeof ShoppingListItemSchema>;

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
