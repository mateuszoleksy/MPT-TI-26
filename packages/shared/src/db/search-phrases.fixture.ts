import { SourceOfferSchema } from '../index.js';

const products = [
  'Ryż biały 1kg',
  'Karma dla psa z ryżem i kurczakiem',
  'Mleko UHT 3,2%',
  'Masło ekstra 82%',
  'Piwo jasne pełne',
  'Czekolada mleczna z orzechami',
  'Ser żółty gouda',
  'Śmietana 18%',
  'Łosoś świeży filet',
  'Kawa 100% Arabica',
  'Makaron 500g',
  'Produkt A_B testowy',
  'Produkt C\\D testowy',
];

export const searchPhraseOffers = products.map((name, index) =>
  SourceOfferSchema.parse({
    id: `search-regression-${index + 1}`,
    store: 'lidl',
    name,
    category: null,
    priceRegular: null,
    reportedPrice: index + 1,
    priceBasis: 'unknown',
    unit: null,
    unitQuantity: null,
    conditions: null,
    requiresApp: null,
    imageUrl: null,
    sourceUrl: `https://blix.pl/sklep/lidl/gazetka/123/?pageNumber=${index + 1}`,
    validFrom: '2026-11-09',
    validTo: '2026-11-14',
    reviewRequired: true,
    leafletId: '123',
    pageNumber: index + 1,
  }),
);

export const searchPhraseCases = [
  {
    query: 'mleko',
    expectedTitles: ['Mleko UHT 3,2%'],
    excludedTitles: [],
    description: 'małe litery',
  },
  {
    query: 'MLEKO',
    expectedTitles: ['Mleko UHT 3,2%'],
    excludedTitles: [],
    description: 'wielkie litery',
  },
  {
    query: 'Mleko',
    expectedTitles: ['Mleko UHT 3,2%'],
    excludedTitles: [],
    description: 'zapis tytułowy',
  },
  {
    query: 'żółty',
    expectedTitles: ['Ser żółty gouda'],
    excludedTitles: ['Łosoś świeży filet'],
    description: 'polskie znaki',
  },
  { query: 'śmietana', expectedTitles: ['Śmietana 18%'], excludedTitles: [], description: 'ś' },
  {
    query: 'łosoś',
    expectedTitles: ['Łosoś świeży filet'],
    excludedTitles: [],
    description: 'ł i ś',
  },
  {
    query: '  masło  ',
    expectedTitles: ['Masło ekstra 82%'],
    excludedTitles: [],
    description: 'spacje przed i po frazie',
  },
  {
    query: '   ',
    expectedTitles: products,
    excludedTitles: [],
    description: 'same spacje są traktowane jak brak filtra',
  },
  {
    query: '',
    expectedTitles: products,
    excludedTitles: [],
    description: 'pusta fraza jest traktowana jak brak filtra',
  },
  {
    query: '%',
    expectedTitles: ['Mleko UHT 3,2%', 'Masło ekstra 82%', 'Śmietana 18%', 'Kawa 100% Arabica'],
    excludedTitles: ['Ryż biały 1kg'],
    description: 'procent jako znak literalny, nie wildcard',
  },
  {
    query: '_',
    expectedTitles: ['Produkt A_B testowy'],
    excludedTitles: ['Produkt C\\D testowy'],
    description: 'podkreślenie jako znak literalny, nie wildcard',
  },
  {
    query: '\\',
    expectedTitles: ['Produkt C\\D testowy'],
    excludedTitles: ['Produkt A_B testowy'],
    description: 'backslash jako znak literalny',
  },
  {
    query: 'ryż',
    expectedTitles: ['Ryż biały 1kg', 'Karma dla psa z ryżem i kurczakiem'],
    excludedTitles: ['Ser żółty gouda'],
    description: 'fraza częściowa zachowuje bazowe zachowanie LIKE',
  },
  {
    query: 'ryż biały',
    expectedTitles: ['Ryż biały 1kg'],
    excludedTitles: ['Karma dla psa z ryżem i kurczakiem'],
    description: 'fraza wielowyrazowa jest dopasowaniem podciągu',
  },
] as const;
