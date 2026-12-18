import { useEffect, useRef, useState, type FormEvent } from 'react';
import { quickCategories, type QuickCategory } from '@promo/shared';
import '../search-modal.css';

export type SearchFilters = {
  search: string;
  store: string;
  maxPrice: string;
  sort: string;
  selectedDate: string;
  noApp: boolean;
  quickCategory: QuickCategory | '';
};

type Props = {
  initial: SearchFilters;
  today: string;
  onClose: () => void;
  onApply: (filters: SearchFilters) => void;
};

const suggestions = ['masło', 'mleko', 'kawa', 'ser', 'croissant'];

export function SearchModal({ initial, today, onClose, onApply }: Props) {
  const [search, setSearch] = useState(initial.search);
  const [store, setStore] = useState(initial.store);
  const [maxPrice, setMaxPrice] = useState(initial.maxPrice);
  const [sort, setSort] = useState(initial.sort);
  const [sortTouched, setSortTouched] = useState(false);
  const [selectedDate, setSelectedDate] = useState(initial.selectedDate);
  const [noApp, setNoApp] = useState(initial.noApp);
  const [quickCategory, setQuickCategory] = useState(initial.quickCategory);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);

  const clearDraft = () => {
    setSearch('');
    setStore('all');
    setMaxPrice('');
    setSort('price');
    setSortTouched(false);
    setSelectedDate(today);
    setNoApp(false);
    setQuickCategory('');
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onApply({ search: search.trim(), store, maxPrice, sort, selectedDate, noApp, quickCategory });
  };

  return (
    <div
      className="search-modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Szukaj promocji"
      >
        <form onSubmit={submit}>
          <div className="search-modal-input-row">
            <svg
              width="22"
              height="22"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="10.8" cy="10.8" r="6.8" />
              <path d="m16 16 4.5 4.5" />
            </svg>
            <input
              ref={inputRef}
              type="search"
              aria-label="Produkt"
              placeholder="Czego szukasz?"
              value={search}
              onChange={(event) => {
                const value = event.target.value;
                setSearch(value);
                if (!sortTouched) setSort(value.trim() ? 'relevance' : 'price');
              }}
            />
            {search && (
              <button
                type="button"
                className="modal-search-clear"
                aria-label="Wyczyść wyszukiwanie"
                onClick={() => {
                  setSearch('');
                  if (!sortTouched) setSort('price');
                }}
              >
                ×
              </button>
            )}
            <button
              type="button"
              className="search-modal-close"
              aria-label="Zamknij wyszukiwanie"
              onClick={onClose}
            >
              ×
            </button>
          </div>

          <div className="search-modal-content">
            <div className="quick-categories" aria-label="Kategorie zakupów">
              {Object.entries(quickCategories).map(([key, category]) => (
                <button
                  key={key}
                  type="button"
                  className={`quick-category-chip ${quickCategory === key ? 'is-selected' : ''}`}
                  aria-pressed={quickCategory === key}
                  onClick={() =>
                    setQuickCategory(quickCategory === key ? '' : (key as QuickCategory))
                  }
                >
                  {category.label}
                </button>
              ))}
            </div>
            <div className="search-suggestions">
              <span>Popularne:</span>
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => {
                    setSearch(suggestion);
                    if (!sortTouched) setSort('relevance');
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>

            <div className="modal-filter-section">
              <span className="modal-section-label" id="modal-store-label">
                Sklep
              </span>
              <div
                className="store-pills modal-store-pills"
                role="group"
                aria-labelledby="modal-store-label"
              >
                <button
                  type="button"
                  className={`store-pill ${store === 'all' ? 'is-selected' : ''}`}
                  aria-pressed={store === 'all'}
                  onClick={() => setStore('all')}
                >
                  Wszystkie
                </button>
                <button
                  type="button"
                  className={`store-pill ${store === 'biedronka' ? 'is-selected' : ''}`}
                  aria-pressed={store === 'biedronka'}
                  onClick={() => setStore('biedronka')}
                >
                  <span className="store-dot biedronka-dot" aria-hidden="true" />
                  Biedronka
                </button>
                <button
                  type="button"
                  className={`store-pill ${store === 'lidl' ? 'is-selected' : ''}`}
                  aria-pressed={store === 'lidl'}
                  onClick={() => setStore('lidl')}
                >
                  <span className="store-dot lidl-dot" aria-hidden="true" />
                  Lidl
                </button>
              </div>
            </div>

            <div className="modal-filter-grid">
              <div>
                <label className="modal-section-label" htmlFor="modal-sort">
                  Sortowanie
                </label>
                <select
                  id="modal-sort"
                  className="form-select filter-control"
                  value={sort}
                  onChange={(event) => {
                    setSortTouched(true);
                    setSort(event.target.value);
                  }}
                >
                  <option value="relevance">Trafność</option>
                  <option value="price">Najniższa cena</option>
                  <option value="validTo">Koniec oferty</option>
                </select>
              </div>
              <div>
                <label className="modal-section-label" htmlFor="modal-max-price">
                  Maksymalna cena
                </label>
                <div className="input-group">
                  <input
                    id="modal-max-price"
                    type="number"
                    min="0"
                    className="form-control filter-control"
                    value={maxPrice}
                    onChange={(event) => setMaxPrice(event.target.value)}
                  />
                  <span className="input-group-text filter-suffix">zł</span>
                </div>
              </div>
              <div>
                <label className="modal-section-label" htmlFor="modal-date">
                  Promocje na dzień
                </label>
                <input
                  id="modal-date"
                  type="date"
                  className="form-control filter-control"
                  value={selectedDate}
                  onChange={(event) => {
                    if (event.target.value) setSelectedDate(event.target.value);
                  }}
                />
              </div>
              <label className="no-app-toggle modal-no-app" htmlFor="modal-no-app">
                <input
                  id="modal-no-app"
                  className="form-check-input"
                  type="checkbox"
                  role="switch"
                  checked={noApp}
                  onChange={(event) => setNoApp(event.target.checked)}
                />
                <span>Bez aplikacji</span>
              </label>
            </div>
          </div>

          <footer className="search-modal-footer">
            <button type="button" className="modal-clear-filters" onClick={clearDraft}>
              Wyczyść filtry
            </button>
            <span className="modal-key-hint">
              <kbd>Enter</kbd> szukaj <kbd>Esc</kbd> zamknij
            </span>
            <button type="submit" className="btn btn-success modal-show-results">
              Pokaż wyniki
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
