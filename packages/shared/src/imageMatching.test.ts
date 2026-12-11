import { describe, expect, test } from 'vitest';
import {
  computeNameBrandSimilarity,
  createImageCatalogIndex,
  matchOfferImage,
  normalizeEan,
  normalizeProductText,
  tokenizeProductName,
  type ImageCandidateRecord,
} from './imageMatching.js';

describe('normalizeEan & text normalization', () => {
  test('normalizes valid EAN-8/12/13/14 codes and rejects invalid ones', () => {
    expect(normalizeEan('590-1234 567890')).toBe('5901234567890');
    expect(normalizeEan('59012345')).toBe('59012345');
    expect(normalizeEan('12345')).toBeNull();
    expect(normalizeEan('590abc3456789')).toBeNull();
    expect(normalizeEan(null)).toBeNull();
  });

  test('folds Polish diacritics and strips packaging/promo noise', () => {
    expect(normalizeProductText('Żywiec Zdrój Woda źródlana 6x1,5 l różne rodzaje')).toBe(
      'zywiec zdroj woda zrodlana',
    );
    expect(tokenizeProductName('Makaron do spagetti 500 g gratis')).toEqual([
      'makaron',
      'spagetti',
    ]);
  });
});

describe('matchOfferImage', () => {
  const catalog: ImageCandidateRecord[] = [
    {
      url: 'https://imgproxy.blix.pl/maslo-ekstra.jpg',
      source: 'blix',
      ean: '5900123456789',
      name: 'Masło ekstra Mlekovita 200 g',
      brand: 'Mlekovita',
    },
    {
      url: 'https://imgproxy.blix.pl/kawa-lavazza.jpg',
      source: 'blix',
      name: 'Kawa ziarnista Lavazza Qualita Oro 1 kg',
      brand: 'Lavazza',
    },
    {
      url: 'https://imgproxy.blix.pl/karma-ryz.jpg',
      source: 'blix',
      name: 'Karma dla psa z ryżem i kurczakiem 3 kg',
      brand: 'Pedigree',
    },
    {
      url: 'https://imgproxy.blix.pl/mleko-laciate.jpg',
      source: 'blix',
      name: 'Mleko UHT Łaciate 3,2% 1 l',
      brand: 'Łaciate',
    },
    {
      url: 'https://imgproxy.blix.pl/ciastka-hit.jpg',
      source: 'blix',
      name: 'Ciastka Hit Minis Choco',
    },
    {
      url: 'https://imgproxy.blix.pl/puzzle-psi-patrol.jpg',
      source: 'blix',
      name: 'Puzzle Ravensburger Psi Patrol',
    },
  ];

  const index = createImageCatalogIndex(catalog);

  test('prioritizes exact EAN match (including hyphenated and productDetails.ean)', () => {
    const match = matchOfferImage(
      {
        id: 'offer-ean-1',
        name: 'Produkt nabiałowy',
        ean: '590-0123-456789',
        imageUrl: 'https://imgproxy.blix.pl/kawa-lavazza.jpg',
      },
      index,
    );
    expect(match).toEqual({
      status: 'matched',
      method: 'ean',
      score: 1,
      imageUrl: 'https://imgproxy.blix.pl/maslo-ekstra.jpg',
      source: 'blix',
    });

    const fromDetails = matchOfferImage(
      {
        id: 'offer-ean-2',
        name: 'Masło',
        productDetails: { ean: { value: '5900123456789' } },
      },
      index,
    );
    expect(fromDetails.method).toBe('ean');
    expect(fromDetails.imageUrl).toBe('https://imgproxy.blix.pl/maslo-ekstra.jpg');
  });

  test('matches directly by downloaded Blix imageUrl when EAN is missing', () => {
    const match = matchOfferImage(
      {
        id: 'offer-direct',
        name: 'Zupełnie inna nazwa w gazetce',
        imageUrl: 'https://imgproxy.blix.pl/kawa-lavazza.jpg',
      },
      index,
    );
    expect(match).toEqual({
      status: 'matched',
      method: 'direct',
      score: 1,
      imageUrl: 'https://imgproxy.blix.pl/kawa-lavazza.jpg',
      source: 'blix',
    });
  });

  describe('golden image matching regression dataset', () => {
    const candidates: ImageCandidateRecord[] = [
      {
        url: 'https://imgproxy.blix.pl/maslo-mlekovita-200.jpg',
        source: 'blix',
        ean: '5901234567890',
        name: 'Masło ekstra Mlekovita 200 g',
        brand: 'Mlekovita',
      },
      {
        url: 'https://imgproxy.blix.pl/maslo-mlekovita-450.jpg',
        source: 'blix',
        ean: '5901234567891',
        name: 'Masło ekstra Mlekovita 450 g',
        brand: 'Mlekovita',
      },
      {
        url: 'https://imgproxy.blix.pl/mleko-laciate.jpg',
        source: 'blix',
        name: 'Mleko UHT Łaciate 3,2% 1 l',
        brand: 'Łaciate',
      },
      {
        url: 'https://imgproxy.blix.pl/karma-ryz.jpg',
        source: 'blix',
        name: 'Karma dla psa z ryżem i kurczakiem 3 kg',
        brand: 'Pedigree',
      },
    ];

    const cases = [
      {
        description: 'the exact 200 g package is selected by EAN',
        offer: { id: 'butter-200', name: 'Masło ekstra Mlekovita', ean: '5901234567890' },
        expectedMethod: 'ean',
        expectedUrl: 'https://imgproxy.blix.pl/maslo-mlekovita-200.jpg',
      },
      {
        description: 'a different package size selects its own EAN image',
        offer: {
          id: 'butter-450',
          name: 'Masło ekstra Mlekovita 450 g',
          ean: '5901234567891',
        },
        expectedMethod: 'ean',
        expectedUrl: 'https://imgproxy.blix.pl/maslo-mlekovita-450.jpg',
      },
      {
        description: 'Polish diacritics and letter case do not change a name-and-brand match',
        offer: { id: 'milk-case', name: 'MLEKO UHT ŁACIATE 2% 2 l', brand: 'łaciate' },
        expectedMethod: 'name_brand',
        expectedUrl: 'https://imgproxy.blix.pl/mleko-laciate.jpg',
      },
      {
        description: 'a shared ingredient does not match an unrelated product',
        offer: { id: 'rice', name: 'Ryż biały 1 kg' },
        expectedMethod: 'none',
        expectedUrl: null,
      },
    ] as const;

    test.each(cases)('$description', ({ offer, expectedMethod, expectedUrl }) => {
      const result = matchOfferImage(offer, candidates);

      expect(result.method).toBe(expectedMethod);
      expect(result.imageUrl).toBe(expectedUrl);
      expect(result.status).toBe(expectedUrl ? 'matched' : 'placeholder');
      if (expectedUrl) expect(result.score).toBeGreaterThanOrEqual(0.8);
      else expect(result.score).toBe(0);
    });
  });

  test('matches by normalized Polish name, inflection and brand when imageUrl is not downloaded', () => {
    const match = matchOfferImage(
      {
        id: 'offer-name-brand',
        name: 'Kawy ziarniste Qualita Oro',
        brand: 'Lavazza',
        imageUrl: 'https://imgproxy.blix.pl/not-downloaded-yet.jpg',
      },
      index,
    );
    expect(match.status).toBe('matched');
    expect(match.method).toBe('name_brand');
    expect(match.imageUrl).toBe('https://imgproxy.blix.pl/kawa-lavazza.jpg');
    expect(match.score).toBeGreaterThanOrEqual(0.8);
  });

  test('boosts matching brand and rejects conflicting brands', () => {
    const sameBrand = computeNameBrandSimilarity(
      { name: 'Mleko UHT 3,2%', brand: 'Łaciate' },
      { name: 'Mleko UHT Łaciate 3,2%', brand: 'Łaciate' },
    );
    const conflictingBrand = computeNameBrandSimilarity(
      { name: 'Mleko UHT 3,2%', brand: 'Mlekovita' },
      { name: 'Mleko UHT Łaciate 3,2%', brand: 'Łaciate' },
    );
    expect(sameBrand).toBeGreaterThanOrEqual(0.8);
    expect(conflictingBrand).toBeLessThan(0.5);
  });

  test('preserves brand token Hit and separates competing brands from real Blix cases', () => {
    const sameBrandVariant = matchOfferImage(
      {
        id: 'offer-hit-choco',
        name: 'Ciastka Hit Choco',
      },
      index,
    );
    expect(sameBrandVariant.status).toBe('matched');
    expect(sameBrandVariant.method).toBe('name_brand');
    expect(sameBrandVariant.imageUrl).toBe('https://imgproxy.blix.pl/ciastka-hit.jpg');
    expect(sameBrandVariant.score).toBeGreaterThanOrEqual(0.8);

    const leibnizVsHit = matchOfferImage(
      {
        id: 'offer-leibniz',
        name: 'Ciastka Leibniz Minis Choco',
      },
      index,
    );
    expect(leibnizVsHit.status).toBe('placeholder');
    expect(leibnizVsHit.method).toBe('none');

    const treflVsRavensburger = matchOfferImage(
      {
        id: 'offer-trefl',
        name: 'Puzzle 4 w 1 Psi Patrol Trefl',
      },
      index,
    );
    expect(treflVsRavensburger.status).toBe('placeholder');
    expect(treflVsRavensburger.method).toBe('none');
  });

  test('rejects false positives like rice vs dog food with rice and same brand different product', () => {
    const riceMatch = matchOfferImage(
      {
        id: 'offer-rice',
        name: 'Ryż biały 1 kg',
      },
      index,
    );
    expect(riceMatch).toEqual({
      status: 'placeholder',
      method: 'none',
      score: 0,
      imageUrl: null,
      imagePath: null,
      source: null,
    });

    const wrongProductSameBrand = matchOfferImage(
      {
        id: 'offer-jogurt',
        name: 'Jogurt naturalny gęsty 400 g',
        brand: 'Mlekovita',
      },
      index,
    );
    expect(wrongProductSameBrand.status).toBe('placeholder');
    expect(wrongProductSameBrand.method).toBe('none');
  });

  test('respects configurable similarity threshold', () => {
    const looseMatch = matchOfferImage(
      {
        id: 'offer-threshold',
        name: 'Kawa Lavazza Oro',
      },
      index,
      { minSimilarity: 0.6 },
    );
    expect(looseMatch.status).toBe('matched');

    const strictPlaceholder = matchOfferImage(
      {
        id: 'offer-threshold',
        name: 'Kawa Lavazza Oro',
      },
      index,
      { minSimilarity: 0.99 },
    );
    expect(strictPlaceholder.status).toBe('placeholder');
    expect(() => matchOfferImage({ id: 'x', name: 'A' }, index, { minSimilarity: 0 })).toThrow();
  });
});
