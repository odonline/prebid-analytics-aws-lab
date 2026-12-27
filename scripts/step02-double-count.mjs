// Step 2 (B4): writes the requests that step02-double-count.ps1 sends, one JSON file per AWS CLI call.
// One small batch of a test site that is not in the seed. It never calls AWS.
// Usage: node step02-double-count.mjs <output folder> <sites table> <metrics table>
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { aggregate, dimensionValues, rawObjects, toItem, uuidFrom } from './step02-seed-lib.mjs';

const [seedOutput, sitesTable, metricsTable] = process.argv.slice(2);
const { windowUtc } = JSON.parse(readFileSync(join(seedOutput, 'manifest.json'), 'utf8'));
const at = Date.parse(windowUtc.endExclusive) - 12 * 3600 * 1000; // noon UTC of the last day of the seed

const site = {
  siteId: uuidFrom('double-count|site'), domain: 'double-count.example', timeZone: 'Europe/Madrid',
  settings: { samplingRate: 1, liveWindowDays: 3, hourlyRetentionDays: 9, globalHourlyRetentionDays: 32, trackAdUnits: true, trackGeo: true, trackRenders: true, trackViewable: true },
};
const auction = {
  auctionId: uuidFrom('double-count|auction'), adUnitCode: 'div-top', domain: site.domain, geo: 'ES', deviceType: 'mobile',
  pageUrl: `https://${site.domain}/`, userAgent: 'Mozilla/5.0 (fake)',
  prebidVersion: '9.0.0', analyticsVersion: '1.0.0', schemaVersion: '1.0.0',
};
const common = { ...auction, bidder: 'rubicon' };
const bid = { cpm: 2.5, currency: 'USD', size: '300x250', mediaType: 'banner' };
const events = [
  { eventType: 'auctionInit', timestamp: at, ...auction },
  { eventType: 'bidRequested', timestamp: at, ...common },
  { eventType: 'bidResponse', timestamp: at + 200, ...common, ...bid, timeToRespond: 200 },
  { eventType: 'bidWon', timestamp: at + 1500, ...common, ...bid, adId: 'ad-1' },
  { eventType: 'renderAd', timestamp: at + 2000, ...common, adId: 'ad-1', winner: 'prebid', size: [300, 250] },
];

const out = join(seedOutput, 'double-count');
rmSync(out, { recursive: true, force: true });
mkdirSync(out);
const write = (name, value) => writeFileSync(join(out, name), JSON.stringify(value, null, 2));

// The rows a batch adds up to, as atomic updates: ADD the counters, SET the two times.
const rows = aggregate(site, events);
rows.forEach(({ pk, sk, counters, expiresAt }, i) => {
  const names = {}, values = { ':u': at / 1000 }, adds = [];
  Object.entries(counters).forEach(([name, n], c) => { names[`#c${c}`] = name; values[`:c${c}`] = n; adds.push(`#c${c} :c${c}`); });
  if (expiresAt) values[':e'] = expiresAt;
  write(`update-${String(i + 1).padStart(2, '0')}.json`, {
    TableName: metricsTable, Key: toItem({ pk, sk }), ReturnValues: 'ALL_NEW',
    UpdateExpression: `ADD ${adds.join(', ')} SET updatedAt = :u${expiresAt ? ', expiresAt = :e' : ''}`,
    ExpressionAttributeNames: names, ExpressionAttributeValues: toItem(values),
  });
});

// One of the dimension values. A real batch would try to create all of them.
const { key, firstSeen } = dimensionValues(events, site.settings).find((d) => d.key.startsWith('bidder#'));
const dim = { pk: `SITE#${site.siteId}`, sk: `DIM#${key}` };
write('dimension.json', { TableName: sitesTable, Item: toItem({ ...dim, firstSeen }), ConditionExpression: 'attribute_not_exists(pk)' });

const [[rawKey, body]] = rawObjects(site, [{ batchId: uuidFrom('double-count|batch'), events }]);
writeFileSync(join(out, 'batch.jsonl'), body);

const remove = (item) => ({ DeleteRequest: { Key: toItem(item) } });
write('cleanup.json', { RequestItems: { [metricsTable]: rows.map(({ pk, sk }) => remove({ pk, sk })), [sitesTable]: [remove(dim)] } });
write('info.json', { siteId: site.siteId, rawKey, events: events.length, rows: rows.length });
