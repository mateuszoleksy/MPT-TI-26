import { useCallback, useEffect, useState } from 'react';
import {
  addShoppingListItem,
  changeShoppingListItemQuantity,
  clearShoppingList,
  createEmptyShoppingList,
  readShoppingList,
  removeShoppingListItem,
  setShoppingListItemQuantity,
  writeShoppingList,
  type ShoppingListItemInput,
  type ShoppingListState,
  type ShoppingListStorageError,
} from '@promo/shared';

export function useShoppingList() {
  const [state, setState] = useState<ShoppingListState>(createEmptyShoppingList);
  const [storageError, setStorageError] = useState<ShoppingListStorageError | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    const result = readShoppingList();
    setState(result.state);
    setStorageError(result.error ?? null);
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || !hasChanges) return;
    const result = writeShoppingList(state);
    setStorageError(result.ok ? null : result.error);
  }, [hasChanges, hydrated, state]);

  const update = useCallback((updater: (current: ShoppingListState) => ShoppingListState) => {
    setState(updater);
    setHasChanges(true);
  }, []);

  const addItem = useCallback(
    (item: ShoppingListItemInput) => {
      update((current) => addShoppingListItem(current, item));
    },
    [update],
  );

  const setQuantity = useCallback(
    (offerId: string, quantity: number) => {
      update((current) => setShoppingListItemQuantity(current, offerId, quantity));
    },
    [update],
  );

  const incrementQuantity = useCallback(
    (offerId: string, delta = 1) => {
      update((current) => changeShoppingListItemQuantity(current, offerId, delta));
    },
    [update],
  );

  const removeItem = useCallback(
    (offerId: string) => {
      update((current) => removeShoppingListItem(current, offerId));
    },
    [update],
  );

  const clear = useCallback(() => {
    update(() => clearShoppingList());
  }, [update]);

  return {
    items: state.items,
    totalQuantity: state.items.reduce((total, item) => total + item.quantity, 0),
    addItem,
    setQuantity,
    incrementQuantity,
    removeItem,
    clear,
    storageError,
  };
}
