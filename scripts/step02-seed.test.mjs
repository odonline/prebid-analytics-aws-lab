// Step 2 (B3): checks of the seed functions. Run: node --test scripts/step02-seed.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  LIMIT_CPMS, aggregate, cpmBucket, dimensionValues, firstUtcHour, isAccepted, localDate, localMidnights, makeBatches, makeSites, matchRenders,
  hourProfile, localHour, normalizeEvent, rawObjects, toCents, utcHour,
} from './step02-seed-lib.mjs';

const DAY = 86400000;
const end = Date.parse('2026-01-31T00:00:00Z'), start = end - 3 * DAY;
const sites = makeSites({ seed: 'test', sites: 3 });
const batchesOf = (site) => makeBatches({ seed: 'test', site, start, end, bidders: 3, auctions: 10 });
const eventsOf = (site) => batchesOf(site).flatMap((b) => b.events);
const matchesOf = (events) => matchRenders(events.map(normalizeEvent));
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
    assert.ok(events.some((e) => e.geo === 'rm') && events.some((e) => e.deviceType === undefined));
    assert.ok(events.every((e) => e.geo)); // this fake SDK always sends one
    assert.ok(events.every((e) => e.eventType !== 'bidResponse' || !('adId' in e)));
    const renders = events.filter((e) => e.eventType === 'renderAd');
    assert.equal(renders.length > 0, site.settings.trackRenders);
    for (const e of renders) {
      assert.equal(e.winner, ['google', 'none'].includes(e.bidder) ? e.bidder : 'prebid');
      assert.ok(e.bidder === 'none' ? e.size === null : e.size.length === 2);
    }
    if (site.settings.trackRenders) {
      for (const winner of ['prebid', 'google', 'none']) assert.ok(renders.some((e) => e.winner === winner), winner);
      const wins = events.filter((e) => e.eventType === 'bidWon');
      const wonIds = new Set(wins.map((e) => e.adId).filter((adId) => adId !== 'unknown'));
      assert.ok(renders.some((e) => e.winner === 'google' && wonIds.has(e.adId))); // a win the ad server did not show
      // A win and its Prebid render carry the same adId, and some pairs carry 'unknown'.
      const pairs = renders.filter((e) => e.winner === 'prebid').flatMap((render) => wins
        .filter((w) => w.auctionId === render.auctionId && w.bidder === render.bidder && w.adUnitCode === render.adUnitCode)
        .map((win) => [win.adId, render.adId]));
      assert.ok(pairs.every(([win, render]) => win === render) && pairs.some(([win]) => win === 'unknown'));
      assert.equal(matchesOf(events).length, pairs.length);
    }
  }
  assert.ok(isAccepted({ domain: 'www.madrid-news.example' }, madrid));
  assert.ok(!isAccepted({ domain: 'copycat.example' }, madrid));
});

test('some renders fall in the hour and in the local day after their win', () => {
  for (const site of [madrid, delhi]) {
    const matches = matchesOf(eventsOf(site));
    assert.ok(matches.some(({ render, win }) => utcHour(render.timestamp) !== utcHour(win.timestamp)));
    assert.ok(matches.some(({ render, win }) => localDate(render.timestamp, site.timeZone) !== localDate(win.timestamp, site.timeZone)));
  }
});

test('a render matches by adId, or by auction, bidder and ad unit if neither event has one, up to 60 seconds', () => {
  const win = { eventType: 'bidWon', timestamp: 0, auctionId: 'a', bidder: 'b', adUnitCode: 'u', adId: 'x' };
  const render = (extra) => ({ ...win, eventType: 'renderAd', ...extra });
  const count = (extra, winExtra) => matchesOf([{ ...win, ...winExtra }, render(extra)]).length;
  assert.equal(count({ timestamp: 60000 }), 1);
  assert.equal(count({ timestamp: 60001 }), 0);
  for (const adId of [undefined, 'unknown']) {
    assert.equal(count({ timestamp: 60000, adId }, { adId }), 1);
    assert.equal(count({ timestamp: 60001, adId }, { adId }), 0);
    assert.equal(count({ timestamp: 1, adId, bidder: 'other' }, { adId }), 0);
    assert.equal(count({ timestamp: 1, adId }), 0); // only the win has an adId
    assert.equal(count({ timestamp: 1 }, { adId }), 0); // only the render has one
  }
  assert.equal(count({ timestamp: 1, bidder: 'google' }), 0); // same adId, but the ad server showed its own ad
  assert.equal(count({ timestamp: 1, bidder: 'none' }), 0);
});

test('adId "unknown" is not an id: a render never matches the win of another auction', () => {
  const event = (eventType, timestamp, auctionId, cpm) => ({ eventType, timestamp, auctionId, bidder: 'b', adUnitCode: 'u', adId: 'unknown', cpm });
  const events = [event('bidWon', 0, 'a1', 1), event('bidWon', 10, 'a2', 2), event('renderAd', 20, 'a1'), event('renderAd', 30, 'a2'), event('renderAd', 40, 'a3')];
  assert.deepEqual(matchesOf(events).map(({ render, win }) => [render.auctionId, win.auctionId, win.cpm]), [['a1', 'a1', 1], ['a2', 'a2', 2]]);
});

test('clean values: placeholders, sizes, and a second pass changes nothing', () => {
  const clean = (extra) => normalizeEvent({ eventType: 'renderAd', bidder: 'b', ...extra });
  assert.deepEqual(['rm', undefined, '', 'ES'].map((geo) => clean({ geo }).geo), ['unknown', 'unknown', 'unknown', 'ES']);
  assert.deepEqual(['unknown', undefined, 'x'].map((adId) => clean({ adId }).adId), [undefined, undefined, 'x']);
  assert.deepEqual([[300, 250], '300x250', null].map((size) => clean({ size }).size), ['300x250', '300x250', undefined]);
  assert.deepEqual(['google', 'none', 'b', undefined].map((bidder) => clean({ bidder }).filledByPrebid), [false, false, true, true]);
  assert.equal(clean({ bidder: undefined }).bidder, 'unknown');
  assert.equal(normalizeEvent({ eventType: 'auctionInit' }).bidder, undefined);
  for (const e of eventsOf(madrid)) assert.deepEqual(normalizeEvent(normalizeEvent(e)), normalizeEvent(e));
});

test('google and none add to no render counter and create no bidder or size', () => {
  const event = (eventType, bidder) => ({ eventType, timestamp: start, auctionId: 'a', bidder, adUnitCode: 'u', domain: madrid.domain, size: [970, 250] });
  const events = ['google', 'none'].flatMap((b) => [event('renderAd', b), event('bidViewable', b)]);
  const rows = aggregate(madrid, events);
  assert.ok(rows.length > 0 && rows.every((r) => r.pk.endsWith('#global'))); // only the sampling counters
  assert.equal(sum(rows, 'renders') + sum(rows, 'viewables'), 0);
  assert.equal(sum(rows, 'samplingRateCount'), 8); // 4 events, hourly and daily
  assert.ok(dimensionValues(events, madrid.settings).every(({ key }) => !/^(bidder|size|renderSize)#/.test(key)));
});

test('size is the size of the bid, renderSize the one the ad server reports, and a difference is counted', () => {
  const base = { auctionId: 'a', bidder: 'b', adUnitCode: 'u', domain: madrid.domain };
  const win = { ...base, eventType: 'bidWon', timestamp: start, cpm: 2, size: '728x90', mediaType: 'banner', adId: 'x' };
  const render = { ...base, eventType: 'renderAd', timestamp: start + 1000, size: [970, 250], adId: 'x' };
  const lost = { ...render, auctionId: 'other', adId: 'y', size: [300, 250] };
  const read = (events, dimension) => rowsOf(aggregate(madrid, events), dimension, 'H#').map(({ sk, counters: c }) =>
    [sk.split('#')[2], c.wins, c.renders, c.renderedWins, c.renderedRevenue, c.sizeMismatches, c.sizeMismatchRevenue]);
  assert.deepEqual(read([win, render, lost], 'size'), [['728x90', 1, undefined, 1, 200, 1, 200]]);
  assert.deepEqual(read([win, render, lost], 'renderSize'), [['300x250', undefined, 1, 0, 0, 0, 0], ['970x250', undefined, 1, 1, 200, 1, 200]]);
  assert.deepEqual(read([win, render, lost], 'global'), [['all', 1, 2, 1, 200, 1, 200]]);
  assert.deepEqual(read([win, { ...render, size: [728, 90] }], 'renderSize'), [['728x90', undefined, 1, 1, 200, 0, 0]]);
  // A render with no size counts as 'unknown', and a missing size is not a difference.
  assert.deepEqual(read([win, { ...render, size: null }], 'renderSize'), [['unknown', undefined, 1, 1, 200, 0, 0]]);
  const known = dimensionValues([win, render, lost], madrid.settings).map(({ key }) => key).filter((k) => /size/i.test(k));
  assert.deepEqual(known, ['renderSize#300x250', 'renderSize#970x250', 'size#728x90']);
  assert.ok(dimensionValues([win, render], newYork.settings).every(({ key }) => !key.startsWith('renderSize#'))); // renders switched off
});

test('only sizes of {width}x{height} above 0 can be a mismatch; rows keep the value they got', () => {
  const base = { auctionId: 'a', bidder: 'b', adUnitCode: 'u', domain: madrid.domain, adId: 'x' };
  const read = (bidSize, renderSize) => {
    const rows = aggregate(madrid, [
      { ...base, eventType: 'bidWon', timestamp: start, cpm: 2, size: bidSize }, { ...base, eventType: 'renderAd', timestamp: start + 1000, size: renderSize },
    ]);
    const [{ counters }] = rowsOf(rows, 'global', 'H#');
    const values = ['size', 'renderSize'].map((d) => rowsOf(rows, d, 'H#')[0]?.sk.split('#')[2]);
    return [counters.renderedWins, counters.sizeMismatches, counters.sizeMismatchRevenue, ...values];
  };
  assert.deepEqual(read('728x90', [970, 250]), [1, 1, 200, '728x90', '970x250']); // a real one still counts
  assert.deepEqual(read('728x90', 'fluid'), [1, 0, 0, '728x90', 'fluid']);
  assert.deepEqual(read('728x90', [0, 0]), [1, 0, 0, '728x90', '0x0']);
  assert.deepEqual(read('728x90', '0x90'), [1, 0, 0, '728x90', '0x90']); // both numbers must be above 0
  assert.deepEqual(read('undefinedxundefined', [300, 250]), [1, 0, 0, 'undefinedxundefined', '300x250']);
  assert.deepEqual(read(undefined, [300, 250]), [1, 0, 0, undefined, '300x250']);
});

test('raw files keep the event as it came', () => {
  const lines = [...rawObjects(madrid, batchesOf(madrid)).values()].join('').trim().split('\n').map(JSON.parse);
  assert.equal(lines.length, eventsOf(madrid).length);
  assert.ok(lines.some((e) => e.geo === 'rm') && lines.some((e) => e.bidder === 'google') && lines.some((e) => e.adId === 'unknown'));
  assert.ok(lines.every((e) => !('filledByPrebid' in e)));
  assert.deepEqual(aggregate(madrid, lines), aggregate(madrid, eventsOf(madrid))); // the rows can be rebuilt from S3
});

test('every bidder, size, render size and media type listed for a site has rows, and the other way round', () => {
  for (const site of sites) {
    const events = eventsOf(site), rows = aggregate(site, events);
    for (const type of ['bidder', 'size', 'renderSize', 'mediaType', 'adunit', 'domain']) {
      const listed = dimensionValues(events, site.settings).map(({ key }) => key).filter((k) => k.startsWith(`${type}#`));
      const inRows = new Set(rowsOf(rows, type, 'D#').map((r) => `${type}#${r.sk.split('#').slice(2).join('#')}`));
      assert.deepEqual(listed, [...inRows].sort(), type);
    }
  }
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
    assert.equal(sum(rows, 'renders'), count('renderAd', (e) => e.winner === 'prebid'));
    assert.equal(sum(rows, 'renderedWins'), matchesOf(events).length);
    assert.ok(sum(rows, 'renderedWins') < sum(rows, 'renders') && sum(rows, 'renderedRevenue') < sum(rows, 'revenue'));
    const responses = events.filter((e) => e.eventType === 'bidResponse');
    assert.equal(sum(rows, 'cpmSum'), responses.reduce((n, e) => n + toCents(e.cpm), 0));
    assert.equal(sum(rows, 'responseTimeSum'), responses.reduce((n, e) => n + e.timeToRespond, 0)); // none above the cap here
    assert.equal(sum(rows, 'viewables'), count('bidViewable'));
    const different = matchesOf(events).filter(({ render, win }) => render.size !== win.size);
    assert.ok(different.length > 0);
    assert.equal(sum(rows, 'sizeMismatches'), different.length);
    assert.equal(sum(rows, 'sizeMismatchRevenue'), different.reduce((n, { win }) => n + toCents(win.cpm), 0));
    assert.equal(sum(rows, 'samplingRateCount'), events.length);
    assert.equal(sum(rows, 'samplingRateSum'), events.length * 10000); // sampling rate 1
  }
});

test('each dimension stores exactly the counters of B1.4', () => {
  // Written out by hand on purpose: taking the list from the code would test nothing.
  const bids = ['responses', 'cpmSum', 'responseTimeSum', 'wins', 'revenue'];
  const bidder = ['requests', 'nobids', 'timeouts', 'errors', ...bids, 'renders', 'renderedWins', 'renderedRevenue', 'viewables'];
  const mismatch = ['sizeMismatches', 'sizeMismatchRevenue'];
  const expected = {
    global: ['auctions', ...bidder, ...mismatch, 'samplingRateSum', 'samplingRateCount'],
    adunit: ['auctions', ...bidder], domain: ['auctions', ...bidder],
    bidder, bidderGeo: bidder, bidderAdUnit: bidder, bidderDevice: bidder,
    size: [...bids, 'renderedWins', 'renderedRevenue', ...mismatch],
    renderSize: ['renders', 'renderedWins', 'renderedRevenue', ...mismatch],
    mediaType: [...bids, 'renderedWins', 'renderedRevenue'],
  };
  const renders = ['renders', 'renderedWins', 'renderedRevenue', 'viewables', ...mismatch];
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
      for (const dimension of ['bidder', 'adunit', 'size', ...(site.settings.trackRenders ? ['renderSize'] : []), 'domain', 'mediaType', 'bidderGeo', 'bidderAdUnit', 'bidderDevice']) {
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

test('hourly rows expire 9 days after their hour, those of the site total 92, daily rows never', () => {
  const daysOf = (row) => (row.expiresAt - Date.parse(`${row.sk.slice(2, 15)}:00:00Z`) / 1000) / 86400;
  for (const row of aggregate(madrid, eventsOf(madrid))) {
    if (row.sk.startsWith('D#')) assert.equal(row.expiresAt, undefined);
    else assert.equal(daysOf(row), row.pk.endsWith('#global') ? 92 : 9);
  }
  const longWindow = { ...madrid, settings: { ...madrid.settings, liveWindowDays: 100 } };
  for (const row of aggregate(longWindow, eventsOf(madrid)).filter((r) => r.sk.startsWith('H#'))) assert.equal(daysOf(row), 100);
});

test('the retention covers 90 full days of the site total and 7 of the others, plus the current day', () => {
  const { hourlyRetentionDays, globalHourlyRetentionDays } = madrid.settings;
  for (const { timeZone } of sites) {
    const midnights = localMidnights(Date.parse('2026-01-01T00:00:00Z'), Date.parse('2027-02-01T00:00:00Z'), timeZone);
    for (const [fullDays, retention] of [[90, globalHourlyRetentionDays], [7, hourlyRetentionDays]]) {
      for (let i = 0; i + fullDays + 1 < midnights.length; i++) {
        const oldestRow = Date.parse(`${utcHour(midnights[i])}:00:00Z`);
        assert.ok(oldestRow + retention * DAY > midnights[i + fullDays + 1]);   // alive until the current day ends
      }
    }
  }
});

test('hour of the day of the site, also when the clock changes', () => {
  const madridHour = (iso) => localHour(Date.parse(iso), 'Europe/Madrid');
  assert.deepEqual(['2026-10-24T23:00:00Z', '2026-10-25T00:00:00Z', '2026-10-25T01:00:00Z', '2026-10-25T02:00:00Z'].map(madridHour), ['01', '02', '02', '03']);
  assert.deepEqual(['2026-03-29T00:00:00Z', '2026-03-29T01:00:00Z'].map(madridHour), ['01', '03']); // 02 does not exist
  assert.equal(madridHour('2026-01-30T23:00:00Z'), '00'); // not 24
});

test('the hour profile adds the days up, and an hour that happens twice too', () => {
  const row = (sk, requests) => ({ sk, counters: { requests } });
  const profile = hourProfile([
    row('H#2026-10-24T00#a#1', 1), row('H#2026-10-25T00#a#1', 10), row('H#2026-10-25T01#a#1', 100), row('H#2026-10-25T01#b', 5),
  ], 'Europe/Madrid');
  assert.deepEqual(Object.fromEntries(profile), { 'a#1 02': { requests: 111 }, 'b 02': { requests: 5 } });
});

test('at +05:30 the hour profile is half an hour off', () => {
  const event = (iso) => ({ eventType: 'bidRequested', timestamp: Date.parse(iso), bidder: 'b', adUnitCode: 'u', domain: delhi.domain });
  const events = [event('2026-01-30T18:15:00Z'), event('2026-01-30T18:45:00Z')];
  assert.deepEqual(events.map((e) => localHour(e.timestamp, delhi.timeZone)), ['23', '00']);
  const profile = hourProfile(rowsOf(aggregate(delhi, events), 'global', 'H#'), delhi.timeZone);
  assert.deepEqual([...profile].map(([k, c]) => [k, c.requests]), [['all 23', 2]]);
});

test('at +05:30 a range of local days starts and ends half an hour late', () => {
  const [from, to] = localMidnights(Date.parse('2026-01-30T00:00:00Z'), Date.parse('2026-02-01T00:00:00Z'), delhi.timeZone).map(firstUtcHour);
  assert.deepEqual([from, to], ['2026-01-30T19', '2026-01-31T19']);   // local midnight is 18:30 UTC
  assert.equal(firstUtcHour(Date.parse('2026-01-30T23:00:00Z')), '2026-01-30T23');   // a whole-hour offset does not move
  // Local times: 23:45 the day before, 00:15 and 00:45 of the day, 00:15 and 00:45 the day after.
  const times = ['2026-01-30T18:15:00Z', '2026-01-30T18:45:00Z', '2026-01-30T19:15:00Z', '2026-01-31T18:45:00Z', '2026-01-31T19:15:00Z'];
  const inRange = times.filter((iso) => iso.slice(0, 13) >= from && iso.slice(0, 13) < to);
  assert.deepEqual(inRange, ['2026-01-30T19:15:00Z', '2026-01-31T18:45:00Z']);
});

test('a batch of ten responses does not fit in one transaction of 100 actions', () => {
  const respond = (i, size) => ({
    eventType: 'bidResponse', timestamp: start, bidder: `b${i}`, adUnitCode: 'u', domain: madrid.domain, geo: 'ES', deviceType: 'mobile',
    cpm: 1, currency: 'USD', size, mediaType: 'banner', timeToRespond: 100,
  });
  const rowsFor = (sizeOf) => aggregate(madrid, Array.from({ length: 10 }, (_, i) => respond(i, sizeOf(i)))).length;
  assert.equal(rowsFor(() => '300x250'), 110);
  assert.equal(rowsFor((i) => `${300 + i}x250`), 128);
});

test('switches off: the counter is absent, not 0', () => {
  for (const row of aggregate(newYork, eventsOf(newYork))) {
    assert.ok(!row.pk.includes('#renderSize'));
    for (const c of ['renders', 'renderedWins', 'renderedRevenue', 'viewables', 'sizeMismatches', 'sizeMismatchRevenue']) assert.ok(!(c in row.counters));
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
