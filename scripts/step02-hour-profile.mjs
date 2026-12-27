// Step 2 (B4): AP10. Adds up the hourly rows of a query by site-local hour of the day and compares
// the result with the raw events of the same range, each counted by the local hour of its own time.
// Called by step02-access-patterns.ps1, only for a site whose offset is a whole number of hours.
// Usage: node step02-hour-profile.mjs <query result> <seed-output> <site id> <global|bidder> <now, epoch seconds>
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { hourProfile, localHour, toCents, utcHour } from './step02-seed-lib.mjs';

const [queryFile, out, siteId, dimension, nowText] = process.argv.slice(2);
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const site = readJson(join(out, 'manifest.json')).sites.find((s) => s.siteId === siteId);
const settings = readFileSync(join(out, 'sites.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  .find((i) => i.pk.S === `SITE#${siteId}` && i.sk.S === 'META').settings.M;
const { from, to } = site.fullLocalDaysUtcHours;

const rows = readJson(queryFile).Items.map(({ pk, sk, expiresAt, updatedAt, ...rest }) => ({
  sk: sk.S, counters: Object.fromEntries(Object.entries(rest).filter(([, v]) => v.N).map(([k, v]) => [k, Number(v.N)])),
}));
const actual = hourProfile(rows, site.timeZone);

// Counters that need only one event. The rendered ones need the matching of B1.4, which has its own tests.
const added = {
  auctionInit: () => ({ auctions: 1 }),
  bidRequested: () => ({ requests: 1 }),
  bidResponse: () => ({ responses: 1 }),
  bidWon: (e) => ({ wins: 1, revenue: toCents(e.cpm) }),
  renderAd: (e) => (e.winner === 'prebid' ? { renders: 1 } : {}),
};
const counters = ['requests', 'responses', 'wins', 'revenue', 'renders', ...(dimension === 'global' ? ['auctions', 'samplingRateCount'] : [])];
const days = Number(settings[dimension === 'global' ? 'globalHourlyRetentionDays' : 'hourlyRetentionDays'].N);
const isAlive = (hour) => Date.parse(`${hour}:00:00Z`) / 1000 + days * 86400 > Number(nowText);

const expected = new Map();
const folder = join(out, 'raw', siteId);
for (const name of readdirSync(folder, { recursive: true })) {
  if (!statSync(join(folder, name)).isFile()) continue;
  for (const e of readFileSync(join(folder, name), 'utf8').trim().split('\n').map((l) => JSON.parse(l))) {
    const hour = utcHour(e.timestamp);
    if (hour < from || hour >= to || !isAlive(hour)) continue;
    const values = { ...added[e.eventType]?.(e), ...(dimension === 'global' ? { samplingRateCount: 1 } : {}) };
    if (Object.keys(values).length === 0 || (dimension === 'bidder' && !e.bidder)) continue;
    const key = `${dimension === 'global' ? 'all' : e.bidder} ${localHour(e.timestamp, site.timeZone)}`;
    const total = expected.get(key) ?? {};
    for (const [c, n] of Object.entries(values)) total[c] = (total[c] ?? 0) + n;
    expected.set(key, total);
  }
}

const wrong = [];
for (const key of new Set([...expected.keys(), ...actual.keys()])) {
  for (const c of counters) {
    const [e, a] = [expected.get(key)?.[c] ?? 0, actual.get(key)?.[c] ?? 0];
    if (e !== a) wrong.push(`${key} ${c}: expected ${e}, got ${a}`);
  }
}
if (dimension === 'global') {   // ratios are computed from the sums, never averaged
  console.log('hour  auctions  requests  wins  win rate %  eCPM USD');
  for (const [key, t] of [...actual].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const cells = [t.auctions, t.requests, t.wins, t.responses ? (t.wins / t.responses * 100).toFixed(1) : '0', t.renders ? (t.renderedRevenue / t.renders / 100).toFixed(2) : '0'];
    console.log(`${key.split(' ')[1].padEnd(4)}  ${[8, 8, 4, 10, 8].map((w, i) => String(cells[i]).padStart(w)).join('  ')}`);
  }
}
if (expected.size === 0) wrong.push('no raw event in the range: an empty result proves nothing');
if (wrong.length) console.log(`${wrong.length} differences, first: ${wrong[0]}`);
process.exit(wrong.length ? 1 : 0);
