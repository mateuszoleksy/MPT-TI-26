import { describe, expect, it } from 'vitest';
import {
  deduplicateOffers,
  matchesQuickCategory,
  rankOffersForQuickCategory,
} from './quickCategories.js';

describe('shopping result helpers', () => {
  it('keeps the offer with known conditions, reference price, and package size', () => {
    const basic = {
      store: 'biedronka',
      name: 'Rogalik croissant',
      reportedPrice: 1.49,
      validFrom: '2026-12-14',
      validTo: '2026-12-19',
    };
    const unknown = { ...basic, id: 'unknown', sources: [{ sourceUrl: 'a' }] };
    const complete = {
      ...basic,
      id: 'complete',
      conditions: 'z kartą Moja Biedronka',
      priceRegular: 1.79,
      unitQuantity: 60,
      sources: [{ sourceUrl: 'a' }, { sourceUrl: 'b' }],
    };
    expect(deduplicateOffers([unknown, complete])).toEqual([complete]);
  });

  it('matches products from selected theme categories', () => {
    expect(matchesQuickCategory({ id: '1', name: 'Płatki owsiane górskie' }, 'healthy')).toBe(true);
    expect(matchesQuickCategory({ id: '2', name: 'Chleb żytni' }, 'bakery')).toBe(true);
    expect(matchesQuickCategory({ id: '3', name: 'Płyn do naczyń' }, 'bakery')).toBe(false);
    expect(
      rankOffersForQuickCategory(
        [
          { id: '4', name: 'Pizza margherita' },
          { id: '5', name: 'Płyn do naczyń' },
        ],
        'student',
      ).map((entry) => entry.offer.id),
    ).toEqual(['4']);
  });

  it('excludes non-food products even when their names contain category keywords', () => {
    expect(
      rankOffersForQuickCategory(
        [
          { id: 'food', name: 'Jogurt naturalny' },
          { id: 'pet-food', name: 'Karma dla psa o smaku jogurtu naturalnego' },
          { id: 'garden', name: 'Zestaw do uprawy warzyw', category: 'Dom i ogród' },
        ],
        'healthy',
      ).map((entry) => entry.offer.id),
    ).toEqual(['food']);
  });
});
