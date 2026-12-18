import {
  foldPolishText,
  filterAndRankOffers,
  classifyNonFoodOffer,
  scoreOfferRelevance,
  type NonFoodCategory,
  type SearchableOffer,
} from './search.js';

export const quickCategories = {
  student: {
    label: 'Student',
    keywords: [
      'piwo',
      'pizza',
      'energetyk',
      'makaron',
      'ryż',
      'parówki',
      'tosty',
      'zupki',
      'chipsy',
    ],
  },
  healthy: {
    label: 'Zdrowy tryb życia',
    keywords: [
      'warzywa',
      'owoce',
      'jogurt naturalny',
      'skyr',
      'awokado',
      'łosoś',
      'płatki owsiane',
      'orzechy',
    ],
  },
  dairy: {
    label: 'Nabiał i sery',
    keywords: ['ser', 'mleko', 'masło', 'twaróg', 'jogurt', 'śmietana', 'jajka'],
  },
  bakery: {
    label: 'Pieczywo',
    keywords: ['chleb', 'bułka', 'croissant', 'bagietka'],
  },
  meat: {
    label: 'Mięso i ryby',
    keywords: ['kurczak', 'łosoś', 'szynka', 'mielone', 'indyk'],
  },
} as const;

export type QuickCategory = keyof typeof quickCategories;

export function getQuickCategoryLabel(category: string): string | undefined {
  return quickCategories[category as QuickCategory]?.label;
}

export function matchesQuickCategory<T extends SearchableOffer>(
  offer: T,
  category: string,
): boolean {
  const definition = quickCategories[category as QuickCategory];
  if (!definition) return false;
  return definition.keywords.some(
    (keyword) => filterAndRankOffers([offer], keyword, { allowNonFood: true }).length > 0,
  );
}

export function rankOffersForQuickCategory<T extends SearchableOffer>(
  offers: T[],
  category: string,
) {
  const definition = quickCategories[category as QuickCategory];
  if (!definition) return [];
  const ranked: { offer: T; score: number; nonFoodCategory: NonFoodCategory | null }[] = [];
  for (const offer of offers) {
    const nonFoodCategory = classifyNonFoodOffer(offer);
    if (nonFoodCategory) continue;

    for (const keyword of definition.keywords) {
      const score = scoreOfferRelevance(offer, keyword);
      if (score > 0) {
        ranked.push({ offer, score, nonFoodCategory });
        break;
      }
    }
  }
  return ranked.sort((a, b) => b.score - a.score);
}

export function deduplicateOffers<
  T extends {
    store: string;
    name: string;
    reportedPrice: number;
    validFrom: string;
    validTo: string;
    conditions?: string | null;
    offerKind?: string;
    priceRegular?: number | null;
    pricePrevious?: number | null;
    unitQuantity?: number | null;
    sources?: unknown[];
  },
>(offers: T[]): T[] {
  const bestByKey = new Map<string, { offer: T; score: number; sources: unknown[] }>();
  for (const offer of offers) {
    const key = [
      offer.store.toLowerCase(),
      foldPolishText(offer.name).trim().replace(/\s+/g, ' '),
      offer.reportedPrice,
      offer.validFrom,
      offer.validTo,
    ].join('|');
    const quality =
      Number(Boolean(offer.conditions?.trim()) || offer.offerKind === 'price-reduction') *
        1_000_000 +
      Number((offer.priceRegular ?? offer.pricePrevious ?? 0) > 0) * 100_000 +
      Number((offer.unitQuantity ?? 0) > 0) * 10_000 +
      (offer.sources?.length ?? 0);
    const current = bestByKey.get(key);
    const sources = [...(current?.sources ?? [])];
    for (const source of offer.sources ?? []) {
      const signature = JSON.stringify(source);
      if (!sources.some((item) => JSON.stringify(item) === signature)) sources.push(source);
    }
    if (!current || quality > current.score) bestByKey.set(key, { offer, score: quality, sources });
    else current.sources = sources;
  }
  return [...bestByKey.values()].map(({ offer, sources }) =>
    sources.length ? ({ ...offer, sources } as T) : offer,
  );
}
