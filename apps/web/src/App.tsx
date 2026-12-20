import React, { useEffect, useRef, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  detectedConditionLabels,
  deduplicateOffers,
  getQuickCategoryLabel,
  warsawDate,
  type QuickCategory,
  type SourceOffer as Offer,
} from '@promo/shared';
import { PromotionValidity } from './components/PromotionValidity';
import { OfferImage } from './components/OfferImage';
import { SearchModal, type SearchFilters } from './components/SearchModal';
import { useShoppingList } from './hooks/useShoppingList';
import './shopping-list.css';
import { AuthNav } from './components/AuthNav';

function formatPrice(value: number): string {
  return value.toFixed(2).replace('.', ',') + ' zł';
}

const urlParams = () =>
  new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);

function initialDate(): string {
  const value = urlParams().get('activeOn');
  if (value && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const parsed = new Date(`${value}T00:00:00Z`);
    if (!Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value) {
      return value;
    }
  }
  return warsawDate();
}

type PageToken = number | 'ellipsis';

function pageTokens(current: number, total: number): PageToken[] {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);

  const pages = new Set([1, total, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((page) => pages.add(page));
  if (current >= total - 2) [total - 3, total - 2, total - 1].forEach((page) => pages.add(page));

  const sorted = [...pages].filter((page) => page >= 1 && page <= total).sort((a, b) => a - b);
  return sorted.flatMap((page, index) => {
    const previous = sorted[index - 1];
    return index > 0 && page - previous > 1 ? ['ellipsis' as const, page] : [page];
  });
}

export function App() {
  const shoppingList = useShoppingList();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState(() => urlParams().get('q') ?? '');

  const [store, setStore] = useState(() => {
    const value = urlParams().get('store');
    return value === 'biedronka' || value === 'lidl' ? value : 'all';
  });

  const [maxPrice, setMaxPrice] = useState(() => {
    const value = urlParams().get('maxPrice') ?? '';
    return value.trim() && Number.isFinite(Number(value)) && Number(value) >= 0 ? value : '';
  });

  const [noApp, setNoApp] = useState(() => urlParams().get('excludeAppOnly') === 'true');

  const [sort, setSort] = useState(() => {
    const value = urlParams().get('sort');
    return value === 'validTo' || value === 'relevance'
      ? value
      : urlParams().get('q')?.trim()
        ? 'relevance'
        : 'price';
  });

  const [selectedDate, setSelectedDate] = useState(initialDate);
  const [quickCategory, setQuickCategory] = useState<QuickCategory | ''>(() => {
    const value = urlParams().get('quickCategory');
    return value && ['student', 'healthy', 'dairy', 'bakery', 'meat'].includes(value)
      ? (value as QuickCategory)
      : '';
  });

  const [page, setPage] = useState(() => {
    const value = Number(urlParams().get('page'));
    return Number.isSafeInteger(value) && value > 0 ? value : 1;
  });
  const [pageSize, setPageSize] = useState(() => {
    const value = Number(urlParams().get('pageSize'));
    return value === 24 || value === 48 || value === 96 ? value : 48;
  });
  const searchTriggerRef = useRef<HTMLButtonElement>(null);

  const closeSearch = React.useCallback(() => {
    setSearchOpen(false);
    window.setTimeout(() => searchTriggerRef.current?.focus(), 0);
  }, []);

  const applySearchFilters = React.useCallback((filters: SearchFilters) => {
    setSearch(filters.search);
    setStore(filters.store);
    setMaxPrice(filters.maxPrice);
    setSort(filters.sort);
    setSelectedDate(filters.selectedDate);
    setNoApp(filters.noApp);
    setQuickCategory(filters.quickCategory);
    setPage(1);
    setSearchOpen(false);
  }, []);

  useEffect(() => {
    const openWithShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', openWithShortcut);
    return () => window.removeEventListener('keydown', openWithShortcut);
  }, []);

  const params = new URLSearchParams({
    page: String(page),
    pageSize: String(pageSize),
    sort,
    activeOn: selectedDate,
  });

  if (search.trim()) params.set('q', search.trim());
  if (store !== 'all') params.set('store', store);
  if (maxPrice) params.set('maxPrice', maxPrice);
  if (noApp) params.set('excludeAppOnly', 'true');
  if (quickCategory) params.set('quickCategory', quickCategory);

  // Synchronizacja filtrów z adresem URL.
  useEffect(() => {
    const params = new URLSearchParams();

    if (search.trim()) params.set('q', search.trim());
    if (store !== 'all') params.set('store', store);
    if (maxPrice) params.set('maxPrice', maxPrice);
    if (noApp) params.set('excludeAppOnly', 'true');
    if (quickCategory) params.set('quickCategory', quickCategory);
    if (pageSize !== 48) params.set('pageSize', String(pageSize));
    if (sort !== 'price') params.set('sort', sort);
    if (selectedDate !== warsawDate()) {
      params.set('activeOn', selectedDate);
    }
    if (page !== 1) params.set('page', String(page));

    const query = params.toString();

    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}${query ? `?${query}` : ''}${window.location.hash}`,
    );
  }, [search, store, maxPrice, noApp, sort, selectedDate, page, quickCategory, pageSize]);

  const { data, isFetching, error } = useQuery({
    queryKey: ['offers', params.toString()],
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,

    queryFn: async ({ signal }): Promise<{ items: Offer[]; total: number }> => {
      const api = (import.meta.env.VITE_API_URL ?? '').replace(/\/$/, '');
      const res = await fetch(`${api}/api/offers?${params}`, { signal });

      if (!res.ok) throw new Error(`API error ${res.status}`);

      return res.json();
    },
  });

  const offers = deduplicateOffers(data?.items ?? []);
  const total = data?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const firstResult = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastResult = Math.min(page * pageSize, total);
  const resultsRef = useRef<HTMLDivElement>(null);

  const changePage = (nextPage: number) => {
    setPage(nextPage);
    const resultsTop = (resultsRef.current?.getBoundingClientRect().top ?? 0) + window.scrollY - 20;
    window.scrollTo({ top: Math.max(0, resultsTop), behavior: 'smooth' });
  };

  const clearAllFilters = () => {
    setSearch('');
    setStore('all');
    setMaxPrice('');
    setNoApp(false);
    setSort('price');
    setSelectedDate(warsawDate());
    setQuickCategory('');
    setPageSize(48);
    setPage(1);
  };

  const activeFilters = [
    ...(search.trim()
      ? [
          {
            key: 'q',
            label: `Fraza: „${search.trim()}”`,
            onRemove: () => {
              setSearch('');
              setPage(1);
            },
          },
        ]
      : []),
    ...(store !== 'all'
      ? [
          {
            key: 'store',
            label: `Sklep: ${store === 'lidl' ? 'Lidl' : 'Biedronka'}`,
            onRemove: () => {
              setStore('all');
              setPage(1);
            },
          },
        ]
      : []),
    ...(maxPrice
      ? [
          {
            key: 'maxPrice',
            label: `Cena do: ${maxPrice} zł`,
            onRemove: () => {
              setMaxPrice('');
              setPage(1);
            },
          },
        ]
      : []),
    ...(sort !== 'price'
      ? [
          {
            key: 'sort',
            label: `Sortowanie: ${sort === 'relevance' ? 'trafność' : 'koniec oferty'}`,
            onRemove: () => {
              setSort('price');
              setPage(1);
            },
          },
        ]
      : []),
    ...(noApp
      ? [
          {
            key: 'noApp',
            label: 'Bez aplikacji',
            onRemove: () => {
              setNoApp(false);
              setPage(1);
            },
          },
        ]
      : []),
    ...(selectedDate !== warsawDate()
      ? [
          {
            key: 'date',
            label: `Data: ${selectedDate}`,
            onRemove: () => {
              setSelectedDate(warsawDate());
              setPage(1);
            },
          },
        ]
      : []),
    ...(quickCategory
      ? [
          {
            key: 'quickCategory',
            label: `Kategoria: ${getQuickCategoryLabel(quickCategory)}`,
            onRemove: () => {
              setQuickCategory('');
              setPage(1);
            },
          },
        ]
      : []),
  ];

  useEffect(() => {
    if (!drawerOpen) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [drawerOpen]);

  return (
    <>
      <nav className="navbar bg-white border-bottom mb-4">
        <div className="container">
          <span className="navbar-brand fw-bold mb-0">Promki dla studenta</span>
          <div className="d-flex align-items-center gap-3">
            <span className="text-body-secondary small d-none d-xl-inline">
              Promocje z Biedronki i Lidla w jednym miejscu
            </span>
            <button
              ref={searchTriggerRef}
              type="button"
              className={`search-launcher ${activeFilters.length ? 'has-active-filters' : ''}`}
              aria-label="Szukaj promocji (Ctrl+K)"
              onClick={() => setSearchOpen(true)}
            >
              <svg
                width="19"
                height="19"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <circle cx="10.8" cy="10.8" r="6.8" />
                <path d="m16 16 4.5 4.5" />
              </svg>
              <span className="search-launcher-label">Szukaj promocji…</span>
              <kbd className="search-launcher-shortcut">Ctrl K</kbd>
              {activeFilters.length > 0 && (
                <span className="search-launcher-status" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="btn btn-outline-success shopping-trigger"
              aria-label={`Otwórz listę zakupów (${shoppingList.totalQuantity})`}
              onClick={() => setDrawerOpen(true)}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                aria-hidden="true"
              >
                <path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 1.9-1.4L22 8H6" />
                <circle cx="10" cy="21" r="1" />
                <circle cx="18" cy="21" r="1" />
              </svg>
              <span className="d-none d-sm-inline">Lista zakupów</span>
              <span className="shopping-count" aria-live="polite">
                {shoppingList.totalQuantity}
              </span>
            </button>
            <AuthNav />
          </div>
        </div>
      </nav>

      {searchOpen && (
        <SearchModal
          initial={{
            search: '',
            store: 'all',
            maxPrice: '',
            sort: 'price',
            selectedDate: warsawDate(),
            noApp: false,
            quickCategory: '',
          }}
          today={warsawDate()}
          onClose={closeSearch}
          onApply={applySearchFilters}
        />
      )}

      {activeFilters.length > 0 && (
        <div className="container active-filters-header">
          <div className="active-filters" aria-label="Aktywne filtry">
            <span className="active-filters-label">Aktywne filtry</span>
            <div className="active-filter-list">
              {activeFilters.map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  className="active-filter-chip"
                  aria-label={`Usuń filtr ${filter.label}`}
                  onClick={filter.onRemove}
                >
                  {filter.label}
                  <span aria-hidden="true">×</span>
                </button>
              ))}
              <button type="button" className="clear-all-filters" onClick={clearAllFilters}>
                Wyczyść wszystkie
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="container pb-5">
        {error && (
          <div className={`alert ${data ? 'alert-warning' : 'alert-danger'}`}>
            {data
              ? 'Nie udało się odświeżyć ofert. Pokazano poprzednie dane.'
              : `Błąd: ${String(error)}`}
          </div>
        )}

        {offers.some((offer) => offer.recheckDue) && (
          <div className="alert alert-info py-2 small">
            Część danych oczekuje na ponowne sprawdzenie źródła.
          </div>
        )}

        <div className="d-flex flex-wrap justify-content-between align-items-baseline gap-2 mb-3">
          <h2 className="h5 mb-0">
            Znaleziono: {total}
            {isFetching && (
              <span
                role="status"
                className="spinner-border spinner-border-sm text-secondary ms-2"
                aria-label="Ładowanie…"
              />
            )}
          </h2>
          <small className="text-body-secondary">
            Dane pochodzą z gazetek. Sprawdź warunki przed zakupem.
          </small>
        </div>

        {data?.total === 0 && (
          <div className="alert alert-light border">
            Brak promocji obowiązujących w wybranym dniu.
            {noApp && ' Brak ofert z potwierdzonym brakiem wymogu aplikacji.'}
          </div>
        )}

        <div
          ref={resultsRef}
          className="row row-cols-1 row-cols-sm-2 row-cols-lg-3 row-cols-xl-4 g-3"
        >
          {offers.map((o) => {
            const labels = detectedConditionLabels(o);
            const quantity =
              shoppingList.items.find((item) => item.offerId === o.id)?.quantity ?? 0;

            const priceSuffix = o.priceQuantity
              ? ` / ${new Intl.NumberFormat('pl-PL').format(
                  o.priceQuantity.amount < 1
                    ? o.priceQuantity.amount * 1000
                    : o.priceQuantity.amount,
                )} ${
                  o.priceQuantity.amount < 1
                    ? o.priceQuantity.unit === 'kg'
                      ? 'g'
                      : 'ml'
                    : o.priceQuantity.unit
                }`
              : '';

            return (
              <div key={o.id} className="col">
                <div className="card h-100">
                  <div className="shopping-offer-image">
                    <OfferImage key={o.imageMatch?.imagePath ?? o.imageUrl} offer={o} />
                    <button
                      type="button"
                      className={`shopping-add-icon ${quantity ? 'is-added' : ''}`}
                      aria-label={
                        quantity
                          ? `Dodaj do listy: ${o.name}, na liście ${quantity}`
                          : `Dodaj do listy: ${o.name}`
                      }
                      title={
                        quantity ? `Na liście: ${quantity}. Dodaj kolejną sztukę` : 'Dodaj do listy'
                      }
                      onClick={() =>
                        shoppingList.addItem({
                          offerId: o.id,
                          name: o.name,
                          store: o.store,
                          pricePromo: o.reportedPrice,
                          priceRegular: o.priceRegular,
                          pricePrevious: o.pricePrevious ?? null,
                          unit: o.unit,
                          unitQuantity: o.unitQuantity,
                          imageUrl: o.imageUrl,
                          validFrom: o.validFrom,
                          validTo: o.validTo,
                        })
                      }
                    >
                      <svg
                        width="21"
                        height="21"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        aria-hidden="true"
                      >
                        <path d="M12 5v14M5 12h14" />
                      </svg>
                      {quantity > 0 && <span className="shopping-add-count">{quantity}</span>}
                    </button>
                  </div>
                  <div className="card-body d-flex flex-column">
                    <span
                      className="badge align-self-start mb-2"
                      style={{ background: o.store === 'lidl' ? '#0050aa' : '#e30613' }}
                    >
                      {o.store === 'lidl' ? 'Lidl' : 'Biedronka'}
                    </span>

                    <h3 className="h6 card-title mb-1">{o.name}</h3>

                    {o.unitQuantity !== null &&
                      o.unitQuantity > 0 &&
                      (o.unit === 'kg' || o.unit === 'l' || o.unit === 'szt') && (
                        <small className="text-body-secondary">
                          Ilość:{' '}
                          {new Intl.NumberFormat('pl-PL', {
                            maximumFractionDigits: 6,
                          }).format(
                            o.unit !== 'szt' && o.unitQuantity < 1
                              ? o.unitQuantity * 1000
                              : o.unitQuantity,
                          )}{' '}
                          {o.unit !== 'szt' && o.unitQuantity < 1
                            ? o.unit === 'kg'
                              ? 'g'
                              : 'ml'
                            : o.unit}
                        </small>
                      )}

                    <p className="fs-4 fw-bold mt-2 mb-0">
                      {formatPrice(o.reportedPrice)}
                      {priceSuffix}
                    </p>

                    {o.priceRegular !== null && o.priceRegular > o.reportedPrice && (
                      <small className="text-body-secondary">
                        Cena regularna:{' '}
                        <s>
                          {formatPrice(o.priceRegular)}
                          {priceSuffix}
                        </s>
                      </small>
                    )}

                    {o.pricePrevious != null && o.pricePrevious > o.reportedPrice && (
                      <small className="text-body-secondary">
                        Poprzednia cena: <s>{formatPrice(o.pricePrevious)}</s>
                      </small>
                    )}

                    <div className="d-flex flex-wrap gap-1 mt-2">
                      {labels.map((label) => (
                        <span
                          key={label}
                          className="badge text-bg-warning fw-normal text-wrap text-start"
                        >
                          {label}
                        </span>
                      ))}
                    </div>

                    {labels.length === 0 && o.offerKind !== 'price-reduction' && (
                      <small className="text-body-secondary fst-italic">
                        Warunki ceny nieustalone. Sprawdź gazetkę.
                      </small>
                    )}

                    {o.stale && <small className="text-danger">Dane nie zostały odświeżone</small>}

                    {/* MPT26-21: daty i status promocji */}
                    <div className="mt-auto">
                      <PromotionValidity period={o} onDate={selectedDate} />
                    </div>
                  </div>

                  <div className="card-footer bg-transparent small">
                    {(
                      o.sources ?? [
                        {
                          id: o.id,
                          sourceUrl: o.sourceUrl,
                        },
                      ]
                    ).map((source, index) => (
                      <span key={source.id}>
                        {index > 0 && ' · '}
                        <a href={source.sourceUrl} target="_blank" rel="noreferrer">
                          {(o.sources?.length ?? 0) > 1 ? `Źródło ${index + 1}` : 'Sprawdź źródło'}
                        </a>
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <nav className="results-pagination" aria-label="Strony wyników">
          <div className="pagination-summary" aria-live="polite">
            <strong>
              Strona {page} z {pageCount}
            </strong>
            <span>
              Pokazujesz {firstResult}–{lastResult} z {total} ofert
            </span>
          </div>
          <div className="pagination-size-control" role="group" aria-label="Ofert na stronę">
            {[24, 48, 96].map((size) => (
              <button
                key={size}
                type="button"
                className={`page-size-option ${pageSize === size ? 'is-selected' : ''}`}
                aria-label={`${size} ofert na stronę`}
                aria-pressed={pageSize === size}
                onClick={() => {
                  setPageSize(size);
                  setPage(1);
                }}
              >
                {size}
              </button>
            ))}
          </div>
          <div className="pagination-controls">
            <button
              type="button"
              className="pagination-direction"
              aria-label="Poprzednia strona"
              disabled={page <= 1}
              onClick={() => changePage(page - 1)}
            >
              <span aria-hidden="true">‹</span>
              <span className="direction-label">Poprzednia</span>
            </button>
            <div className="pagination-pages">
              {pageTokens(page, pageCount).map((token, index) =>
                token === 'ellipsis' ? (
                  <span
                    key={`ellipsis-${index}`}
                    className="pagination-ellipsis"
                    aria-hidden="true"
                  >
                    …
                  </span>
                ) : (
                  <button
                    key={token}
                    type="button"
                    className={`pagination-page ${page === token ? 'is-current' : ''}`}
                    aria-label={`Strona ${token}`}
                    aria-current={page === token ? 'page' : undefined}
                    onClick={() => changePage(token)}
                  >
                    {token}
                  </button>
                ),
              )}
            </div>
            <button
              type="button"
              className="pagination-direction"
              aria-label="Następna strona"
              disabled={page >= pageCount}
              onClick={() => changePage(page + 1)}
            >
              <span className="direction-label">Następna</span>
              <span aria-hidden="true">›</span>
            </button>
          </div>
        </nav>
      </main>
      <ShoppingListDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        list={shoppingList}
      />
    </>
  );
}

type ShoppingList = ReturnType<typeof useShoppingList>;
function ShoppingListDrawer({
  open,
  onClose,
  list,
}: {
  open: boolean;
  onClose: () => void;
  list: ShoppingList;
}) {
  return (
    <>
      <div
        className={`shopping-backdrop ${open ? 'is-open' : ''}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className={`shopping-drawer ${open ? 'is-open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label="Twoja lista zakupów"
        aria-hidden={!open}
      >
        <header className="shopping-drawer-header">
          <div>
            <h2>Twoja lista zakupów</h2>
            <p>
              {list.items.length} {list.items.length === 1 ? 'pozycja' : 'pozycji'} ·{' '}
              {list.totalQuantity} szt.
            </p>
          </div>
          <button
            type="button"
            className="btn-close"
            aria-label="Zamknij listę zakupów"
            onClick={onClose}
          />
        </header>
        {list.storageError && (
          <div className="alert alert-warning mx-3 py-2 small" role="status">
            Lista nie może zostać zapisana w tej przeglądarce.
          </div>
        )}
        <div className="shopping-drawer-content">
          {list.items.length === 0 ? (
            <div className="shopping-empty">
              <div className="empty-cart">
                <svg
                  width="42"
                  height="42"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  aria-hidden="true"
                >
                  <path d="M3 4h2l2.2 11.2a2 2 0 0 0 2 1.6h8.6a2 2 0 0 0 1.9-1.4L22 8H6" />
                  <circle cx="10" cy="21" r="1" />
                  <circle cx="18" cy="21" r="1" />
                </svg>
              </div>
              <h3>Twoja lista zakupów jest pusta</h3>
              <p>Kliknij „Dodaj do listy” przy wybranej promocji, aby zaplanować zakupy.</p>
            </div>
          ) : (
            list.items.map((item) => (
              <article className="shopping-item" key={item.offerId}>
                <div className="shopping-item-image">
                  <OfferImage
                    offer={{ name: item.name, imageUrl: item.imageUrl, imageMatch: undefined }}
                  />
                </div>
                <div className="shopping-item-details">
                  <span
                    className={`badge ${item.store === 'lidl' ? 'text-bg-primary' : 'text-bg-danger'}`}
                  >
                    {item.store === 'lidl' ? 'Lidl' : 'Biedronka'}
                  </span>
                  <h3>{item.name}</h3>
                  <strong>
                    {formatPrice(item.pricePromo)} <small>/ szt.</small>
                  </strong>
                  <div className="quantity-control">
                    <button
                      type="button"
                      aria-label={`Zmniejsz ilość: ${item.name}`}
                      onClick={() => list.incrementQuantity(item.offerId, -1)}
                    >
                      −
                    </button>
                    <span aria-label={`Ilość: ${item.quantity}`}>{item.quantity}</span>
                    <button
                      type="button"
                      aria-label={`Zwiększ ilość: ${item.name}`}
                      onClick={() => list.incrementQuantity(item.offerId, 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-light text-danger shopping-remove"
                  aria-label={`Usuń: ${item.name}`}
                  onClick={() => list.removeItem(item.offerId)}
                >
                  <svg
                    width="18"
                    height="18"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <path d="M4 7h16M10 11v6m4-6v6M5 7l1 14h12l1-14M9 7V4h6v3" />
                  </svg>
                </button>
              </article>
            ))
          )}
        </div>
        {list.items.length > 0 && (
          <footer className="shopping-drawer-footer">
            <span>
              Szacunkowa suma{' '}
              <strong>
                {formatPrice(
                  list.items.reduce((sum, item) => sum + item.pricePromo * item.quantity, 0),
                )}
              </strong>
            </span>
            <button type="button" className="btn btn-outline-danger" onClick={list.clear}>
              Wyczyść listę
            </button>
          </footer>
        )}
      </aside>
    </>
  );
}
