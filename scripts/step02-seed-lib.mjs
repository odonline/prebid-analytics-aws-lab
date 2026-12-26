// Step 2 (B3): pure functions of the fake data seed. No npm packages, no AWS calls, no clock:
// everything comes from the arguments, so the same input always gives the same output.
// Rules implemented here: Docs/Learn/02-s3-dynamodb-tenant-model.md, B1.3 to B1.8.
import { createHash } from 'node:crypto';

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const MATCH_WINDOW_MS = 60 * SECOND;   // a render matches a win up to 60 s old
const MAX_RESPONSE_MS = 3000;
export const LIMIT_CPMS = [0.004, 2.99, 3.00, 3.07, 7.99, 8.00, 19.99, 20.00];
export const MIN_AUCTIONS = 6;         // 4 auctions carry LIMIT_CPMS, 2 carry the late renders

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// UUID with the version (4) and variant bits set, derived from text instead of random.
export function uuidFrom(text) {
  const h = sha256(text);
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

// mulberry32: small seeded generator. Good for fake data, never for secrets.
export function randomFrom(text) {
  let a = parseInt(sha256(text).slice(0, 8), 16);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const formatters = new Map();
export function localDate(ms, timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  }
  const p = Object.fromEntries(formatters.get(timeZone).formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

export const utcHour = (ms) => new Date(ms).toISOString().slice(0, 13);

// Instants in [start, end] where the site-local date changes. Offsets are multiples of 15 minutes.
export function localMidnights(start, end, timeZone) {
  const found = [];
  for (let t = start; t <= end; t += 15 * MINUTE) {
    if (localDate(t, timeZone) !== localDate(t - 1, timeZone)) found.push(t);
  }
  return found;
}

export const toCents = (cpm) => Math.round(cpm * 100);

export function cpmBucket(cpm) {
  const cents = toCents(cpm);
  const step = cents < 300 ? 1 : cents < 800 ? 5 : 10;
  const bucket = cents >= 2000 ? 2000 : Math.floor(cents / step) * step;
  return `b${String(bucket).padStart(4, '0')}`;
}

const bareDomain = (d) => d.toLowerCase().replace(/^www\./, '');
export const isAccepted = (event, site) => bareDomain(event.domain) === bareDomain(site.domain);

// ---- Fake sites and events ----

const SITE_TEMPLATES = [
  { name: 'Lab News Madrid', domain: 'madrid-news.example', timeZone: 'Europe/Madrid', granularity: 'dense', samplingRate: 1, trackRenders: true, geos: ['ES', 'FR', 'PT'] },
  { name: 'Lab Cricket Delhi', domain: 'delhi-cricket.example', timeZone: 'Asia/Kolkata', granularity: 'medium', samplingRate: 0.5, trackRenders: true, geos: ['IN', 'AE', 'GB'] },
  { name: 'Lab Recipes New York', domain: 'ny-recipes.example', timeZone: 'America/New_York', granularity: 'auto', samplingRate: 0.25, trackRenders: false, geos: ['US', 'CA', 'MX'] },
];
// Each bidder has its own CPM range, so each distribution has a different shape.
const BIDDERS = [
  { code: 'rubicon', min: 0.5, max: 6 },
  { code: 'appnexus', min: 0.05, max: 2 },
  { code: 'pubmatic', min: 1, max: 12 },
  { code: 'openx', min: 0.1, max: 4 },
  { code: 'criteo', min: 2, max: 25 },
];
const AD_UNITS = [
  { code: 'div-top', sizes: ['728x90', '970x250'], mediaTypes: ['banner'] },
  { code: '/1234/home#sidebar', sizes: ['300x250'], mediaTypes: ['banner', 'video'] }, // '#' on purpose
];
const DEVICES = ['mobile', 'mobile', 'desktop', 'tablet'];
export const MAX_SITES = SITE_TEMPLATES.length;
export const MAX_BIDDERS = BIDDERS.length;

export function makeSites({ seed, sites }) {
  return SITE_TEMPLATES.slice(0, sites).map((t, i) => ({
    siteId: uuidFrom(`${seed}|site|${i}`),
    apiKey: uuidFrom(`${seed}|apiKey|${i}`),
    name: t.name, domain: t.domain, timeZone: t.timeZone, geos: t.geos,
    settings: {
      priceGranularity: t.granularity, samplingRate: t.samplingRate, liveWindowDays: 3, hourlyRetentionDays: 7,
      trackAdUnits: true, trackGeo: true, trackRenders: t.trackRenders, trackViewable: t.trackRenders,
    },
  }));
}

// Events of one site in the UTC window [start, end), as batches of up to 10 (the SDK buffer).
export function makeBatches({ seed, site, start, end, bidders, auctions }) {
  const id = `${seed}|${site.siteId}|${start}`;
  const rnd = randomFrom(id);
  const pick = (list) => list[Math.floor(rnd() * list.length)];
  const days = Math.round((end - start) / DAY);
  const total = days * auctions;
  const lateHour = start + 6 * HOUR;
  const lateDay = localMidnights(start + 15 * MINUTE, end - 15 * MINUTE, site.timeZone)[0];
  const batches = [];

  for (let a = 0; a < total; a++) {
    // Auctions 4 and 5 win 1 s before an hour and a local day end, and render after it.
    const lateEdge = a === 4 ? lateHour : a === 5 ? lateDay : null;
    const day = Math.floor(a / auctions);
    const t0 = lateEdge ? lateEdge - 2500 : start + day * DAY + Math.floor(rnd() * (DAY - 2 * MINUTE));
    const auctionId = uuidFrom(`${id}|auction|${a}`);
    const geo = rnd() < 0.05 || a === 0 ? undefined : pick(site.geos);
    const deviceType = rnd() < 0.05 || a === 1 ? undefined : pick(DEVICES);
    const events = [];
    const add = (eventType, timestamp, adUnitCode, extra = {}) => events.push({
      eventType, timestamp, auctionId, adUnitCode, domain: site.domain, geo, deviceType,
      prebidVersion: '9.0.0', analyticsVersion: '1.0.0', ...extra,
    });

    AD_UNITS.forEach((unit, u) => {
      add('auctionInit', t0, unit.code);
      const bids = [];
      BIDDERS.slice(0, bidders).forEach((b, bi) => {
        add('bidRequested', t0 + 5, unit.code, { bidder: b.code });
        const fixedCpm = bi === 0 && a < 4 ? LIMIT_CPMS[a * 2 + u] : undefined;
        const roll = fixedCpm !== undefined || (lateEdge && bi === 0) ? 0 : rnd();
        if (roll < 0.65) {
          const cpm = fixedCpm ?? Number((b.min + (b.max - b.min) * rnd() ** 2).toFixed(2));
          const timeToRespond = lateEdge ? 200 + bi : 80 + Math.floor(rnd() * 900);
          const bid = {
            bidder: b.code, cpm, currency: 'USD', size: pick(unit.sizes), mediaType: pick(unit.mediaTypes),
            adId: uuidFrom(`${auctionId}|${unit.code}|${b.code}`).slice(0, 13),
          };
          add('bidResponse', t0 + 5 + timeToRespond, unit.code, { ...bid, timeToRespond });
          bids.push(bid);
        } else if (roll < 0.88) add('noBid', t0 + 300, unit.code, { bidder: b.code });
        else if (roll < 0.96) add('timeout', t0 + 1000, unit.code, { bidder: b.code, timeout: 1000 });
        else add('bidderError', t0 + 250, unit.code, { bidder: b.code, errorCode: 'HTTP_500' });
      });
      add('auctionEnd', t0 + 1010, unit.code);

      const best = bids.sort((x, y) => y.cpm - x.cpm)[0];
      const wins = best && (lateEdge || rnd() < 0.8);
      const wonAt = t0 + 1500;
      if (wins) add('bidWon', wonAt, unit.code, best);
      if (!site.settings.trackRenders) return;
      const renderedAt = lateEdge ? lateEdge + 500 : wonAt + 200 + Math.floor(rnd() * 3000);
      const fate = lateEdge ? 0 : rnd();
      if (wins && fate < 0.85) {
        // Some renders have no adId and are matched by auction, bidder and ad unit.
        const adId = rnd() < 0.2 ? undefined : best.adId;
        add('renderAd', renderedAt, unit.code, { bidder: best.bidder, size: best.size, adId });
        if (site.settings.trackViewable && rnd() < 0.7) add('bidViewable', renderedAt + 1000, unit.code, { bidder: best.bidder, adId });
      } else if (!wins && best && fate < 0.3) {
        // The browser never sent the bidWon: counted in renders, not in renderedWins.
        add('renderAd', renderedAt, unit.code, { bidder: best.bidder, size: best.size, adId: best.adId });
      } else if (!wins) {
        // No Prebid bidder: a direct ad server win or an empty slot. Stored raw, never counted.
        add('renderAd', renderedAt, unit.code, fate < 0.6 ? { size: unit.sizes[0] } : {});
      }
    });

    events.sort((x, y) => x.timestamp - y.timestamp);
    for (let i = 0; i < events.length; i += 10) {
      batches.push({ batchId: uuidFrom(`${id}|batch|${a}|${i}`), events: events.slice(i, i + 10) });
    }
  }
  return batches;
}

// ---- Events to rows ----

const BID_COUNTERS = ['responses', 'cpmSum', 'responseTimeSum', 'wins', 'revenue'];
const RENDER_COUNTERS = ['renders', 'renderedWins', 'renderedRevenue'];
const ALL = ['auctions', 'requests', 'nobids', 'timeouts', 'errors', ...BID_COUNTERS, ...RENDER_COUNTERS, 'viewables'];
const NO_AUCTIONS = ALL.filter((c) => c !== 'auctions');
const COUNTERS_BY_DIMENSION = {
  global: [...ALL, 'samplingRateSum', 'samplingRateCount'],
  adunit: ALL, domain: ALL,
  bidder: NO_AUCTIONS, bidderGeo: NO_AUCTIONS, bidderAdUnit: NO_AUCTIONS, bidderDevice: NO_AUCTIONS,
  size: [...BID_COUNTERS, ...RENDER_COUNTERS],
  mediaType: [...BID_COUNTERS, 'renderedWins', 'renderedRevenue'],
};

export function countersOf(dimension, settings) {
  return COUNTERS_BY_DIMENSION[dimension].filter((c) =>
    (settings.trackRenders || !RENDER_COUNTERS.includes(c)) && (settings.trackViewable || c !== 'viewables'));
}

// What one event adds. Renders and viewables without a bidder were not filled by Prebid.
function countersOfEvent(e) {
  switch (e.eventType) {
    case 'auctionInit': return { auctions: 1 };
    case 'bidRequested': return { requests: 1 };
    case 'noBid': return { nobids: 1 };
    case 'timeout': return { timeouts: 1 };
    case 'bidderError': return { errors: 1 };
    case 'bidResponse': return { responses: 1, cpmSum: toCents(e.cpm), responseTimeSum: Math.min(e.timeToRespond, MAX_RESPONSE_MS) };
    case 'bidWon': return { wins: 1, revenue: toCents(e.cpm) };
    case 'renderAd': return e.bidder ? { renders: 1 } : {};
    case 'bidViewable': return e.bidder ? { viewables: 1 } : {};
    default: return {};
  }
}

// Dimension rows an event belongs to: [dimension, bidder part of the pk or null, value].
function targetsOf(e, settings) {
  const bidder = e.bidder ?? 'unknown', geo = e.geo ?? 'unknown', device = e.deviceType ?? 'unknown';
  const targets = [['global', null, 'all'], ['domain', null, bareDomain(e.domain)]];
  if (settings.trackAdUnits) targets.push(['adunit', null, e.adUnitCode]);
  if (e.eventType !== 'auctionInit' && e.eventType !== 'auctionEnd') {
    targets.push(['bidder', null, bidder], ['bidderDevice', bidder, device]);
    if (settings.trackAdUnits) targets.push(['bidderAdUnit', bidder, e.adUnitCode]);
    if (settings.trackGeo) targets.push(['bidderGeo', bidder, geo]);
  }
  if (e.size) targets.push(['size', null, e.size]);
  if (e.mediaType) targets.push(['mediaType', null, e.mediaType]);
  return targets;
}

const matchKey = (e) => `${e.auctionId}|${e.bidder}|${e.adUnitCode}`;

// Finds the win of each render: by adId, or by auction, bidder and ad unit. Both within 60 s.
export function matchRenders(events) {
  const byAdId = new Map(), byKey = new Map(), matches = [];
  for (const e of events) {
    if (e.eventType !== 'bidWon') continue;
    if (e.adId) byAdId.set(e.adId, e);
    byKey.set(matchKey(e), e);
  }
  for (const e of events) {
    if (e.eventType !== 'renderAd' || !e.bidder) continue;
    const win = e.adId ? byAdId.get(e.adId) : byKey.get(matchKey(e));
    if (win && e.timestamp >= win.timestamp && e.timestamp - win.timestamp <= MATCH_WINDOW_MS) matches.push({ render: e, win });
  }
  return matches;
}

export function aggregate(site, allEvents) {
  const { settings, siteId, timeZone } = site;
  const retention = Math.max(settings.hourlyRetentionDays, settings.liveWindowDays) * DAY;
  const rows = new Map();

  function addTo(timestamp, [dimension, bidder, value], values) {
    const pk = `SITE#${siteId}#${dimension}${bidder === null ? '' : `#${bidder}`}`;
    const hour = utcHour(timestamp);
    for (const [prefix, period] of [['H', hour], ['D', localDate(timestamp, timeZone)]]) {
      const sk = `${prefix}#${period}#${value}`;
      let row = rows.get(`${pk}\n${sk}`);
      if (!row) {
        row = { pk, sk, counters: {} };
        // A tracked counter starts at 0; an untracked one is absent, which readers show as "no data".
        for (const c of dimension === 'bidderCpm' ? ['responses'] : countersOf(dimension, settings)) row.counters[c] = 0;
        if (prefix === 'H') row.expiresAt = (Date.parse(`${hour}:00:00Z`) + retention) / SECOND;
        rows.set(`${pk}\n${sk}`, row);
      }
      for (const [name, n] of Object.entries(values)) {
        if (dimension === 'bidderCpm') row.counters[name] = (row.counters[name] ?? 0) + n;
        else if (name in row.counters) row.counters[name] += n;
      }
    }
  }

  const events = allEvents.filter((e) => isAccepted(e, site));
  for (const e of events) {
    addTo(e.timestamp, ['global', null, 'all'], { samplingRateSum: Math.round(settings.samplingRate * 10000), samplingRateCount: 1 });
    const values = countersOfEvent(e);
    const stored = Object.keys(values).filter((c) => countersOf('global', settings).includes(c));
    if (stored.length === 0) continue;
    for (const target of targetsOf(e, settings)) {
      if (stored.some((c) => countersOf(target[0], settings).includes(c))) addTo(e.timestamp, target, values);
    }
    if (e.eventType === 'bidResponse') {
      addTo(e.timestamp, ['bidderCpm', e.bidder ?? 'unknown', settings.trackAdUnits ? e.adUnitCode : 'all'], { responses: 1, [cpmBucket(e.cpm)]: 1 });
    }
  }
  if (settings.trackRenders) {
    for (const { render, win } of matchRenders(events)) {
      // Time of the render, dimension values of the win.
      for (const target of targetsOf(win, settings)) {
        addTo(render.timestamp, target, { renderedWins: 1, renderedRevenue: toCents(win.cpm) });
      }
    }
  }
  return [...rows.values()].sort((x, y) => (x.pk + x.sk < y.pk + y.sk ? -1 : 1));
}

// Every dimension value seen, with the time of its first event.
export function dimensionValues(events, settings) {
  const seen = new Map();
  for (const e of events) {
    const values = [['domain', bareDomain(e.domain)], ['device', e.deviceType ?? 'unknown']];
    if (e.bidder) values.push(['bidder', e.bidder]);
    if (settings.trackAdUnits) values.push(['adunit', e.adUnitCode]);
    if (settings.trackGeo) values.push(['geo', e.geo ?? 'unknown']);
    if (e.size) values.push(['size', e.size]);
    if (e.mediaType) values.push(['mediaType', e.mediaType]);
    for (const [type, value] of values) {
      const key = `${type}#${value}`;
      seen.set(key, Math.min(seen.get(key) ?? Infinity, Math.floor(e.timestamp / SECOND)));
    }
  }
  return [...seen].sort(([x], [y]) => (x < y ? -1 : 1)).map(([key, firstSeen]) => ({ key, firstSeen }));
}

// ---- Output formats ----

// DynamoDB JSON: every value carries its type. Numbers travel as text.
export function toDynamo(value) {
  if (typeof value === 'number') return { N: String(value) };
  if (typeof value === 'boolean') return { BOOL: value };
  if (typeof value === 'string') return { S: value };
  return { M: Object.fromEntries(Object.entries(value).map(([k, v]) => [k, toDynamo(v)])) };
}
export const toItem = (object) => toDynamo(object).M;

// One S3 object per batch and UTC hour of the event.
export function rawObjects(site, batches) {
  const objects = new Map();
  for (const { batchId, events } of batches) {
    for (const e of events) {
      const key = `raw/${site.siteId}/${utcHour(e.timestamp).replaceAll('-', '/').replace('T', '/')}/${batchId}.jsonl`;
      const line = JSON.stringify({ clientId: site.siteId, samplingRate: site.settings.samplingRate, ...e });
      objects.set(key, (objects.get(key) ?? '') + line + '\n');
    }
  }
  return objects;
}
