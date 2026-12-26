// Step 2 (B3): checks of the seed functions. Run: node --test scripts/step02-seed.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LIMIT_CPMS, aggregate, cpmBucket, isAccepted, localDate, localMidnights, makeBatches, makeSites, matchRenders, toCents, utcHour,
} from './step02-seed-lib.mjs';

const DAY = 86400000;
const end = Date.parse('2026-01-31T00:00:00Z'), start = end - 3 * DAY;
const sites = makeSites({ seed: 'test', sites: 3 });
const batchesOf = (site) => makeBatches({ seed: 'test', site, start, end, bidders: 3, auctions: 10 });
const eventsOf = (site) => batchesOf(site).flatMap((b) => b.events);
const [madrid, delhi, newYork] = sites;
const rowsOf = (rows, dimension, prefix) => rows.filter((r) => r.pk.split('#')[2] === dimension && r.sk.startsWith(prefix));
const sum = (rows, counter) => rows.reduce((n, r) => n + (r.counters[counter] ?? 0), 0);
const bucketsOf = (row) => Object.entries(row.counters).filter(([k]) => /^b\d{4}$/.test(k));

test('CPM buckets at the limits', () => {
  assert.deepEqual(LIMIT_CPMS.map(cpmBucket), ['b0000', 'b0299', 'b0300', 'b0305', 'b0795', 'b0800', 'b1990', 'b2000']);
  assert.deepEqual([2.5, 2.05, 55].map(cpmBucket), ['b0250', 'b0205', 'b2000']);
});

test('local date around midnight and on the day the clock goes back', () => {
  const madridDate = (iso) => localDate(Date.parse(iso), 'Europe/Madrid');
  assert.equal(madridDate('2026-10-24T21:59:59Z'), '2026-10-24'); // still +02:00
  assert.equal(madridDate('2026-10-24T22:00:00Z'), '2026-10-25');
  assert.equal(madridDate('2026-10-25T22:30:00Z'), '2026-10-25'); // now +01:00: a fixed +02:00 would say the 26th
  assert.equal(madridDate('2026-10-25T23:00:00Z'), '2026-10-26');
  const [a, b] = localMidnights(Date.parse('2026-10-24T12:00:00Z'), Date.parse('2026-10-26T12:00:00Z'), 'Europe/Madrid');
  assert.equal((b - a) / 3600000, 25); // that day has 25 hours
  assert.equal(localDate(Date.parse('2026-01-30T18:29:59Z'), 'Asia/Kolkata'), '2026-01-30');
  assert.equal(localDate(Date.parse('2026-01-30T18:30:00Z'), 'Asia/Kolkata'), '2026-01-31');
});

test('the same input gives the same output, another seed does not', () => {
  assert.deepEqual(batchesOf(madrid), batchesOf(madrid));
  assert.deepEqual(aggregate(madrid, eventsOf(madrid)), aggregate(madrid, eventsOf(madrid)));
  assert.notEqual(makeSites({ seed: 'other', sites: 1 })[0].siteId, madrid.siteId);
  assert.match(madrid.siteId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('events look like SDK events', () => {
  for (const site of sites) {
    const events = eventsOf(site);
    const keys = events.map((e) => [e.eventType, e.auctionId, e.bidder, e.adUnitCode].join('|'));
    assert.equal(new Set(keys).size, keys.length);
    for (const e of events) {
      assert.ok(e.timestamp >= start && e.timestamp < end);
      assert.ok(isAccepted(e, site));
      if (e.size) assert.ok(['bidResponse', 'bidWon', 'renderAd'].includes(e.eventType));
      if (e.mediaType) assert.ok(['bidResponse', 'bidWon'].includes(e.eventType));
    }
    const cpms = events.filter((e) => e.eventType === 'bidResponse').map((e) => e.cpm);
    for (const limit of LIMIT_CPMS) assert.ok(cpms.includes(limit));
    assert.ok(events.some((e) => e.geo === undefined) && events.some((e) => e.deviceType === undefined));
  }
  assert.ok(isAccepted({ domain: 'www.madrid-news.example' }, madrid));
  assert.ok(!isAccepted({ domain: 'copycat.example' }, madrid));
});

test('some renders fall in the hour and in the local day after their win', () => {
  for (const site of [madrid, delhi]) {
    const matches = matchRenders(eventsOf(site));
    assert.ok(matches.some(({ render, win }) => utcHour(render.timestamp) !== utcHour(win.timestamp)));
    assert.ok(matches.some(({ render, win }) => localDate(render.timestamp, site.timeZone) !== localDate(win.timestamp, site.timeZone)));
  }
});

test('a render matches by adId or by auction, bidder and ad unit, up to 60 seconds', () => {
  const win = { eventType: 'bidWon', timestamp: 0, auctionId: 'a', bidder: 'b', adUnitCode: 'u', adId: 'x' };
  const render = (extra) => ({ ...win, eventType: 'renderAd', ...extra });
  const count = (extra) => matchRenders([win, render(extra)]).length;
  assert.equal(count({ timestamp: 60000 }), 1);
  assert.equal(count({ timestamp: 60000, adId: undefined }), 1);
  assert.equal(count({ timestamp: 60001 }), 0);
  assert.equal(count({ timestamp: 1, adId: undefined, bidder: 'other' }), 0);
});

test('global rows equal a direct count of the events', () => {
  const events = eventsOf(madrid);
  const count = (type, filter = () => true) => events.filter((e) => e.eventType === type && filter(e)).length;
  for (const prefix of ['H#', 'D#']) {
    const rows = rowsOf(aggregate(madrid, events), 'global', prefix);
    assert.equal(sum(rows, 'auctions'), count('auctionInit'));
    assert.equal(sum(rows, 'requests'), count('bidRequested'));
    assert.equal(sum(rows, 'requests'), ['responses', 'nobids', 'timeouts', 'errors'].reduce((n, c) => n + sum(rows, c), 0));
    assert.equal(sum(rows, 'revenue'), events.filter((e) => e.eventType === 'bidWon').reduce((n, e) => n + toCents(e.cpm), 0));
    assert.equal(sum(rows, 'renders'), count('renderAd', (e) => e.bidder));
    assert.equal(sum(rows, 'renderedWins'), matchRenders(events).length);
    assert.ok(sum(rows, 'renderedWins') < sum(rows, 'renders') && sum(rows, 'renderedRevenue') < sum(rows, 'revenue'));
    const responses = events.filter((e) => e.eventType === 'bidResponse');
    assert.equal(sum(rows, 'cpmSum'), responses.reduce((n, e) => n + toCents(e.cpm), 0));
    assert.equal(sum(rows, 'responseTimeSum'), responses.reduce((n, e) => n + e.timeToRespond, 0)); // none above the cap here
    assert.equal(sum(rows, 'viewables'), count('bidViewable'));
    assert.equal(sum(rows, 'samplingRateCount'), events.length);
    assert.equal(sum(rows, 'samplingRateSum'), events.length * 10000); // sampling rate 1
  }
});

test('each dimension stores exactly the counters of B1.4', () => {
  // Written out by hand on purpose: taking the list from the code would test nothing.
  const bids = ['responses', 'cpmSum', 'responseTimeSum', 'wins', 'revenue'];
  const bidder = ['requests', 'nobids', 'timeouts', 'errors', ...bids, 'renders', 'renderedWins', 'renderedRevenue', 'viewables'];
  const expected = {
    global: ['auctions', ...bidder, 'samplingRateSum', 'samplingRateCount'],
    adunit: ['auctions', ...bidder], domain: ['auctions', ...bidder],
    bidder, bidderGeo: bidder, bidderAdUnit: bidder, bidderDevice: bidder,
    size: [...bids, 'renders', 'renderedWins', 'renderedRevenue'],
    mediaType: [...bids, 'renderedWins', 'renderedRevenue'],
  };
  const renders = ['renders', 'renderedWins', 'renderedRevenue', 'viewables'];
  for (const site of [madrid, newYork]) {
    const rows = aggregate(site, eventsOf(site));
    for (const [dimension, counters] of Object.entries(expected)) {
      const tracked = counters.filter((c) => site === madrid || !renders.includes(c)).sort();
      for (const row of rowsOf(rows, dimension, '')) assert.deepEqual(Object.keys(row.counters).sort(), tracked, dimension);
    }
  }
});

test('one response adds at most 3,000 ms', () => {
  const slow = { eventType: 'bidResponse', timestamp: start, auctionId: 'a', bidder: 'b', adUnitCode: 'u', domain: madrid.domain, cpm: 1, timeToRespond: 5000 };
  assert.equal(rowsOf(aggregate(madrid, [slow]), 'global', 'H#')[0].counters.responseTimeSum, 3000);
});

test('every dimension adds up to the global row, for the counters it stores', () => {
  for (const site of sites) {
    const rows = aggregate(site, eventsOf(site));
    for (const prefix of ['H#', 'D#']) {
      const global = rowsOf(rows, 'global', prefix);
      for (const dimension of ['bidder', 'adunit', 'size', 'domain', 'mediaType', 'bidderGeo', 'bidderAdUnit', 'bidderDevice']) {
        const own = rowsOf(rows, dimension, prefix);
        assert.ok(own.length > 0);
        for (const counter of Object.keys(own[0].counters)) assert.equal(sum(own, counter), sum(global, counter), `${dimension} ${counter}`);
      }
    }
  }
});

test('bidderCpm buckets = responses = responses of the bidderAdUnit row', () => {
  for (const site of sites) {
    const rows = aggregate(site, eventsOf(site));
    const byKey = new Map(rows.map((r) => [r.pk + r.sk, r]));
    const cpmRows = [...rowsOf(rows, 'bidderCpm', 'H#'), ...rowsOf(rows, 'bidderCpm', 'D#')];
    assert.ok(cpmRows.length > 0);
    for (const row of cpmRows) {
      assert.equal(bucketsOf(row).reduce((n, [, v]) => n + v, 0), row.counters.responses);
      assert.equal(byKey.get(row.pk.replace('#bidderCpm#', '#bidderAdUnit#') + row.sk).counters.responses, row.counters.responses);
    }
  }
});

test('at +05:30 one hourly row is split between two daily rows', () => {
  const event = (iso) => ({ eventType: 'bidRequested', timestamp: Date.parse(iso), bidder: 'b', adUnitCode: 'u', domain: delhi.domain });
  const rows = aggregate(delhi, [event('2026-01-30T18:15:00Z'), event('2026-01-30T18:45:00Z')]);
  assert.deepEqual(rowsOf(rows, 'global', 'H#').map((r) => [r.sk, r.counters.requests]), [['H#2026-01-30T18#all', 2]]);
  assert.deepEqual(rowsOf(rows, 'global', 'D#').map((r) => [r.sk, r.counters.requests]), [['D#2026-01-30#all', 1], ['D#2026-01-31#all', 1]]);
});

test('hourly rows expire 7 days after their hour, daily rows never', () => {
  for (const row of aggregate(madrid, eventsOf(madrid))) {
    if (row.sk.startsWith('D#')) assert.equal(row.expiresAt, undefined);
    else assert.equal(row.expiresAt, Date.parse(`${row.sk.slice(2, 15)}:00:00Z`) / 1000 + 7 * 86400);
  }
});

test('switches off: the counter is absent, not 0', () => {
  for (const row of aggregate(newYork, eventsOf(newYork))) {
    for (const c of ['renders', 'renderedWins', 'renderedRevenue', 'viewables']) assert.ok(!(c in row.counters));
  }
  const noAdUnits = { ...madrid, settings: { ...madrid.settings, trackAdUnits: false, trackGeo: false } };
  const rows = aggregate(noAdUnits, eventsOf(madrid));
  for (const d of ['adunit', 'bidderAdUnit', 'bidderGeo']) assert.equal(rowsOf(rows, d, '').length, 0);
  const cpmRows = rowsOf(rows, 'bidderCpm', '');
  assert.ok(cpmRows.length > 0 && cpmRows.every((r) => r.sk.endsWith('#all')));
  // With no bidderAdUnit row to compare with, the bidder row of the same period must agree.
  for (const row of cpmRows) {
    const [, siteId, , bidder] = row.pk.split('#');
    const bidderRow = rows.find((r) => r.pk === `SITE#${siteId}#bidder` && r.sk === row.sk.replace(/all$/, bidder));
    assert.equal(bidderRow.counters.responses, row.counters.responses);
  }
});
