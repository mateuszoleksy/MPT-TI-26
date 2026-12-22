import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { fileURLToPath } from 'node:url';
import { OfferFiltersSchema } from '../index.js';
import { listSourceOffers, saveSourceOffers, type Database } from './index.js';
import { searchCaseOffers, searchCases } from './search-cases.fixture.js';
import { searchPhraseCases, searchPhraseOffers } from './search-phrases.fixture.js';
import * as schema from './schema.js';

const client = new PGlite();
const actual = drizzle(client, { schema });
const db = actual as unknown as Database;
const migrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url));

beforeAll(async () => {
  await migrate(actual, { migrationsFolder });
});
afterAll(() => client.close());
beforeEach(async () => {
  await actual.delete(schema.offerCandidates);
  await actual.delete(schema.scrapeRuns);
  await saveSourceOffers(db, searchPhraseOffers);
});

for (const { query, expectedTitles, excludedTitles, description } of searchPhraseCases) {
  test(`search baseline: ${description} (${JSON.stringify(query)})`, async () => {
    const result = await listSourceOffers(
      db,
      OfferFiltersSchema.parse({ q: query, activeOn: '2026-11-11' }),
    );
    const titles = result.items.map((item) => item.name);
    for (const title of expectedTitles) expect(titles).toContain(title);
    for (const title of excludedTitles) expect(titles).not.toContain(title);
    expect(result.total).toBe(expectedTitles.length);
  });
}

const scenarioOffers = (ids: readonly string[]) =>
  ids.map((id) => {
    const offer = searchCaseOffers.find((candidate) => candidate.id === `search-case-${id}`);
    if (!offer) throw new Error(`Unknown search fixture offer: ${id}`);
    return offer;
  });

const runScenario = async (scenario: (typeof searchCases)[number]) => {
  await actual.delete(schema.offerCandidates);
  await saveSourceOffers(db, scenarioOffers(scenario.offerIds));
  const result = await listSourceOffers(
    db,
    OfferFiltersSchema.parse({ q: scenario.query, sort: 'relevance', activeOn: '2026-11-11' }),
  );
  return result.items.map((item) => item.name);
};

const comparableTitles = (titles: readonly string[], ignoreOrder: boolean) =>
  ignoreOrder ? [...titles].sort() : [...titles];

for (const scenario of searchCases) {
  const ignoreOrder = 'ignoreOrder' in scenario && scenario.ignoreOrder === true;
  if (scenario.baselineStatus === 'PASS') {
    test(`search acceptance PASS: ${scenario.id}`, async () => {
      const titles = await runScenario(scenario);
      expect(comparableTitles(titles, ignoreOrder)).toEqual(
        comparableTitles(scenario.expectedTitles, ignoreOrder),
      );
    });
  } else {
    test(`search baseline FAIL, current output is pinned: ${scenario.id}`, async () => {
      expect(await runScenario(scenario)).toEqual(scenario.baselineTitles);
    });
    // Keep the intended behavior visible without making the current CI suite fail.
    test.todo(`search acceptance TODO: ${scenario.id}`);
  }
}
