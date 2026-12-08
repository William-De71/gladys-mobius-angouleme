import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  directionTerms,
  serviceStart,
  indexTripUpdates,
  applyRealtime,
  buildPassages,
  minutesLeft,
  upcomingPassages,
  cancelledPassages,
  routeOf,
  EARLY_LIMIT_S,
} from '../src/departures.js';
import { decodeFeed } from '../src/gtfs-rt.js';
import {
  NOW,
  TRIP_UPDATES,
  encodeFeed,
  paris,
  passage,
  fixturePassages,
  GTFS_ZIP,
} from './helpers/fixtures.js';
import { readGtfs } from '../src/gtfs.js';
import { groupStops } from '../src/network.js';

const MINUTE = 60 * 1000;
const index = (tripUpdates) => indexTripUpdates(decodeFeed(encodeFeed({ tripUpdates })));

test('GTFS times count from noon minus 12 hours, even when the clocks change', () => {
  assert.equal(serviceStart('20261208'), Date.parse('2026-12-07T23:00:00Z'));
  // 25 October 2026: back to winter time at 03:00. Noon minus 12 hours is
  // 01:00 summer time, not midnight.
  assert.equal(serviceStart('20261025'), Date.parse('2026-10-24T23:00:00Z'));
  // The time of the fixture is 16:14:55 of the service day of the 8th.
  assert.equal(paris('16:14:55'), NOW);
  assert.deepEqual(directionTerms('Ruelle | La Couronne'), ['ruelle', 'la couronne']);
  assert.deepEqual(directionTerms(''), []);
});

test('real time: the estimate of the platform closest to the timetable', () => {
  const scheduled = paris('16:19');
  const at = (minutes) => (scheduled + minutes * MINUTE) / 1000;
  const HOTEL_DE_VILLE = '20110';
  const LES_HALLES = '20112';
  const FRANQUIN = '21339';
  const updates = index([
    {
      // A loop calls twice at one platform.
      tripId: '1',
      startDate: '20261208',
      stops: [
        { stopId: HOTEL_DE_VILLE, time: at(-40), delay: 0 },
        { stopId: LES_HALLES, time: at(-5), delay: 0 },
        { stopId: HOTEL_DE_VILLE, time: at(3), delay: 180 },
        { stopId: HOTEL_DE_VILLE, time: at(2), delay: 120 },
      ],
    },
    { tripId: '2', startDate: '20261208', cancelled: true },
    // A skipped platform (no time: a diversion).
    { tripId: '3', startDate: '20261208', stops: [{ stopId: HOTEL_DE_VILLE, skipped: true }] },
    // A platform left out in the middle of a run: the platform before gives
    // its delay.
    {
      tripId: '4',
      startDate: '20261208',
      stops: [{ stopId: LES_HALLES, time: at(-5) + 30, delay: 30 }],
    },
  ]);
  assert.equal(updates.get('1').startDate, '20261208');
  assert.deepEqual(applyRealtime(updates.get('1'), HOTEL_DE_VILLE, scheduled, NOW), {
    at: scheduled + 2 * MINUTE,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  assert.equal(applyRealtime(updates.get('2'), HOTEL_DE_VILLE, scheduled, NOW).cancelled, true);
  // A cancelled trip of today says nothing of tomorrow.
  assert.equal(
    applyRealtime(updates.get('2'), HOTEL_DE_VILLE, scheduled + 24 * 60 * MINUTE, NOW).cancelled,
    false,
  );
  assert.equal(
    applyRealtime(updates.get('3'), HOTEL_DE_VILLE, scheduled + MINUTE, NOW).cancelled,
    true,
  );
  // No update, or one of another day: the timetable only.
  assert.deepEqual(applyRealtime(undefined, HOTEL_DE_VILLE, scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  assert.equal(
    applyRealtime(updates.get('1'), HOTEL_DE_VILLE, scheduled + 24 * 60 * MINUTE, NOW).realtime,
    false,
  );
  assert.deepEqual(applyRealtime(updates.get('4'), FRANQUIN, scheduled, NOW), {
    at: scheduled + 30000,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  // A platform missing from the update of a run under way with no delay
  // before it, due within half an hour, is passed (Möbius sends the platforms
  // already left as NO_DATA: they are left out too).
  const missing = index([{ tripId: '5', stops: [{ stopId: LES_HALLES, time: at(-5) }] }]);
  assert.deepEqual(applyRealtime(missing.get('5'), FRANQUIN, scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: true,
  });
  // Due later, it keeps its timetable.
  assert.deepEqual(applyRealtime(missing.get('5'), FRANQUIN, scheduled + 35 * MINUTE, NOW), {
    at: scheduled + 35 * MINUTE,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  // The run of another day (21 hours later) says nothing of it.
  assert.equal(
    applyRealtime(missing.get('5'), FRANQUIN, scheduled + 21 * 60 * MINUTE, NOW).passed,
    false,
  );
  // A time without a delay (Möbius always sends both): the time is the
  // estimate, the delay is the estimate minus the timetable.
  const timeOnly = index([{ tripId: '7', stops: [{ stopId: LES_HALLES, time: at(2) }] }]);
  assert.deepEqual(timeOnly.get('7').stops, [
    { stopId: LES_HALLES, at: scheduled + 2 * MINUTE, delay: null, skipped: false },
  ]);
  assert.deepEqual(applyRealtime(timeOnly.get('7'), LES_HALLES, scheduled, NOW), {
    at: scheduled + 2 * MINUTE,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  // A start_date that is no date is ignored.
  assert.equal(index([{ tripId: '6', startDate: 'soon' }]).get('6').startDate, '');
  // A platform sent as NO_DATA (already left) carries nothing: left out.
  const noData = indexTripUpdates({
    tripUpdates: [
      {
        tripId: '8',
        startDate: '20261208',
        cancelled: false,
        delay: null,
        stops: [
          { stopId: LES_HALLES, arrival: null, departure: null, skipped: false, noData: true },
          {
            stopId: HOTEL_DE_VILLE,
            arrival: null,
            departure: { time: at(1), delay: 60 },
            skipped: false,
            noData: false,
          },
        ],
      },
    ],
  });
  assert.deepEqual(noData.get('8').stops, [
    { stopId: HOTEL_DE_VILLE, at: scheduled + MINUTE, delay: 60, skipped: false },
  ]);
});

test('a frozen forecast and a far too early estimate are no estimates', () => {
  const scheduled = paris('16:34');
  const at = (minutes) => (scheduled + minutes * MINUTE) / 1000;
  const updates = index([
    {
      // From one platform on, every platform at the instant of the one
      // before (the run 523264 of the B, 15 platforms at 16:14:55): the
      // estimates stop at the first repeated instant, the last real delay
      // (-5 s) carries on.
      tripId: 'frozen',
      startDate: '20261208',
      stops: [
        { stopId: 'P1', time: NOW / 1000, delay: -5 },
        { stopId: 'P2', time: NOW / 1000, delay: -65 },
        { stopId: 'P3', time: NOW / 1000, delay: -1205 },
      ],
    },
    {
      // More than EARLY_LIMIT_S ahead of the timetable.
      tripId: 'early',
      startDate: '20261208',
      stops: [{ stopId: 'P4', time: at(-11), delay: -EARLY_LIMIT_S - 60 }],
    },
    {
      // A few minutes early: a reading.
      tripId: 'ahead',
      startDate: '20261208',
      stops: [{ stopId: 'P4', time: at(-4), delay: -240 }],
    },
  ]);
  assert.deepEqual(updates.get('frozen').stops, [
    { stopId: 'P1', at: NOW, delay: -5, skipped: false },
    { stopId: 'P2', at: null, delay: null, skipped: false },
    { stopId: 'P3', at: null, delay: null, skipped: false },
  ]);
  // P3 due at 16:34: the delay of P1, not gone at 16:14:55.
  assert.deepEqual(applyRealtime(updates.get('frozen'), 'P3', scheduled, NOW), {
    at: scheduled - 5000,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  assert.deepEqual(updates.get('early').stops, [
    { stopId: 'P4', at: null, delay: null, skipped: false },
  ]);
  assert.equal(applyRealtime(updates.get('early'), 'P4', scheduled, NOW).at, scheduled);
  assert.equal(
    applyRealtime(updates.get('ahead'), 'P4', scheduled, NOW).at,
    scheduled - 4 * MINUTE,
  );
  assert.equal(EARLY_LIMIT_S, 600);
});

test('the start_date of an update: another service day is not corrected', () => {
  const HOTEL_DE_VILLE = '20110';
  const timetable = {
    services: { W: ['20261208'] },
    trips: { t1: ['174', 'W', 'La Couronne Gallands', 0] },
    rows: [['t1', HOTEL_DE_VILLE, (16 * 60 + 19) * 60]],
  };
  const update = (startDate) =>
    index([
      {
        tripId: 't1',
        startDate,
        stops: [{ stopId: HOTEL_DE_VILLE, time: (paris('16:19') + 3 * MINUTE) / 1000, delay: 180 }],
      },
    ]);
  const today = buildPassages({
    timetable,
    stop: { ids: [HOTEL_DE_VILLE] },
    realtime: update('20261208'),
    now: NOW,
  });
  assert.deepEqual(
    today.map((p) => [p.trip, p.realtime, p.delay]),
    [['t1@20261208', true, 3]],
  );
  // The update of the run of the 7th: today keeps its timetable.
  const other = buildPassages({
    timetable,
    stop: { ids: [HOTEL_DE_VILLE] },
    realtime: update('20261207'),
    now: NOW,
  });
  assert.deepEqual(
    other.map((p) => [p.trip, p.realtime]),
    [['t1@20261208', false]],
  );
});

test('the real feed: a time and a delay per platform, the frozen run cut', async () => {
  const updates = indexTripUpdates(decodeFeed(TRIP_UPDATES));
  assert.equal(updates.size, 50);
  // The A towards La Couronne Gallands due at 16:36 at Angoulême Hôtel de
  // Ville (20110): 28 s late; it skips Franquin (21340, the works).
  const bus = updates.get('522898');
  assert.equal(bus.startDate, '20261208');
  assert.deepEqual(
    bus.stops.find((stop) => stop.stopId === '20110'),
    { stopId: '20110', at: 1796744188000, delay: 28, skipped: false },
  );
  assert.deepEqual(
    bus.stops.filter((stop) => stop.skipped),
    [{ stopId: '21340', at: null, delay: null, skipped: true }],
  );
  // From the platform the vehicle stands at.
  assert.equal(bus.stops.length, 36);
  assert.deepEqual(bus.stops[0], {
    stopId: '20149',
    at: 1796742926000,
    delay: 146,
    skipped: false,
  });
  // The platforms already left (NO_DATA) are left out: 34 of the 49 of the
  // run 521663 of the 7.
  assert.equal(updates.get('521663').stops.length, 34);
  // The frozen run of the B (523264): one estimate, at its first platform.
  const frozen = updates.get('523264').stops;
  assert.equal(frozen.filter((stop) => stop.at !== null).length, 1);
  assert.deepEqual(frozen[0], { stopId: '20528', at: NOW, delay: -5, skipped: false });
  const hotelDeVille = await fixturePassages('Angoulême Hôtel de Ville');
  const timetable = await fixturePassages('Angoulême Hôtel de Ville', { realtime: false });
  assert.equal(timetable.length, 37);
  assert.ok(timetable.every((p) => !p.realtime && p.delay === 0 && !p.cancelled));
  // Two buses due before now are still to come, late.
  assert.equal(hotelDeVille.length, 39);
  // The B of 16:34 of the frozen run: the delay of its first platform.
  const b = hotelDeVille.find((p) => p.trip === '523264@20261208');
  assert.deepEqual([b.realtime, b.delay, b.at], [true, 0, paris('16:33:55')]);
});

test('the passages of a real stop: timetable, real time, filters', async () => {
  const hotelDeVille = await fixturePassages('Angoulême Hôtel de Ville');
  assert.equal(hotelDeVille.filter((p) => p.realtime).length, 18);
  // The platform 20109 is skipped (the diversion of the works of the
  // Franquin area): 14 cancelled passages.
  assert.equal(hotelDeVille.filter((p) => p.cancelled).length, 14);
  assert.ok(hotelDeVille.filter((p) => p.cancelled).every((p) => p.platform === '20109'));
  assert.ok(hotelDeVille.every((p, i) => i === 0 || hotelDeVille[i - 1].at <= p.at));
  // The delay is the estimate minus the timetable.
  assert.deepEqual(
    hotelDeVille
      .slice(0, 6)
      .map((p) => [p.line, p.destination, p.realtime, p.delay, p.cancelled, minutesLeft(p, NOW)]),
    [
      ['A', 'Ruelle Cité Scolaire', false, 0, true, 0],
      ['3', 'Magnac Mairie', false, 0, true, 1],
      ['B', 'St Michel Voie Ferrée', true, 4, false, 1],
      ['A', 'La Couronne Gallands', true, 3, false, 1],
      ['B', 'Soyaux L.P. Grégoire', false, 0, true, 3],
      // The N1 sends no headsign: the destination is its last stop.
      ['N1', 'Alpha', true, 1, false, 6],
    ],
  );
  assert.deepEqual(
    new Set(hotelDeVille.map((p) => p.line)),
    new Set(['A', 'B', '1', '3', '5', '7', '10', 'N1']),
  );
  assert.ok(hotelDeVille.every((p) => p.at > NOW - 30000 && p.at <= NOW + 24 * 60 * MINUTE));
  const routes = Map.groupBy(hotelDeVille, routeOf);
  assert.ok([...routes.values()].every((list) => list.length <= 8));
  // Filters: the A (route id "174") towards La Couronne; the B both ways.
  const a = await fixturePassages('Angoulême Hôtel de Ville', {
    lineId: '174',
    direction: 'couronne',
  });
  assert.deepEqual(
    a.map((p) => [p.trip, p.realtime, p.delay, minutesLeft(p, NOW)]),
    [
      ['522896@20261208', true, 3, 1],
      ['522897@20261208', true, -4, 7],
      ['522898@20261208', true, 0, 21],
      ['522899@20261208', true, -3, 28],
      ['522900@20261208', true, -4, 40],
    ],
  );
  const b = await fixturePassages('Angoulême Hôtel de Ville', { lineId: '175' });
  assert.deepEqual(
    b.map((p) => [p.destination, p.platform, p.cancelled]),
    [
      ['St Michel Voie Ferrée', '20110', false],
      ['Soyaux L.P. Grégoire', '20109', true],
      ['St Michel Voie Ferrée', '20110', false],
      ['Soyaux L.P. Grégoire', '20109', true],
      ['St Michel Voie Ferrée', '20110', false],
      ['Soyaux L.P. Grégoire', '20109', true],
      ['St Michel Voie Ferrée', '20110', false],
      // Beyond the trip updates (about an hour): the timetable.
      ['Soyaux L.P. Grégoire', '20109', false],
    ],
  );
  // Franquin, closed by the works: 38 of its 46 passages cancelled.
  const franquin = await fixturePassages('Franquin');
  assert.equal(franquin.length, 46);
  assert.equal(cancelledPassages(franquin, NOW).length, 38);
  assert.deepEqual(buildPassages({ timetable: null, stop: { ids: [] }, now: NOW }), []);
});

test('a line silent for three hours: its first departure of the next 24 hours', async () => {
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find(
    (s) => s.name === 'Angoulême Hôtel de Ville',
  );
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261207',
    to: '20261214',
  });
  // Tuesday 22:30 (the fixture holds no later evening): the first buses of
  // Wednesday.
  const list = buildPassages({ timetable, stop, now: paris('22:30') });
  assert.deepEqual(
    list.slice(0, 3).map((p) => [p.lineId, p.destination, p.trip, p.realtime, p.at]),
    [
      ['174', 'Ruelle Cité Scolaire', '522786@20261209', false, paris('29:43')],
      ['174', 'La Couronne Gallands', '522790@20261209', false, paris('29:56')],
      ['181', "Isle d'Esp. Bel Air Z.A.", '521492@20261209', false, paris('30:03')],
    ],
  );
});

test('a cancelled trip or a skipped platform: a cancelled passage', async () => {
  // The B towards Soyaux skips the platform 20109 (the diversion of the
  // works) in the reading of the fixtures; the B of 16:46 towards St Michel
  // turned into a cancelled trip by hand.
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find(
    (s) => s.name === 'Angoulême Hôtel de Ville',
  );
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261207',
    to: '20261214',
  });
  const real = buildPassages({
    timetable,
    stop,
    realtime: indexTripUpdates(decodeFeed(TRIP_UPDATES)),
    now: NOW,
    lineId: '175',
  });
  assert.deepEqual(
    cancelledPassages(real, NOW).map((p) => [p.trip.split('@')[0], p.destination, p.realtime]),
    [
      ['523196', 'Soyaux L.P. Grégoire', false],
      ['523197', 'Soyaux L.P. Grégoire', false],
      ['523198', 'Soyaux L.P. Grégoire', false],
    ],
  );
  assert.equal(upcomingPassages(real, NOW).length, real.length - 3);
  const realtime = index([{ tripId: '523265', startDate: '20261208', cancelled: true }]);
  const passages = buildPassages({ timetable, stop, realtime, now: NOW, lineId: '175' });
  assert.deepEqual(
    cancelledPassages(passages, NOW).map((p) => [p.trip.split('@')[0], p.destination]),
    [['523265', 'St Michel Voie Ferrée']],
  );
});

test('an early vehicle gone from the platform is not announced', () => {
  const HOTEL_DE_VILLE = '20110';
  const timetable = {
    services: { W: ['20261208'] },
    trips: {
      t1: ['174', 'W', 'La Couronne Gallands', 0],
      t2: ['174', 'W', 'La Couronne Gallands', 0],
    },
    rows: [
      ['t1', HOTEL_DE_VILLE, (16 * 60 + 16) * 60],
      ['t2', HOTEL_DE_VILLE, (16 * 60 + 31) * 60],
    ],
  };
  const realtime = index([
    // t1 is ahead of its time: Angoulême Hôtel de Ville is already left (its estimate in the
    // past).
    { tripId: 't1', stops: [{ stopId: HOTEL_DE_VILLE, time: NOW / 1000 - 60, delay: -137 }] },
    {
      tripId: 't2',
      stops: [{ stopId: HOTEL_DE_VILLE, time: (NOW + 15 * MINUTE) / 1000 + 46, delay: 0 }],
    },
  ]);
  const list = buildPassages({ timetable, stop: { ids: [HOTEL_DE_VILLE] }, realtime, now: NOW });
  assert.deepEqual(
    list.map((p) => [p.trip, p.realtime, p.delay]),
    [['t2@20261208', true, 0]],
  );
  // Without real time, the timetable.
  assert.equal(buildPassages({ timetable, stop: { ids: [HOTEL_DE_VILLE] }, now: NOW }).length, 2);
});

test('a trip leaving from two platforms of one stop is listed once', () => {
  const timetable = {
    services: { W: ['20261208'] },
    trips: { t1: ['200', 'W', 'Puymoyen Genainville', 0] },
    rows: [
      ['t1', '23528', (16 * 60 + 30) * 60],
      ['t1', '20120', (16 * 60 + 32) * 60],
    ],
  };
  const list = buildPassages({
    timetable,
    stop: { ids: ['23528', '20120'] },
    now: NOW,
    lineName: (id) => id,
  });
  assert.deepEqual(
    list.map((p) => [p.line, p.platform]),
    [['200', '20120']],
  );
});

test('waits, the passages to come, the cancelled ones', () => {
  const list = [
    passage({ time: '16:14' }),
    passage({ time: '16:24', cancelled: true }),
    passage({ time: '16:26' }),
  ];
  assert.equal(minutesLeft(list[2], NOW), 11);
  assert.equal(minutesLeft(list[0], NOW), 0);
  assert.deepEqual(
    upcomingPassages(list, NOW).map((p) => p.trip),
    ['A-16:26'],
  );
  assert.deepEqual(
    cancelledPassages(list, NOW).map((p) => p.trip),
    ['A-16:24'],
  );
  assert.equal(routeOf(list[0]), '174|la couronne gallands');
  assert.equal(passage({ line: '1' }).lineId, '176');
  assert.equal(passage({ line: 'N1' }).lineId, '231');
});
