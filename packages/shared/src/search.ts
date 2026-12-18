export type NonFoodCategory = 'pet' | 'cosmetics' | 'household_chem' | 'non_food_general';

export interface SearchableOffer {
  id: string;
  name: string;
  category?: string | null;
  sourceName?: string | null;
  sources?: Array<{ sourceName?: string }>;
  brand?: string | null;
  conditions?: string | null;
  assortment?: unknown;
  productDetails?: unknown;
}

export interface RankedOfferResult<T extends SearchableOffer> {
  offer: T;
  score: number;
  nonFoodCategory: NonFoodCategory | null;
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

const POLISH_SUFFIXES = [
  'iami',
  'ami',
  'ach',
  'ego',
  'emu',
  'ych',
  'ymi',
  'owej',
  'owym',
  'owe',
  'owy',
  'owa',
  'iem',
  'em',
  'om',
  'ow',
  'ia',
  'ie',
  'ii',
  'iu',
  'a',
  'e',
  'i',
  'o',
  'u',
  'y',
] as const;

const MODIFIER_PREPOSITIONS = new Set(['z', 'ze', 'do', 'o', 'na', 'dla', 'bez']);

const NON_FOOD_CATEGORY_RULES: ReadonlyArray<{
  category: NonFoodCategory;
  categoryKeywords: readonly string[];
  textPatterns: readonly RegExp[];
}> = [
  {
    category: 'pet',
    categoryKeywords: ['zwierz', 'karma', 'karmy', 'pet', 'zoolog', 'dla psa', 'dla kota'],
    textPatterns: [
      /\bkarma\b/,
      /\bkarmy\b/,
      /\bkarme\b/,
      /\bdla ps(?:a|ow)\b/,
      /\bdla kot(?:a|ow)\b/,
      /\bdla szczeniat\b/,
      /\bdla kociat\b/,
      /\bdla zwierzat\b/,
      /\bdla gryzoni\b/,
      /\bdla ptakow\b/,
      /\bzwirek\b/,
      /\bkuweta\b/,
      /\bsmycz\b/,
      /\bobroza\b/,
      /\bwhiskas\b/,
      /\bpedigree\b/,
      /\bkitekat\b/,
      /\bchappi\b/,
      /\bsheba\b/,
      /\bfriskies\b/,
      /\bpurina\b/,
      /\bdolina noteci\b/,
      /\bcoshida\b/,
      /\borlando\b/,
    ],
  },
  {
    category: 'cosmetics',
    categoryKeywords: ['kosmetyk', 'higien', 'uroda', 'pielegnacj', 'perfum', 'kapiel'],
    textPatterns: [
      /\bszampon[a-z]*\b/,
      /\bodzywka do wlosow\b/,
      /\bzel pod prysznic\b/,
      /\bzel do mycia\b/,
      /\bmydl(?:o|a|em)\b/,
      /\bbalsam do (?:ciala|ust|wlosow)\b/,
      /\bkrem (?:do rak|do twarzy|pod oczy|nawilzajac[a-z]*|odzywcz[a-z]*|przeciwzmarszczk[a-z]*|do stop|do ciala|nivea)\b/,
      /\bmaseczka do twarzy\b/,
      /\bpeeling\b/,
      /\bdezodorant[a-z]*\b/,
      /\bantyperspirant[a-z]*\b/,
      /\bpasta do zebow\b/,
      /\bszczoteczk[a-z]* do zebow\b/,
      /\bplyn do (?:plukania jamy|kapieli|demakijazu)\b/,
      /\bsol do kapieli\b/,
      /\bolejek do (?:ciala|wlosow|twarzy|kapieli)\b/,
      /\bmleczko do (?:ciala|demakijazu)\b/,
      /\btonik do twarzy\b/,
      /\bserum do twarzy\b/,
      /\bpomadk[a-z]*\b/,
      /\bperfum[a-z]*\b/,
      /\bwoda (?:toaletowa|perfumowana)\b/,
      /\bchusteczk[a-z]* (?:nawilzan[a-z]*|higieniczn[a-z]*)\b/,
      /\bpapier toaletow[a-z]*\b/,
      /\brecznik papierow[a-z]*\b/,
      /\bpodpask[a-z]*\b/,
      /\btampon[a-z]*\b/,
      /\bpieluch[a-z]*\b/,
      /\bpampers[a-z]*\b/,
      /\bpatyczki kosmetyczn[a-z]*\b/,
      /\bplatki kosmetyczn[a-z]*\b/,
      /\bpianka do golenia\b/,
      /\bmaszynk[a-z]* do golenia\b/,
    ],
  },
  {
    category: 'household_chem',
    categoryKeywords: [
      'chemia',
      'czystosc',
      'sprzatan',
      'pranie',
      'zmywan',
      'detergent',
      'gospodarcz',
    ],
    textPatterns: [
      /\bplyn do (?:naczyn|prania|plukania|podlog|szyb|wc|toalet)\b/,
      /\bproszek do prania\b/,
      /\bkapsulki do (?:prania|zmywarki)\b/,
      /\btabletki do zmywarki\b/,
      /\bkostka do wc\b/,
      /\bmleczko do czyszczenia\b/,
      /\bodkamieniacz[a-z]*\b/,
      /\bwybielacz[a-z]*\b/,
      /\bodplamiacz[a-z]*\b/,
      /\bodswiezacz[a-z]* powietrza\b/,
      /\bswiec(?:a|ka|ki|e) zapachow[a-z]*\b/,
      /\bznicz[a-z]*\b/,
      /\bwklad do znicz[a-z]*\b/,
      /\bworki na smieci\b/,
      /\bfolia aluminiowa\b/,
      /\bpapier do pieczenia\b/,
      /\bgabk(?:a|i) do naczyn\b/,
      /\bsciereczk[a-z]*\b/,
      /\bmop\b/,
    ],
  },
  {
    category: 'non_food_general',
    categoryKeywords: [
      'dom i ogrod',
      'ogrod',
      'odziez',
      'ubran',
      'obuwie',
      'elektronik',
      'agd',
      'rtv',
      'narzedz',
      'warsztat',
      'zabawk',
      'motoryzac',
      'papiernicz',
      'szkoln',
      'tekstyl',
      'niespozywcz',
      'non-food',
      'nonfood',
    ],
    textPatterns: [
      /\bskarpet(?:ki|y)\b/,
      /\bkoszulk[a-z]*\b/,
      /\bt-?shirt[a-z]*\b/,
      /\bspodnie\b/,
      /\bbluza\b/,
      /\bkurtka\b/,
      /\bkapcie\b/,
      /\bklapki\b/,
      /\bposciel\b/,
      /\bprzescieradl[a-z]*\b/,
      /\bpoduszk[a-z]*\b/,
      /\bpatelni[a-z]*\b/,
      /\bgarnek\b/,
      /\bgarnki\b/,
      /\bkubek\b/,
      /\bszklank[a-z]*\b/,
      /\btalerz[a-z]*\b/,
      /\bpojemnik (?:na|do)\b/,
      /\bmaselniczk[a-z]*\b/,
      /\bekspres do\b/,
      /\bmlynek do\b/,
      /\btarka do\b/,
      /\bnoz do\b/,
      /\bdeska do krojenia\b/,
      /\bczajnik[a-z]*\b/,
      /\btermos[a-z]*\b/,
      /\bbidon[a-z]*\b/,
      /\bkawiark[a-z]*\b/,
      /\bzaparzacz[a-z]*\b/,
      /\bforma do pieczenia\b/,
      /\bdoniczk[a-z]*\b/,
      /\bziemia do\b/,
      /\bnawoz[a-z]*\b/,
      /\bklocki\b/,
      /\bmaskotk[a-z]*\b/,
      /\bgra planszowa\b/,
      /\bbaterie\b/,
      /\bzarowk[a-z]*\b/,
      /\bprzedluzacz[a-z]*\b/,
      /\bkabel usb\b/,
      /\bladowark[a-z]*\b/,
      /\bsluchawk[a-z]*\b/,
      /\bzeszyt[a-z]*\b/,
      /\bdlugopis[a-z]*\b/,
      /\bkredki\b/,
    ],
  },
];

const FOOD_STEMS = new Set([
  // Grains, pasta, bread
  'ryz',
  'kasz',
  'makaron',
  'chleb',
  'bulk',
  'pieczyw',
  'mak',
  'platk',
  'musli',
  'owsiank',
  // Dairy & eggs
  'mlek',
  'masl',
  'ser',
  'smietan',
  'jogurt',
  'twarog',
  'kefir',
  'maslank',
  'jaj',
  'jajk',
  // Meat & fish
  'kurczak',
  'indyk',
  'wolowin',
  'wieprzowin',
  'schab',
  'szynk',
  'kielbas',
  'parowk',
  'boczek',
  'kabanos',
  'mies',
  'ryb',
  'losos',
  'tunczyk',
  'sledz',
  'dorsz',
  'makrel',
  'pasztet',
  // Drinks
  'kaw',
  'herbat',
  'wod',
  'sok',
  'napoj',
  'piw',
  'win',
  'cola',
  'lemoniad',
  // Sweets & snacks
  'czekolad',
  'ciastk',
  'wafel',
  'wafl',
  'baton',
  'cukierk',
  'zelk',
  'chips',
  'orzech',
  'miod',
  'dzem',
  'lod',
  'cukier',
  // Produce
  'ziemniak',
  'pomidor',
  'ogorek',
  'ogork',
  'papryk',
  'cebul',
  'czosnek',
  'marchew',
  'salat',
  'kapust',
  'brokul',
  'kalafior',
  'pieczark',
  'grzyb',
  'jablk',
  'banan',
  'pomarancz',
  'cytryn',
  'mandarynk',
  'winogron',
  'truskawk',
  'malin',
  'borowk',
  'awokado',
  'mango',
  'brzoskwini',
  'wisni',
  'owoc',
  'warzyw',
  'fasol',
  'kukurydz',
  'groszek',
  'oliwk',
  'migdal',
  'kokos',
  // Pantry & prepared foods
  'olej',
  'oliw',
  'ketchup',
  'majonez',
  'musztard',
  'sos',
  'zup',
  'pizza',
  'pizz',
  'pierog',
  'hummus',
  'tofu',
  'pesto',
  'przypraw',
  'pieprz',
  'wanili',
  'cynamon',
  'sol',
  'ocet',
  'spozywcz',
]);

type MatchQuality = 'exact' | 'stem';

export function foldPolishText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/g, (ch) => POLISH_CHAR_MAP[ch] ?? ch)
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
}

export function tokenizeSearchText(text: string): string[] {
  return foldPolishText(text)
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
}

export function stemPolishWord(word: string): string {
  const folded = foldPolishText(word.trim());
  if (folded.length < 4) return folded;

  for (const suffix of POLISH_SUFFIXES) {
    if (folded.endsWith(suffix) && folded.length - suffix.length >= 3) {
      return folded.slice(0, -suffix.length);
    }
  }
  return folded;
}

function readDetailString(details: unknown, key: string): string | null {
  if (!details || typeof details !== 'object' || Array.isArray(details)) return null;
  const field = (details as Record<string, unknown>)[key];
  const raw =
    field && typeof field === 'object' && !Array.isArray(field) && 'value' in field
      ? (field as { value?: unknown }).value
      : field;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractOfferFields(offer: SearchableOffer) {
  const sourceNames: string[] = [];
  const seenSourceNames = new Set<string>();
  const addSourceName = (candidate?: string | null) => {
    if (!candidate) return;
    const trimmed = candidate.trim();
    if (!trimmed || trimmed === offer.name || seenSourceNames.has(trimmed)) return;
    seenSourceNames.add(trimmed);
    sourceNames.push(trimmed);
  };

  addSourceName(offer.sourceName);
  if (offer.sources) {
    for (const source of offer.sources) addSourceName(source.sourceName);
  }

  const brand =
    (typeof offer.brand === 'string' && offer.brand.trim() ? offer.brand.trim() : null) ??
    readDetailString(offer.productDetails, 'brand');
  const category = offer.category?.trim() || null;

  const descriptionParts: string[] = [];
  if (offer.conditions?.trim()) descriptionParts.push(offer.conditions.trim());
  if (
    offer.assortment &&
    typeof offer.assortment === 'object' &&
    !Array.isArray(offer.assortment)
  ) {
    const assortmentName = (offer.assortment as { name?: unknown }).name;
    if (typeof assortmentName === 'string' && assortmentName.trim()) {
      descriptionParts.push(assortmentName.trim());
    }
  }
  for (const key of ['description', 'details', 'notes', 'variant', 'flavor', 'ingredients']) {
    const value = readDetailString(offer.productDetails, key);
    if (value) descriptionParts.push(value);
  }

  return {
    name: offer.name,
    sourceNames,
    brand,
    category,
    description: descriptionParts.length > 0 ? descriptionParts.join(' ') : null,
  };
}

function matchesCategoryKeyword(foldedText: string, keyword: string): boolean {
  if (keyword.length <= 4 && !keyword.includes(' ')) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`).test(foldedText);
  }
  return foldedText.includes(keyword);
}

export function classifyNonFoodOffer(offer: SearchableOffer): NonFoodCategory | null {
  const fields = extractOfferFields(offer);
  const foldedCategory = fields.category ? foldPolishText(fields.category) : '';
  const foldedProductText = foldPolishText(
    [offer.name, ...fields.sourceNames, offer.conditions ?? ''].filter(Boolean).join(' '),
  );

  for (const rule of NON_FOOD_CATEGORY_RULES) {
    if (
      foldedCategory &&
      rule.categoryKeywords.some((kw) => matchesCategoryKeyword(foldedCategory, kw))
    ) {
      return rule.category;
    }
    if (foldedProductText && rule.textPatterns.some((pattern) => pattern.test(foldedProductText))) {
      return rule.category;
    }
  }

  return null;
}

export function isNonFoodQuery(query: string): boolean {
  const folded = foldPolishText(query.trim());
  if (!folded) return false;

  return NON_FOOD_CATEGORY_RULES.some(
    (rule) =>
      rule.categoryKeywords.some((kw) => matchesCategoryKeyword(folded, kw)) ||
      rule.textPatterns.some((pattern) => pattern.test(folded)),
  );
}

export function isFoodQuery(query: string): boolean {
  if (isNonFoodQuery(query)) return false;
  const tokens = tokenizeSearchText(query);
  if (tokens.length === 0) return false;

  return tokens.some((token) => FOOD_STEMS.has(token) || FOOD_STEMS.has(stemPolishWord(token)));
}

function bestTokenMatchQuality(
  queryToken: string,
  fieldTokens: string[],
): { quality: MatchQuality; indices: number[] } | null {
  const queryStem = stemPolishWord(queryToken);
  const exactIndices: number[] = [];
  const stemIndices: number[] = [];

  for (let i = 0; i < fieldTokens.length; i++) {
    const ft = fieldTokens[i];
    if (ft === queryToken) {
      exactIndices.push(i);
    } else if (stemPolishWord(ft) === queryStem) {
      stemIndices.push(i);
    }
  }

  if (exactIndices.length > 0) return { quality: 'exact', indices: exactIndices };
  if (stemIndices.length > 0) return { quality: 'stem', indices: stemIndices };
  return null;
}

function hasContiguousTokenSequence(fieldTokens: string[], queryTokens: string[]): boolean {
  if (queryTokens.length === 0 || fieldTokens.length < queryTokens.length) return false;
  const queryStems = queryTokens.map(stemPolishWord);

  for (let start = 0; start <= fieldTokens.length - queryTokens.length; start++) {
    let matches = true;
    for (let offset = 0; offset < queryTokens.length; offset++) {
      const ft = fieldTokens[start + offset];
      const qt = queryTokens[offset];
      if (ft !== qt && stemPolishWord(ft) !== queryStems[offset]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

function hasModifierPrepositionBefore(fieldTokens: string[], index: number): boolean {
  for (let i = 0; i < index; i++) {
    if (MODIFIER_PREPOSITIONS.has(fieldTokens[i])) return true;
  }
  return false;
}

function scoreNameLikeField(text: string, foldedQuery: string, queryTokens: string[]): number {
  const fieldTokens = tokenizeSearchText(text);
  if (fieldTokens.length === 0) return 0;

  let tokenScore = 0;
  let matchedCount = 0;

  for (const qt of queryTokens) {
    const match = bestTokenMatchQuality(qt, fieldTokens);
    if (!match) continue;
    matchedCount++;

    let bestForToken = 0;
    for (const idx of match.indices) {
      const isHead = idx === 0;
      const afterModifier = !isHead && hasModifierPrepositionBefore(fieldTokens, idx);
      let points = 0;
      if (isHead) {
        points = match.quality === 'exact' ? 65 : 48;
      } else if (!afterModifier) {
        points = match.quality === 'exact' ? 45 : 32;
      } else {
        points = match.quality === 'exact' ? 25 : 18;
      }
      if (points > bestForToken) bestForToken = points;
    }
    tokenScore += bestForToken;
  }

  if (matchedCount === 0) return 0;

  let score = tokenScore;
  const foldedField = foldPolishText(text).trim();

  if (foldedField === foldedQuery) {
    score += 120;
  } else if (foldedField.startsWith(foldedQuery)) {
    const nextChar = foldedField.slice(foldedQuery.length, foldedQuery.length + 1);
    if (!nextChar || /[^a-z0-9]/.test(nextChar)) {
      score += 80;
    }
  }

  if (hasContiguousTokenSequence(fieldTokens, queryTokens)) {
    score += 45;
  }

  if (matchedCount === queryTokens.length) {
    score += Math.max(0, 10 - fieldTokens.length);
  }

  return score;
}

function scoreFlatField(
  text: string | null,
  queryTokens: string[],
  weights: { exact: number; stem: number },
  contiguousBonus = 0,
): { score: number; matchedTokens: Set<string> } {
  const matchedTokens = new Set<string>();
  if (!text) return { score: 0, matchedTokens };

  const fieldTokens = tokenizeSearchText(text);
  if (fieldTokens.length === 0) return { score: 0, matchedTokens };

  let score = 0;
  for (const qt of queryTokens) {
    const match = bestTokenMatchQuality(qt, fieldTokens);
    if (!match) continue;
    matchedTokens.add(qt);
    score += weights[match.quality];
  }

  if (
    contiguousBonus > 0 &&
    queryTokens.length > 1 &&
    hasContiguousTokenSequence(fieldTokens, queryTokens)
  ) {
    score += contiguousBonus;
  }

  return { score, matchedTokens };
}

export function scoreOfferRelevance(offer: SearchableOffer, query: string): number {
  const trimmed = query.trim();
  if (!trimmed) return 0;

  const fields = extractOfferFields(offer);
  const queryTokens = tokenizeSearchText(trimmed);
  const loweredQuery = trimmed.toLowerCase();
  const hasLiteralSpecial = /[%_\\]/.test(trimmed);

  const literalMatchesField = (text: string | null | undefined) =>
    Boolean(text && text.toLowerCase().includes(loweredQuery));

  if (queryTokens.length === 0) {
    if (literalMatchesField(fields.name)) return 100;
    if (fields.sourceNames.some((s) => literalMatchesField(s))) return 85;
    if (literalMatchesField(fields.brand)) return 40;
    if (literalMatchesField(fields.category)) return 25;
    if (literalMatchesField(fields.description)) return 15;
    return 0;
  }

  if (hasLiteralSpecial) {
    const matchesAnyLiteral =
      literalMatchesField(fields.name) ||
      fields.sourceNames.some((s) => literalMatchesField(s)) ||
      literalMatchesField(fields.brand) ||
      literalMatchesField(fields.category) ||
      literalMatchesField(fields.description);
    if (!matchesAnyLiteral) return 0;
  }

  const foldedQuery = foldPolishText(trimmed);
  const nameTokens = tokenizeSearchText(fields.name);
  const sourceTokenLists = fields.sourceNames.map((s) => tokenizeSearchText(s));
  const brandRes = scoreFlatField(fields.brand, queryTokens, { exact: 25, stem: 18 });
  const categoryRes = scoreFlatField(fields.category, queryTokens, {
    exact: 16,
    stem: 11,
  });
  const descriptionRes = scoreFlatField(
    fields.description,
    queryTokens,
    { exact: 10, stem: 7 },
    10,
  );

  for (const qt of queryTokens) {
    const inName = bestTokenMatchQuality(qt, nameTokens) !== null;
    const inSources = sourceTokenLists.some((tokens) => bestTokenMatchQuality(qt, tokens) !== null);
    const inSecondary =
      brandRes.matchedTokens.has(qt) ||
      categoryRes.matchedTokens.has(qt) ||
      descriptionRes.matchedTokens.has(qt);
    if (!inName && !inSources && !inSecondary) return 0;
  }

  const nameScore = scoreNameLikeField(fields.name, foldedQuery, queryTokens);
  let sourceNameScore = 0;
  for (const sourceName of fields.sourceNames) {
    const candidateScore = Math.round(
      scoreNameLikeField(sourceName, foldedQuery, queryTokens) * 0.85,
    );
    if (candidateScore > sourceNameScore) sourceNameScore = candidateScore;
  }

  const primaryScore = Math.max(nameScore, sourceNameScore);
  if (primaryScore > 0) {
    return primaryScore + brandRes.score + categoryRes.score + Math.min(descriptionRes.score, 15);
  }

  return brandRes.score + categoryRes.score + descriptionRes.score;
}

export function filterAndRankOffers<T extends SearchableOffer>(
  offers: T[],
  query: string,
  options?: { allowNonFood?: boolean },
): RankedOfferResult<T>[] {
  const matched: RankedOfferResult<T>[] = [];
  for (const offer of offers) {
    const score = scoreOfferRelevance(offer, query);
    if (score > 0) {
      matched.push({
        offer,
        score,
        nonFoodCategory: classifyNonFoodOffer(offer),
      });
    }
  }

  let filtered = matched;
  if (!options?.allowNonFood && !isNonFoodQuery(query)) {
    const foodQuery = isFoodQuery(query);
    const hasFoodResult = matched.some((m) => m.nonFoodCategory === null);
    if (foodQuery || hasFoodResult) {
      filtered = matched.filter((m) => m.nonFoodCategory === null);
    }
  }

  return filtered.sort((a, b) => b.score - a.score);
}
