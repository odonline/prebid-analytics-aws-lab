// Step 2 (B3): writes the fake data to seed-output/ (ignored by git). It never calls AWS.
// Usage: node scripts/step02-seed-generate.mjs [--seed lab] [--base-date 2026-01-31]
//        [--days 3] [--sites 3] [--bidders 3] [--auctions 10]
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  MAX_BIDDERS, MAX_SITES, MIN_AUCTIONS, aggregate, dimensionValues, firstUtcHour, localDate, localMidnights, makeBatches, makeSites,
  rawObjects, sha256, toItem,
} from './step02-seed-lib.mjs';

const DAY = 86400000;
const text = (value) => ({ type: 'string', default: value });
const { values: args } = parseArgs({
  options: {
    seed: text('lab'), 'base-date': text(new Date().toISOString().slice(0, 10)),
    days: text('3'), sites: text('3'), bidders: text('3'), auctions: text('10'),
  },
});

function whole(name, min, max) {
  const n = Number(args[name]);
  if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
  return n;
}
const days = whole('days', 2, 31);
const sites = whole('sites', 1, MAX_SITES);
const bidders = whole('bidders', 1, MAX_BIDDERS);
const auctions = whole('auctions', 1, 1000);
if (days * auctions < MIN_AUCTIONS) throw new Error(`days x auctions must be at least ${MIN_AUCTIONS}`);
const end = Date.parse(`${args['base-date']}T00:00:00Z`);
if (Number.isNaN(end) || new Date(end).toISOString().slice(0, 10) !== args['base-date']) throw new Error('--base-date must be a real date, yyyy-MM-dd');
const start = end - days * DAY;
const updatedAt = end / 1000;

const siteItems = [], metricItems = [], raw = new Map(), siteInfo = [];
let eventCount = 0;
for (const site of makeSites({ seed: args.seed, sites })) {
  const batches = makeBatches({ seed: args.seed, site, start, end, bidders, auctions });
  const events = batches.flatMap((b) => b.events);
  eventCount += events.length;

  const pk = `SITE#${site.siteId}`;
  siteItems.push({
    pk, sk: 'META', name: site.name, domain: site.domain, status: 'active',
    apiKeyHash: sha256(site.apiKey), timeZone: site.timeZone, settings: site.settings,
  });
  for (const { key, firstSeen } of dimensionValues(events, site.settings)) siteItems.push({ pk, sk: `DIM#${key}`, firstSeen });
  for (const { counters, ...row } of aggregate(site, events)) metricItems.push({ ...row, ...counters, updatedAt });
  for (const [key, body] of rawObjects(site, batches)) raw.set(key, body);

  // The first and last local days are cut by the UTC window: B4 must read only the full ones.
  const midnights = localMidnights(start, end, site.timeZone);
  siteInfo.push({
    siteId: site.siteId, apiKey: site.apiKey, name: site.name, timeZone: site.timeZone,
    fullLocalDays: midnights.slice(0, -1).map((t) => localDate(t, site.timeZone)),
    // The UTC hours that start inside those days, for AP10. The end is exclusive.
    fullLocalDaysUtcHours: { from: firstUtcHour(midnights[0]), to: firstUtcHour(midnights.at(-1)) },
  });
}

// Start from an empty folder, so files of an earlier run are never loaded by mistake.
const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'seed-output');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const toLines = (items) => items.map((i) => JSON.stringify(toItem(i))).join('\n') + '\n';
writeFileSync(join(out, 'sites.jsonl'), toLines(siteItems));
writeFileSync(join(out, 'metrics.jsonl'), toLines(metricItems));
for (const [key, body] of raw) {
  mkdirSync(dirname(join(out, key)), { recursive: true });
  writeFileSync(join(out, key), body);
}
const manifest = {
  parameters: { seed: args.seed, baseDate: args['base-date'], days, sites, bidders, auctions },
  windowUtc: { start: new Date(start).toISOString(), endExclusive: new Date(end).toISOString() },
  counts: {
    events: eventCount, siteItems: siteItems.length, metricRows: metricItems.length,
    hourlyRows: metricItems.filter((m) => m.expiresAt).length, rawObjects: raw.size,
  },
  sites: siteInfo,
};
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ parameters: manifest.parameters, windowUtc: manifest.windowUtc, counts: manifest.counts }, null, 2));
