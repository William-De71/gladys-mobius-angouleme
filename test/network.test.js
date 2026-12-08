import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  fold,
  slug,
  lineOf,
  byLine,
  groupStops,
  findLine,
  findStop,
  shortId,
  searchStops,
  gtfsDate,
  createNetwork,
  MODES,
} from '../src/network.js';
import { readGtfs } from '../src/gtfs.js';
import { createMobiusClient } from '../src/mobius-api.js';
import { createStore } from '../src/store.js';
import { newDaySince } from '../src/time.js';
import {
  GTFS_ZIP,
  NOW,
  TZ,
  fakeMobius,
  makeZip,
  gtfsFiles,
  GTFS_URL,
  TRIP_UPDATES_URL,
  storePath,
  silent,
  GTFS_LAST_MODIFIED,
} from './helpers/fixtures.js';
import { fingerprint } from '../src/mobius-api.js';

const reference = await readGtfs(GTFS_ZIP);
const lines = reference.routes.map(lineOf).sort(byLine);
const stops = groupStops(reference.stops, reference.linesByStop);

test('names folded for comparisons, slugs for the ids', () => {
  assert.equal(fold('Angoulême Hôtel de Ville'), 'angouleme hotel de ville');
  assert.equal(fold('Soyaux L.P. Grégoire'), 'soyaux l p gregoire');
  assert.equal(slug("Isle d'Esp. CCI Campus Nord"), 'isle-d-esp-cci-campus-nord');
  assert.equal(slug('Angoulême Gare SNCF'), 'angouleme-gare-sncf');
  assert.equal(gtfsDate(NOW, TZ), '20261208');
  // The short form of a GTFS id: Möbius sends plain ids.
  assert.equal(shortId('21339'), '21339');
  assert.equal(shortId('Mobius:StopPoint:21339'), '21339');
  assert.equal(shortId(''), '');
});

test('lines: route id, public name, mode and colour, in the order of the network', () => {
  assert.deepEqual(
    lines.find((line) => line.name === '1'),
    {
      id: '176',
      name: '1',
      longName: 'Ligne 1',
      mode: 'bus',
      color: '#DA0F71',
      order: 30,
    },
  );
  // The order of the network (route_sort_order): the BHNS A and B, the
  // numbered lines, then the shuttle N1; every line is a bus.
  assert.deepEqual(
    lines.map((line) => [line.name, line.id]),
    [
      ['A', '174'],
      ['B', '175'],
      ['1', '176'],
      ['2', '178'],
      ['3', '179'],
      ['4', '180'],
      ['5', '181'],
      ['6', '182'],
      ['7', '184'],
      ['8', '200'],
      ['10', '186'],
      ['N1', '231'],
    ],
  );
  assert.ok(lines.every((line) => line.mode === MODES.BUS));
  const all = [
    { id: '20', shortName: 'S1', type: 3 },
    { id: '50', shortName: 'A', type: 3 },
    { id: '42', shortName: 'N2A', type: 3 },
    { id: '2', shortName: '80', type: 3 },
    { id: '118', shortName: '1E', type: 3 },
    { id: '114', shortName: '1', type: 3 },
    { id: 'X', shortName: 'X', type: 715 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    all.map((line) => line.name),
    ['1', '1E', '80', 'A', 'N2A', 'S1', 'X'],
  );
  assert.equal(all.at(-1).mode, MODES.BUS);
  // A network that sends its order keeps it.
  const ordered = [
    { id: '2', shortName: '2', type: 3, sortOrder: 1 },
    { id: 'T', shortName: 'T', type: 0, sortOrder: 2 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    ordered.map((line) => line.id),
    ['2', 'T'],
  );
});

test('a line is typed the way riders read it', () => {
  const id = (typed) => findLine(lines, typed)?.id ?? null;
  // The names first: the route ids are other numbers ("176" is the line 1).
  assert.equal(id('1'), '176');
  assert.equal(id('ligne 1'), '176');
  assert.equal(id('10'), '186');
  assert.equal(id('bus 3'), '179');
  assert.equal(id('A'), '174');
  assert.equal(id('a'), '174');
  // The BHNS as their buses read: "BHNS A".
  assert.equal(id('BHNS A'), '174');
  assert.equal(id('bhns b'), '175');
  assert.equal(id('ligne B'), '175');
  assert.equal(id('N1'), '231');
  // The route id last (the added stops store it): "176" is the line 1.
  assert.equal(id('176'), '176');
  assert.equal(id('186'), '186');
  // No tram at Möbius: "tram" names none.
  assert.equal(id('Tramway'), null);
  // One tram only (another network): that one.
  const single = [lineOf({ id: 'T', shortName: 'T', type: 0 })];
  assert.equal(findLine(single, 'tram')?.id, 'T');
  // Not in the fixture, on demand only, or not a line: unknown.
  assert.equal(id('N2'), null);
  assert.equal(id('TAD05'), null);
  assert.equal(id('Z'), null);
  assert.equal(id(''), null);
});

test('stops: the platforms of one name in one place, their codes and lines', () => {
  assert.equal(stops.length, 366);
  // Franquin: both directions.
  assert.deepEqual(
    stops.find((stop) => stop.name === 'Franquin'),
    {
      code: 'franquin',
      name: 'Franquin',
      ids: ['21339', '21340'],
      platforms: ['21339', '21340'],
      lines: ['174', '175', '176', '178', '179', '180', '181', '184', '186', '231'],
      lat: 45.64959,
      lon: 0.15962,
    },
  );
  const station = stops.find((stop) => stop.name === 'Angoulême Gare SNCF');
  assert.equal(station.code, 'angouleme-gare-sncf');
  assert.deepEqual(station.platforms, ['20119', '20120', '23513', '23528']);
  assert.deepEqual(station.lines, ['174', '178', '180', '181', '182', '186', '200']);
  // Every code is unique.
  assert.equal(new Set(stops.map((stop) => stop.code)).size, stops.length);
  // A name in two places makes two stops, "-2" for the place of the
  // greater smallest platform id.
  const homonyms = groupStops(
    [
      { id: '20', code: '', name: 'Mairie', lat: 46.58, lon: 0.34 },
      { id: '21', code: '', name: 'Mairie', lat: 46.5805, lon: 0.3405 },
      { id: '10', code: '', name: 'Mairie', lat: 46.65, lon: 0.4 },
      { id: '31', code: '', name: 'Hôtel de Ville', lat: 0, lon: 0 },
      { id: '32', code: '', name: 'Hotel-de-Ville', lat: 0, lon: 0 },
    ],
    {},
  );
  assert.deepEqual(
    homonyms.map((stop) => [stop.code, stop.ids]),
    [
      ['hotel-de-ville', ['31', '32']],
      ['mairie', ['10']],
      ['mairie-2', ['20', '21']],
    ],
  );
});

test('a stop is typed by its name, a few of its words or a platform id', () => {
  const name = (typed) => findStop(stops, typed)?.name ?? null;
  assert.equal(name('Franquin'), 'Franquin');
  assert.equal(name('FRANQUIN'), 'Franquin');
  assert.equal(name('angouleme-hotel-de-ville'), 'Angoulême Hôtel de Ville');
  assert.equal(name('hotel de ville'), 'Angoulême Hôtel de Ville');
  assert.equal(name('sncf'), 'Angoulême Gare SNCF');
  // A platform id.
  assert.equal(name('21339'), 'Franquin');
  assert.equal(name('23528'), 'Angoulême Gare SNCF');
  // Several stops hold the words: the user says which.
  assert.equal(name('gare'), null);
  assert.equal(name('Nulle part'), null);
  assert.equal(name(''), null);
  assert.deepEqual(
    searchStops(stops, 'gare').map((stop) => stop.name),
    ['Angoulême Gare SNCF', 'Grande Garenne', 'La Couronne Gare'],
  );
  assert.deepEqual(searchStops(stops, '  '), []);
});

/**
 * @description A network on the fake Möbius, with its store.
 * @param {object} [options] - `{ path, clock }`.
 * @returns {Promise<object>} `{ network, api, fetch, store, clock, path }`.
 */
async function network({ path = storePath(), clock = { now: NOW } } = {}) {
  const fetch = fakeMobius();
  const api = createMobiusClient({
    fetch,
    now: () => clock.now,
    gtfsUrl: GTFS_URL,
    tripUpdatesUrl: TRIP_UPDATES_URL,
  });
  const store = createStore({ path });
  await store.load();
  return {
    network: createNetwork({
      api,
      store,
      zipPath: join(dirname(path), 'mobius-angouleme-gtfs.zip'),
      now: () => clock.now,
      isNewDay: (since) => newDaySince(since, clock.now, TZ),
      timeZone: TZ,
      logger: silent,
    }),
    api,
    fetch,
    store,
    clock,
    path,
  };
}

test('the timetable is read once, kept with the zip, asked again with If-Modified-Since', async () => {
  const first = await network();
  assert.equal((await first.network.lines()).length, 12);
  assert.equal((await first.network.stops()).length, 366);
  await first.network.resolveStop('hotel de ville');
  assert.equal(first.fetch.calls.length, 1);
  assert.equal(first.store.data.network.version, GTFS_LAST_MODIFIED);
  assert.ok(existsSync(join(dirname(first.path), 'mobius-angouleme-gtfs.zip')));
  // A restart: the store and the zip, nothing downloaded.
  const restart = await network({ path: first.path });
  assert.equal((await restart.network.resolveLine('BHNS A')).id, '174');
  assert.equal(restart.fetch.calls.length, 0);
  // The next day (after 04:00): asked again, a 304, nothing read.
  restart.clock.now = NOW + 24 * 3600 * 1000;
  await restart.network.lines();
  assert.deepEqual(
    restart.fetch.calls.map((call) => [call.path, call.headers['if-modified-since']]),
    [[GTFS_URL, GTFS_LAST_MODIFIED]],
  );
  assert.equal(restart.api.requests.notModified, 1);
  // A new timetable is read: a line less.
  const files = gtfsFiles();
  restart.fetch.state.zip = makeZip({
    ...files,
    'routes.txt': files['routes.txt']
      .split('\n')
      .filter((line) => !line.startsWith('231,'))
      .join('\n'),
  });
  restart.fetch.state.lastModified = 'Sat, 05 Dec 2026 18:30:00 GMT';
  assert.equal((await restart.network.lines(true)).length, 11);
  assert.equal(restart.store.data.network.version, 'Sat, 05 Dec 2026 18:30:00 GMT');
  // A failure keeps what is known.
  restart.fetch.state.fail = 503;
  assert.equal((await restart.network.lines(true)).length, 11);
});

test('a server without Last-Modified: the zip compared by its SHA-1', async () => {
  const { network: net, fetch, store } = await network();
  fetch.state.lastModified = '';
  await net.lines();
  assert.equal(store.data.network.version, fingerprint(GTFS_ZIP));
});

test('without anything kept, a failure is an error', async () => {
  const { network: net, fetch } = await network();
  fetch.state.fail = 'network';
  await assert.rejects(net.lines(), { kind: 'unreachable' });
});

test('the timetable of the stops: built from the zip, kept while it holds them', async () => {
  const { network: net } = await network();
  const central = await net.resolveStop('Franquin');
  const station = await net.resolveStop('angouleme gare sncf');
  const first = await net.timetable([central]);
  assert.deepEqual(first.codes, ['franquin']);
  // From yesterday (by the calendar) to six days ahead.
  assert.equal(first.from, '20261207');
  assert.equal(first.to, '20261214');
  assert.ok(first.rows.length > 10);
  assert.ok(first.rows.every(([, stopId]) => central.ids.includes(stopId)));
  // Kept as is for the same stop.
  assert.equal(await net.timetable([central]), first);
  // Another stop: both.
  const both = await net.timetable([station]);
  assert.deepEqual(both.codes, ['franquin', 'angouleme-gare-sncf']);
  assert.equal(net.describeTimetable().stops.length, 2);
  // The lines of the stop of a platform.
  assert.deepEqual(net.linesOfPlatform('23528'), ['174', '178', '180', '181', '182', '186', '200']);
  assert.equal(net.peekLine('176').name, '1');
  assert.equal(net.peekLine('186').name, '10');
  assert.equal(net.peekLine('179').mode, 'bus');
});
