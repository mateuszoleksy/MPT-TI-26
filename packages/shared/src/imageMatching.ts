import { z } from 'zod';

export const ImageMatchStatusSchema = z.enum(['matched', 'placeholder']);
export type ImageMatchStatus = z.infer<typeof ImageMatchStatusSchema>;

export const ImageMatchMethodSchema = z.enum(['ean', 'direct', 'name_brand', 'none']);
export type ImageMatchMethod = z.infer<typeof ImageMatchMethodSchema>;

export const OfferImageMatchSchema = z.object({
  status: ImageMatchStatusSchema,
  method: ImageMatchMethodSchema,
  score: z.number().min(0).max(1),
  imageUrl: z.string().url().nullable(),
  imagePath: z.string().nullable().optional(),
  source: z.string().nullable().optional(),
});
export type OfferImageMatch = z.infer<typeof OfferImageMatchSchema>;

export const DEFAULT_IMAGE_MATCH_THRESHOLD = 0.8;

export interface ImageCandidateRecord {
  url: string;
  source?: string | null;
  ean?: string | null;
  name?: string | null;
  brand?: string | null;
}

export interface OfferImageTarget {
  id: string;
  name: string;
  sourceName?: string | null;
  brand?: string | null;
  ean?: string | null;
  imageUrl?: string | null;
  productDetails?: unknown;
}

export interface ImageCatalogIndex {
  byEan: Map<string, ImageCandidateRecord>;
  byUrl: Map<string, ImageCandidateRecord>;
  namedCandidates: ImageCandidateRecord[];
}

const POLISH_CHAR_MAP: Record<string, string> = {
  ą: 'a',
  ć: 'c',
  ę: 'e',
  ł: 'l',
  ń: 'n',
  ó: 'o',
  ś: 's',
  ź: 'z',
  ż: 'z',
};

const STOP_WORDS = new Set([
  'do',
  'na',
  'ze',
  'od',
  'po',
  'za',
  'lub',
  'oraz',
  'bez',
  'dla',
  'w',
  'z',
  'i',
  'o',
]);

function readDetailValue(details: unknown, key: string): unknown {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return undefined;
  const field = (details as Record<string, unknown>)[key];
  if (field && typeof field === 'object' && !Array.isArray(field) && 'value' in field) {
    return (field as { value?: unknown }).value;
  }
  return field;
}

export function normalizeEan(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const cleaned = String(value).replace(/[\s-]+/g, '');
  if (!/^\d{8}$|^\d{12}$|^\d{13}$|^\d{14}$/.test(cleaned)) return null;
  return cleaned;
}

export function extractOfferEan(
  offer: Pick<OfferImageTarget, 'ean' | 'productDetails'>,
): string | null {
  return normalizeEan(offer.ean) ?? normalizeEan(readDetailValue(offer.productDetails, 'ean'));
}

function normalizeBrandValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function extractOfferBrand(
  offer: Pick<OfferImageTarget, 'brand' | 'productDetails'>,
): string | null {
  return (
    normalizeBrandValue(offer.brand) ??
    normalizeBrandValue(readDetailValue(offer.productDetails, 'brand'))
  );
}

export function normalizeProductText(text: string): string {
  const folded = text
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => POLISH_CHAR_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

  return folded
    .replace(/\b\d+\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:kg|g|dag|mg|l|ml|cl|szt|tab|kaps|op)\.?\b/g, ' ')
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|g|dag|mg|l|ml|cl|szt|tab|kaps|op)\.?\b/g, ' ')
    .replace(/\b(?:rozne|wybrane)\s+rodzaje\b/g, ' ')
    .replace(/\b(?:mix|promocja|super\s+cena|super\s+hit|hit\s+cenowy|gratis|opakowanie)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenizeProductName(text: string): string[] {
  const normalized = normalizeProductText(text);
  if (!normalized) return [];
  const seen = new Set<string>();
  const tokens: string[] = [];
  for (const token of normalized.split(' ')) {
    if (token.length < 2 || STOP_WORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

function commonPrefixLength(a: string, b: string): number {
  const limit = Math.min(a.length, b.length);
  let i = 0;
  while (i < limit && a[i] === b[i]) i++;
  return i;
}

function tokenPairSimilarity(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length >= 4 && b.length >= 4) {
    const minLen = Math.min(a.length, b.length);
    const requiredPrefix = minLen === 4 ? 3 : Math.max(4, minLen - 2);
    if (commonPrefixLength(a, b) >= requiredPrefix) return 0.85;
  }
  return 0;
}

function computeTokenDice(tokensA: string[], tokensB: string[]): number {
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  let sumA = 0;
  for (const a of tokensA) {
    let best = 0;
    for (const b of tokensB) {
      const sim = tokenPairSimilarity(a, b);
      if (sim > best) best = sim;
      if (best === 1) break;
    }
    sumA += best;
  }

  let sumB = 0;
  for (const b of tokensB) {
    let best = 0;
    for (const a of tokensA) {
      const sim = tokenPairSimilarity(b, a);
      if (sim > best) best = sim;
      if (best === 1) break;
    }
    sumB += best;
  }

  return (sumA + sumB) / (tokensA.length + tokensB.length);
}

function brandContainedInText(brandTokens: string[], textTokens: string[]): boolean {
  if (brandTokens.length === 0 || textTokens.length === 0) return false;
  return brandTokens.every((bt) => textTokens.some((tt) => tokenPairSimilarity(bt, tt) >= 0.85));
}

export function computeNameBrandSimilarity(
  offer: Pick<OfferImageTarget, 'name' | 'sourceName' | 'brand' | 'productDetails'>,
  candidate: Pick<ImageCandidateRecord, 'name' | 'brand'>,
): number {
  const candidateName = candidate.name?.trim();
  if (!candidateName) return 0;

  const candidateTokens = tokenizeProductName(candidateName);
  if (candidateTokens.length === 0) return 0;

  const offerNames = [offer.name];
  if (
    offer.sourceName &&
    offer.sourceName.trim() &&
    offer.sourceName.trim() !== offer.name.trim()
  ) {
    offerNames.push(offer.sourceName);
  }

  let nameScore = 0;
  let bestOfferTokens: string[] = [];
  for (const name of offerNames) {
    const offerTokens = tokenizeProductName(name);
    const score = computeTokenDice(offerTokens, candidateTokens);
    if (score > nameScore) {
      nameScore = score;
      bestOfferTokens = offerTokens;
    }
  }

  if (nameScore === 0) return 0;

  const offerBrandRaw = extractOfferBrand(offer);
  const candidateBrandRaw = normalizeBrandValue(candidate.brand);
  const offerBrandNorm = offerBrandRaw ? normalizeProductText(offerBrandRaw) : '';
  const candidateBrandNorm = candidateBrandRaw ? normalizeProductText(candidateBrandRaw) : '';

  let finalScore = nameScore;
  if (offerBrandNorm && candidateBrandNorm) {
    if (offerBrandNorm === candidateBrandNorm) {
      if (nameScore >= 0.45) {
        finalScore = Math.min(1, 0.75 * nameScore + 0.25);
      }
    } else {
      finalScore = nameScore * 0.5;
    }
  } else if (offerBrandNorm && nameScore >= 0.5) {
    if (brandContainedInText(tokenizeProductName(offerBrandNorm), candidateTokens)) {
      finalScore = Math.min(1, nameScore + 0.08);
    }
  } else if (candidateBrandNorm && nameScore >= 0.5) {
    if (brandContainedInText(tokenizeProductName(candidateBrandNorm), bestOfferTokens)) {
      finalScore = Math.min(1, nameScore + 0.08);
    }
  }

  return Math.round(finalScore * 10_000) / 10_000;
}

export function createImageCatalogIndex(candidates: ImageCandidateRecord[]): ImageCatalogIndex {
  const byEan = new Map<string, ImageCandidateRecord>();
  const byUrl = new Map<string, ImageCandidateRecord>();
  const namedCandidates: ImageCandidateRecord[] = [];

  const sorted = [...candidates].sort((a, b) => a.url.localeCompare(b.url));
  for (const candidate of sorted) {
    if (!byUrl.has(candidate.url)) {
      byUrl.set(candidate.url, candidate);
    }
    const ean = normalizeEan(candidate.ean);
    if (ean && !byEan.has(ean)) {
      byEan.set(ean, candidate);
    }
    if (candidate.name && candidate.name.trim()) {
      namedCandidates.push(candidate);
    }
  }

  return { byEan, byUrl, namedCandidates };
}

function isCatalogIndex(
  input: ImageCandidateRecord[] | ImageCatalogIndex,
): input is ImageCatalogIndex {
  return !Array.isArray(input);
}

export function matchOfferImage(
  offer: OfferImageTarget,
  catalogOrIndex: ImageCandidateRecord[] | ImageCatalogIndex,
  options: { minSimilarity?: number } = {},
): OfferImageMatch {
  const minSimilarity = options.minSimilarity ?? DEFAULT_IMAGE_MATCH_THRESHOLD;
  if (!Number.isFinite(minSimilarity) || minSimilarity <= 0 || minSimilarity > 1) {
    throw new Error('minSimilarity must be in (0, 1]');
  }

  const index = isCatalogIndex(catalogOrIndex)
    ? catalogOrIndex
    : createImageCatalogIndex(catalogOrIndex);

  const ean = extractOfferEan(offer);
  if (ean) {
    const eanHit = index.byEan.get(ean);
    if (eanHit) {
      return {
        status: 'matched',
        method: 'ean',
        score: 1,
        imageUrl: eanHit.url,
        source: eanHit.source ?? null,
      };
    }
  }

  if (offer.imageUrl) {
    const directHit = index.byUrl.get(offer.imageUrl);
    if (directHit) {
      return {
        status: 'matched',
        method: 'direct',
        score: 1,
        imageUrl: directHit.url,
        source: directHit.source ?? null,
      };
    }
  }

  let bestCandidate: ImageCandidateRecord | null = null;
  let bestScore = 0;

  for (const candidate of index.namedCandidates) {
    const score = computeNameBrandSimilarity(offer, candidate);
    if (
      score > bestScore ||
      (score === bestScore &&
        bestCandidate !== null &&
        candidate.url.localeCompare(bestCandidate.url) < 0)
    ) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }

  if (bestCandidate && bestScore >= minSimilarity) {
    return {
      status: 'matched',
      method: 'name_brand',
      score: bestScore,
      imageUrl: bestCandidate.url,
      source: bestCandidate.source ?? null,
    };
  }

  return {
    status: 'placeholder',
    method: 'none',
    score: 0,
    imageUrl: null,
    imagePath: null,
    source: null,
  };
}
