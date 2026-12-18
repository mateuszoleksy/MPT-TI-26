import { describe, expect, test } from 'vitest';
import {
  classifyNonFoodOffer,
  filterAndRankOffers,
  foldPolishText,
  isFoodQuery,
  isNonFoodQuery,
  scoreOfferRelevance,
  stemPolishWord,
  type SearchableOffer,
} from './search.js';

function makeOffer(
  overrides: Partial<SearchableOffer> & { id: string; name: string },
): SearchableOffer {
  return {
    category: null,
    sourceName: null,
    sources: undefined,
    brand: null,
    conditions: null,
    assortment: undefined,
    productDetails: undefined,
    ...overrides,
  };
}

describe('foldPolishText and stemPolishWord', () => {
  test('folds Polish diacritics and case consistently', () => {
    expect(foldPolishText('Żółty Łosoś Świeży')).toBe('zolty losos swiezy');
  });

  test('normalizes common Polish inflections without false-positive short stems', () => {
    expect(stemPolishWord('ryżem')).toBe('ryz');
    expect(stemPolishWord('ryżu')).toBe('ryz');
    expect(stemPolishWord('ryżowy')).toBe('ryz');
    expect(stemPolishWord('ryżowe')).toBe('ryz');

    expect(stemPolishWord('sery')).toBe('ser');
    expect(stemPolishWord('serwetki')).not.toBe('ser');
    expect(stemPolishWord('deser')).not.toBe('ser');
    expect(stemPolishWord('konserwa')).not.toBe('ser');

    expect(stemPolishWord('mleko')).toBe('mlek');
    expect(stemPolishWord('mleka')).toBe('mlek');
    expect(stemPolishWord('mleczna')).toBe('mleczn');

    expect(stemPolishWord('łososia')).toBe('losos');
    expect(stemPolishWord('kawy')).toBe('kaw');
    expect(stemPolishWord('kawa')).toBe('kaw');
    expect(stemPolishWord('masła')).toBe('masl');
    expect(stemPolishWord('masło')).toBe('masl');
  });

  test('does not match mleko query against Czekolada mleczna', () => {
    const chocolate = makeOffer({ id: 'choc', name: 'Czekolada mleczna z orzechami' });
    const milk = makeOffer({ id: 'milk', name: 'Mleko UHT 3,2%' });
    expect(scoreOfferRelevance(chocolate, 'mleko')).toBe(0);
    expect(scoreOfferRelevance(milk, 'mleko')).toBeGreaterThan(0);
  });

  test('avoids false-positive prefix hits while keeping Polish inflections', () => {
    expect(
      scoreOfferRelevance(
        makeOffer({ id: 'cookies', name: 'Kruche ciastka z kawałkami czekolady Sondey' }),
        'kawa',
      ),
    ).toBe(0);
    expect(
      scoreOfferRelevance(makeOffer({ id: 'coffee-drink', name: 'Napój kawowy 250ml' }), 'kawa'),
    ).toBeGreaterThan(0);
    expect(scoreOfferRelevance(makeOffer({ id: 'pasta', name: 'Makaron 500g' }), 'mąka')).toBe(0);
    expect(
      scoreOfferRelevance(makeOffer({ id: 'grapes', name: 'Winogrona bezpestkowe' }), 'wino'),
    ).toBe(0);
    expect(
      scoreOfferRelevance(makeOffer({ id: 'candy', name: 'Cukierki Tic Tac' }), 'cukier'),
    ).toBe(0);
  });
});

describe('literal symbols and wildcards', () => {
  test('matches %, _, \\ literally without wildcard expansion', () => {
    const pct = makeOffer({ id: 'pct', name: 'Kawa 100% Arabica' });
    const thousand = makeOffer({ id: '1000', name: 'Kawa 1000 Arabica' });
    const underscore = makeOffer({ id: 'und', name: 'Produkt A_B testowy' });
    const backslash = makeOffer({ id: 'bs', name: 'Produkt C\\D testowy' });

    expect(scoreOfferRelevance(pct, '100%')).toBeGreaterThan(0);
    expect(scoreOfferRelevance(thousand, '100%')).toBe(0);
    expect(scoreOfferRelevance(pct, '%')).toBeGreaterThan(0);
    expect(scoreOfferRelevance(thousand, '%')).toBe(0);
    expect(scoreOfferRelevance(underscore, '_')).toBeGreaterThan(0);
    expect(scoreOfferRelevance(backslash, '_')).toBe(0);
    expect(scoreOfferRelevance(backslash, '\\')).toBeGreaterThan(0);
    expect(scoreOfferRelevance(underscore, '\\')).toBe(0);
  });
});

describe('relevance weighting', () => {
  test('ranks Ser żółty Gouda ahead of Bułka z serem for the query ser', () => {
    const ranked = filterAndRankOffers(
      [
        makeOffer({ id: 'bread', name: 'Bułka z serem' }),
        makeOffer({ id: 'cheese', name: 'Ser żółty Gouda' }),
      ],
      'ser',
    );
    expect(ranked.map((entry) => entry.offer.id)).toEqual(['cheese', 'bread']);
  });

  test('ranks exact/head name > non-head name > modifier name > sourceName > brand > category > description', () => {
    const headName = makeOffer({ id: 'head', name: 'Ryż biały 1kg' });
    const headSource = makeOffer({
      id: 'head-source',
      name: 'Dodatki obiadowe - różne rodzaje',
      sourceName: 'Ryż parboiled 400g',
    });
    const nonHeadName = makeOffer({ id: 'non-head', name: 'Biały ryż długoziarnisty' });
    const afterModifier = makeOffer({ id: 'modifier', name: 'Wafle z ryżem' });
    const modifierSource = makeOffer({
      id: 'modifier-source',
      name: 'Przekąski - różne rodzaje',
      sourceName: 'Wafle z ryżem',
    });
    const brandMatch = makeOffer({
      id: 'brand',
      name: 'Krem orzechowy',
      brand: 'Ryż',
    });
    const categoryMatch = makeOffer({
      id: 'cat',
      name: 'Kasza gryczana',
      category: 'Ryż i kasze',
    });
    const descMatch = makeOffer({
      id: 'desc',
      name: 'Sos słodko-kwaśny',
      conditions: 'Idealny do ryżu',
    });

    const ranked = filterAndRankOffers(
      [
        descMatch,
        categoryMatch,
        brandMatch,
        modifierSource,
        afterModifier,
        nonHeadName,
        headSource,
        headName,
      ],
      'ryż',
    );

    expect(ranked.map((r) => r.offer.id)).toEqual([
      'head',
      'head-source',
      'non-head',
      'modifier',
      'modifier-source',
      'brand',
      'cat',
      'desc',
    ]);
  });

  test('supports Polish inflections and diacritic-free queries', () => {
    const offers = [
      makeOffer({ id: 'salmon', name: 'Łosoś świeży filet' }),
      makeOffer({ id: 'cheese', name: 'Ser żółty gouda' }),
    ];

    expect(filterAndRankOffers(offers, 'lososia').map((r) => r.offer.id)).toEqual(['salmon']);
    expect(filterAndRankOffers(offers, 'zolty').map((r) => r.offer.id)).toEqual(['cheese']);
  });
});

describe('non-food classification and exclusion', () => {
  test('excludes pet food for food queries even when category is null', () => {
    const rice = makeOffer({ id: 'rice', name: 'Ryż biały 1kg' });
    const dogFoodNoCat = makeOffer({
      id: 'dog-null',
      name: 'Karma dla psa z ryżem i kurczakiem',
    });
    const dogFoodWithCat = makeOffer({
      id: 'dog-cat',
      name: 'Dolina Noteci z ryżem 800g',
      category: 'Dla zwierząt',
    });

    expect(classifyNonFoodOffer(rice)).toBeNull();
    expect(classifyNonFoodOffer(dogFoodNoCat)).toBe('pet');
    expect(classifyNonFoodOffer(dogFoodWithCat)).toBe('pet');

    expect(
      filterAndRankOffers([rice, dogFoodNoCat, dogFoodWithCat], 'ryż').map((r) => r.offer.id),
    ).toEqual(['rice']);
    expect(
      filterAndRankOffers([rice, dogFoodNoCat, dogFoodWithCat], 'kurczak').map((r) => r.offer.id),
    ).toEqual([]);
  });

  test('excludes cosmetics, household chem and general non-food items for food queries', () => {
    const coffee = makeOffer({ id: 'coffee', name: 'Kawa 100% Arabica' });
    const showerGel = makeOffer({
      id: 'gel',
      name: 'Żel pod prysznic z ekstraktem z kawy',
    });
    const candle = makeOffer({
      id: 'candle',
      name: 'Świeca zapachowa kawa',
    });
    const shampoo = makeOffer({
      id: 'shampoo',
      name: 'Szampon z mlekiem migdałowym',
    });
    const handCream = makeOffer({
      id: 'cream',
      name: 'Krem do rąk z masłem shea',
    });
    const dishSoap = makeOffer({
      id: 'dish',
      name: 'Płyn do naczyń cytryna',
    });
    const butterDish = makeOffer({
      id: 'dish2',
      name: 'Pojemnik na masło',
    });

    expect(classifyNonFoodOffer(showerGel)).toBe('cosmetics');
    expect(classifyNonFoodOffer(shampoo)).toBe('cosmetics');
    expect(classifyNonFoodOffer(handCream)).toBe('cosmetics');
    expect(classifyNonFoodOffer(candle)).toBe('household_chem');
    expect(classifyNonFoodOffer(dishSoap)).toBe('household_chem');
    expect(classifyNonFoodOffer(butterDish)).toBe('non_food_general');

    expect(filterAndRankOffers([coffee, showerGel, candle], 'kawa').map((r) => r.offer.id)).toEqual(
      ['coffee'],
    );
    expect(filterAndRankOffers([shampoo], 'mleko')).toEqual([]);
    expect(filterAndRankOffers([handCream, butterDish], 'masło')).toEqual([]);
    expect(filterAndRankOffers([dishSoap], 'cytryna')).toEqual([]);
  });

  test('does not false-positive on food names like ptasie mleczko or pasta jajeczna', () => {
    const ptasie = makeOffer({ id: 'ptasie', name: 'Ptasie mleczko waniliowe' });
    const pasta = makeOffer({ id: 'pasta', name: 'Pasta jajeczna ze szczypiorkiem' });
    expect(classifyNonFoodOffer(ptasie)).toBeNull();
    expect(classifyNonFoodOffer(pasta)).toBeNull();
  });

  test('keeps non-food items when query expresses non-food intent or allowNonFood is true', () => {
    const rice = makeOffer({ id: 'rice', name: 'Ryż biały 1kg' });
    const dogFood = makeOffer({ id: 'dog', name: 'Karma dla psa z ryżem i kurczakiem' });
    const shampoo = makeOffer({ id: 'shampoo', name: 'Szampon z mlekiem migdałowym' });
    const coffeeMaker = makeOffer({ id: 'maker', name: 'Ekspres do kawy ciśnieniowy' });
    const cream = makeOffer({ id: 'nivea', name: 'Krem Nivea Soft 200ml' });
    const gel = makeOffer({ id: 'gel', name: 'Proszek do prania Persil 3kg' });

    expect(isNonFoodQuery('karma z ryżem')).toBe(true);
    expect(isFoodQuery('karma z ryżem')).toBe(false);
    expect(isFoodQuery('ryż')).toBe(true);

    expect(filterAndRankOffers([rice, dogFood], 'karma z ryżem').map((r) => r.offer.id)).toEqual([
      'dog',
    ]);
    expect(filterAndRankOffers([dogFood], 'karma dla psa').map((r) => r.offer.id)).toEqual(['dog']);
    expect(filterAndRankOffers([shampoo], 'szampon z mlekiem').map((r) => r.offer.id)).toEqual([
      'shampoo',
    ]);
    expect(filterAndRankOffers([coffeeMaker], 'ekspres do kawy').map((r) => r.offer.id)).toEqual([
      'maker',
    ]);

    expect(
      filterAndRankOffers([rice, dogFood], 'ryż', { allowNonFood: true }).map((r) => r.offer.id),
    ).toEqual(['rice', 'dog']);

    expect(filterAndRankOffers([cream], 'nivea').map((r) => r.offer.id)).toEqual(['nivea']);
    expect(filterAndRankOffers([gel], 'persil').map((r) => r.offer.id)).toEqual(['gel']);
  });
});
