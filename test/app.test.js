// The whole integration against the fake Gladys of the SDK
// (`@gladysassistant/integration-sdk/testing`), which checks the discovered
// devices, the states and the scene events like the host API does, and a
// fake Möbius serving real (reduced) open data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import { createApp, SCENE_ACTIONS, ACTIONS, IDLE_INTERVAL_MS } from '../src/app.js';
import { WIDGETS } from '../src/widgets.js';
import { TRIGGERS } from '../src/events.js';
import { formatTime } from '../src/time.js';
import {
  fakeMobius,
  storePath,
  silent,
  encodeFeed,
  NOW,
  TZ,
  GTFS_URL,
  TRIP_UPDATES_URL,
  GTFS_LAST_MODIFIED,
} from './helpers/fixtures.js';

const CONFIG = {
  stop_1: 'Angoulême Hôtel de Ville',
  stop_1_line: 'BHNS A',
  stop_1_direction: 'La Couronne',
  stop_2: 'gare sncf',
  stop_3: 'Nulle part',
  // A field of an older form: Möbius has no traffic, it is ignored.
  lines: 'A, B',
  interval: '60',
  language: 'fr',
};
const URLS = { gtfsUrl: GTFS_URL, tripUpdatesUrl: TRIP_UPDATES_URL };
const PREFIX = 'ext:test-integration';
const HOTEL_DE_VILLE_A = `${PREFIX}:stop:angouleme-hotel-de-ville_a_la-couronne`;
const GARE = `${PREFIX}:stop:angouleme-gare-sncf`;
const MINUTE = 60 * 1000;
const TRIP_UPDATES = 'trip_updates';

/**
 * @description The integration, connected to a fake Gladys and a fake Möbius.
 * @param {object} [options] - `{ config, path, logger, tripUpdates }`:
 * `tripUpdates` the feed of the first reading (the real one by default).
 * @returns {Promise<object>} `{ gladys, app, api, clock, path }`.
 */
async function startApp({
  config = CONFIG,
  path = storePath(),
  logger = silent,
  tripUpdates = null,
} = {}) {
  const clock = { now: NOW };
  const api = fakeMobius();
  if (tripUpdates) {
    api.state.tripUpdates = tripUpdates;
  }
  const gladys = createFakeGladys({ config });
  const app = createApp(gladys, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger,
  });
  await gladys.connect();
  await app.whenReady();
  return { gladys, app, api, clock, path };
}

/**
 * @description A trip update written like Möbius writes it: the time and
 * the delay of its platform, the service day of the run.
 * @param {object} passage - The passage it updates.
 * @param {object} [fields] - `{ delay }` in minutes, or `{ cancelled }`.
 * @returns {object} For encodeFeed().
 */
const updateOf = (passage, { delay = 0, cancelled = false } = {}) => ({
  tripId: passage.trip.split('@')[0],
  startDate: passage.trip.split('@')[1],
  routeId: passage.lineId,
  cancelled,
  stops: cancelled
    ? []
    : [
        {
          stopId: passage.platform,
          time: (passage.scheduled + delay * MINUTE) / 1000,
          delay: delay * 60,
        },
      ],
});

const created = async (gladys, externalId) => {
  const device = gladys.fake.discoveredDevices.find((d) => d.external_id === externalId);
  assert.ok(device, `${externalId} is offered`);
  await gladys.fake.deviceCreated(device);
  return device;
};
const eventsOf = (gladys, key) => gladys.fake.sceneEvents.filter((event) => event.key === key);
const realtimeReads = (app) => app.api.requests.byEndpoint[TRIP_UPDATES] ?? 0;

test('two stops become two devices; unknown names are reported', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => [device.external_id, device.name]),
    [
      [HOTEL_DE_VILLE_A, 'Möbius Angoulême Hôtel de Ville (A → La Couronne)'],
      [GARE, 'Möbius Angoulême Gare SNCF'],
    ],
  );
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, true);
  assert.equal(
    status.message.fr,
    'Connecté au réseau Möbius : 2 arrêt(s), temps réel lu toutes les 60 s. Inconnu ou ambigu : Nulle part.',
  );
  // The timetable once, the real time of both stops in one request; no alert.
  assert.deepEqual(
    api.calls.map((call) => call.path),
    [GTFS_URL, TRIP_UPDATES_URL],
  );
  // The first readings are a baseline: nothing fires.
  assert.deepEqual(gladys.fake.sceneEvents, []);
});

test('created devices get their states, sent again after the creation', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, HOTEL_DE_VILLE_A);
  await created(gladys, GARE);
  const [next] = app.getSnapshot('angouleme-hotel-de-ville_a_la-couronne').passages;
  assert.deepEqual(
    [next.trip, next.destination, next.realtime],
    ['522896@20261208', 'La Couronne Gallands', true],
  );
  assert.equal(
    gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:wait`),
    Math.floor((next.at - NOW) / MINUTE),
  );
  assert.equal(
    gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:next`),
    'A → La Couronne Gallands · 1 min (+3 min de retard)',
  );
  assert.equal(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:delay`), 3);
  assert.equal(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:following`), 7);
  // Angoulême Gare SNCF: the A a minute early, then the 5 (the 2 ending at
  // another platform of the station is an arrival, not a departure).
  assert.equal(gladys.fake.lastState(`${GARE}:next`), 'A → La Couronne Gallands · 3 min');
  assert.equal(gladys.fake.lastState(`${GARE}:following`), 4);
  // The bus gets four minutes late.
  api.state.tripUpdates = encodeFeed({
    timestamp: (NOW + MINUTE) / 1000,
    tripUpdates: [updateOf(next, { delay: 4 })],
  });
  clock.now += MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:delay`), 4);
  assert.match(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:next`), /\(\+4 min de retard\)$/);
});

test('departure soon: fired close to its mark, once, between two readings too', async (t) => {
  // The A towards La Couronne Gallands of 16:27, announced 20 minutes ahead
  // at the first reading (a baseline: nothing fires).
  const { gladys, app, api, clock } = await startApp({
    config: {
      stop_1: 'Angoulême Hôtel de Ville',
      stop_1_line: 'A',
      stop_1_direction: 'La Couronne',
      language: 'en',
    },
    tripUpdates: encodeFeed({
      tripUpdates: [
        {
          tripId: '522897',
          startDate: '20261208',
          routeId: '174',
          stops: [{ stopId: '20110', time: (NOW + 20 * MINUTE) / 1000, delay: 475 }],
        },
      ],
    }),
  });
  t.after(() => gladys.fake.shutdown());
  const [passage] = app.getSnapshot('angouleme-hotel-de-ville_a_la-couronne').passages;
  assert.equal(passage.trip, '522897@20261208');
  clock.now += MINUTE;
  const at = clock.now + 12 * MINUTE;
  api.state.tripUpdates = encodeFeed({
    timestamp: clock.now / 1000,
    tripUpdates: [updateOf(passage, { delay: (at - passage.scheduled) / MINUTE })],
  });
  await app.readStops({ force: true });
  const ours = () =>
    eventsOf(gladys, TRIGGERS.DEPARTURE_SOON).filter(
      (event) => event.data.time === formatTime(at, TZ),
    );
  assert.deepEqual(ours(), []);
  // Seven minutes later, without a reading: the 5-minute mark (between readings).
  clock.now += 7 * MINUTE + 10000;
  await app.checkReminders();
  assert.deepEqual(
    ours().map((event) => [event.data.minutes, event.data.line, event.data.destination]),
    [['5', 'A', 'La Couronne Gallands']],
  );
  assert.equal(ours()[0].data.stop, `${PREFIX}:stop:angouleme-hotel-de-ville_a_la-couronne`);
  assert.match(
    ours()[0].data.summary,
    new RegExp(
      `^A towards La Couronne Gallands leaves Angoulême Hôtel de Ville in 5 min \\(${formatTime(at, TZ)}`,
    ),
  );
  await app.checkReminders();
  await app.readStops({ force: true });
  assert.equal(ours().length, 1);
});

test('departure cancelled: fired once per trip of the next hour, kept across a restart', async (t) => {
  const path = storePath();
  const config = { stop_1: 'Angoulême Hôtel de Ville', stop_1_line: 'N1', language: 'fr' };
  const { gladys, app, api, clock } = await startApp({ config, path });
  t.after(() => gladys.fake.shutdown());
  const passage = app
    .getSnapshot('angouleme-hotel-de-ville_n1')
    .passages.filter((entry) => entry.destination === 'Alpha')[0];
  assert.equal(formatTime(passage.scheduled, TZ), '16:21');
  api.state.tripUpdates = encodeFeed({ tripUpdates: [updateOf(passage, { cancelled: true })] });
  await app.readStops({ force: true });
  await app.readStops({ force: true });
  const cancelled = eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED);
  assert.deepEqual(
    cancelled.map((event) => [event.data.line, event.data.time, event.data.stop]),
    [['N1', '16:21', `${PREFIX}:stop:angouleme-hotel-de-ville_n1`]],
  );
  assert.equal(
    cancelled[0].data.summary,
    'Le N1 de 16:21 vers Alpha à Angoulême Hôtel de Ville est supprimé.',
  );
  // Shown in the widget, left out of the waits.
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items
      .filter((item) => item.label === 'N1 → Alpha')
      .map((item) => [item.value, item.color]),
    [['supprimé 16:21 · 35 min', 'warning']],
  );
  // A restart on the same /data: nothing replayed, nothing downloaded again.
  const second = createFakeGladys({ config });
  t.after(() => second.fake.shutdown());
  const calls = api.calls.length;
  clock.now += MINUTE;
  const restarted = createApp(second, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger: silent,
  });
  await second.connect();
  await restarted.whenReady();
  await restarted.readStops({ force: true });
  assert.deepEqual(eventsOf(second, TRIGGERS.DEPARTURE_CANCELLED), []);
  assert.deepEqual(
    api.calls.slice(calls).map((call) => call.path),
    [TRIP_UPDATES_URL, TRIP_UPDATES_URL],
  );
});

test('a platform skipped at the first reading: a cancelled passage, a baseline', async (t) => {
  // The N1 towards Alpha of 16:21 skipping Angoulême Hôtel de Ville (a
  // diversion), written like Möbius writes it (no time, the service day). The
  // feed holds no other update: the others keep their timetable.
  const { gladys, app } = await startApp({
    config: {
      stop_1: 'Angoulême Hôtel de Ville',
      stop_1_line: 'N1',
      stop_1_direction: 'Alpha',
      language: 'fr',
    },
    tripUpdates: encodeFeed({
      tripUpdates: [
        {
          tripId: '523719',
          startDate: '20261208',
          routeId: '231',
          stops: [{ stopId: '23669', skipped: true }],
        },
      ],
    }),
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:angouleme-hotel-de-ville_n1_alpha`;
  await created(gladys, stop);
  assert.deepEqual(
    app
      .getSnapshot('angouleme-hotel-de-ville_n1_alpha')
      .passages.map((p) => [p.destination, formatTime(p.scheduled, TZ), p.cancelled]),
    [
      ['Alpha', '16:21', true],
      ['Alpha', '16:50', false],
    ],
  );
  // Left out of the waits: the next bus is the one of 16:50, by the timetable.
  assert.equal(gladys.fake.lastState(`${stop}:next`), 'N1 → Alpha · 35 min (théorique)');
  // Already cancelled at the first reading: no event.
  await app.readStops({ force: true });
  assert.deepEqual(eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED), []);
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items.map((item) => [item.label, item.value]),
    [['N1 → Alpha', 'supprimé 16:21 · 35 min']],
  );
});

test('without an estimate: the timetable, said so, no delay published', async (t) => {
  const { gladys, app, api } = await startApp({
    config: {
      stop_1: 'Angoulême Hôtel de Ville',
      stop_1_line: 'A',
      stop_1_direction: 'La Couronne',
      language: 'fr',
    },
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:angouleme-hotel-de-ville_a_la-couronne`;
  await created(gladys, stop);
  const delays = () =>
    gladys.fake.states.filter((state) => state.device_feature_external_id === `${stop}:delay`)
      .length;
  const published = delays();
  assert.equal(published, 1);
  api.state.tripUpdates = encodeFeed({ tripUpdates: [] });
  await app.readStops({ force: true });
  assert.equal(
    gladys.fake.lastState(`${stop}:next`),
    'A → La Couronne Gallands · 12 min (théorique)',
  );
  assert.equal(delays(), published);
});

test('one request for every stop; quiet stops every 10 minutes', async (t) => {
  const { gladys, app, clock } = await startApp({
    config: {
      stop_1: 'Angoulême Hôtel de Ville',
      stop_2: 'Angoulême Gare SNCF',
      stop_2_line: '8',
      interval: '30',
      added_stops: [
        { stop: 'franquin', line: '', direction: '' },
        { stop: 'angouleme-hotel-de-ville', line: '186', direction: '' },
      ],
    },
  });
  t.after(() => gladys.fake.shutdown());
  assert.equal(app.getStops().length, 4);
  // The stored route id "186" is the line 10.
  assert.equal(app.getStops()[3].name, 'Angoulême Hôtel de Ville (10)');
  const before = realtimeReads(app);
  clock.now += 31 * 1000;
  await app.readStops();
  assert.equal(realtimeReads(app), before + 1, 'four devices, one request');
  // The 10 leaves Mornac AFPA tomorrow only (its terminus, the TAD05 on
  // demand): read every 10 minutes.
  const quietStop = await startApp({
    config: { stop_1: 'Angoulême Hôtel de Ville', stop_1_line: '10', stop_1_direction: 'Brie' },
  });
  t.after(() => quietStop.gladys.fake.shutdown());
  const quiet = realtimeReads(quietStop.app);
  quietStop.clock.now += MINUTE;
  await quietStop.app.readStops();
  assert.equal(realtimeReads(quietStop.app), quiet);
  quietStop.clock.now += IDLE_INTERVAL_MS;
  await quietStop.app.readStops();
  assert.equal(realtimeReads(quietStop.app), quiet + 1);
});

test('the open data down: a clear status; without real time, the timetable', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, HOTEL_DE_VILLE_A);
  api.state.fail = 503;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /do not answer \(trip_updates: HTTP 503\)/);
  // The timetable kept in /data still gives the departures.
  assert.match(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:next`), /\(théorique\)$/);
  api.state.fail = null;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, true);
  assert.doesNotMatch(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:next`), /théorique/);
  // The real time alone failing (the timetable is kept): the status says it,
  // the timetable meanwhile.
  api.state.failRealtime = 502;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.lastState(`${HOTEL_DE_VILLE_A}:next`), /\(théorique\)$/);
});

test('widgets: followed stops, a typed stop; valid in every language', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  for (const language of ['en', 'fr', 'de', 'es']) {
    const answers = [
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stops: [HOTEL_DE_VILLE_A, GARE] },
        language,
      }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stop_name: 'Angoulême Gare SNCF', line: '8' },
        language,
      }),
    ];
    for (const answer of answers) {
      assert.equal(answer.success, true);
      assert.deepEqual(validateWidgetContent(answer.data.content), [], language);
    }
  }
  const typed = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Angoulême Gare SNCF', line: '8' },
    language: 'fr',
  });
  const [heading, , status] = typed.data.content.components;
  assert.equal(heading.text, 'Angoulême Gare SNCF (8)');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    // The 8 ending at the station (16:38 at 20120) is an arrival.
    [['8 → Puymoyen Genainville', '15 min']],
  );
  const unknown = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Angoulême Gare SNCF', line: 'Z9' },
    language: 'en',
  });
  assert.equal(unknown.data.content.components[0].text, 'Unknown or ambiguous: Z9.');
});

test('scene action: the next departures of a stop', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const next = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {
    stop: GARE,
  });
  assert.equal(next.success, true);
  const { outputs } = next.data;
  assert.deepEqual(
    [outputs.found, outputs.line, outputs.destination, outputs.minutes, outputs.realtime],
    [true, 'A', 'La Couronne Gallands', 3, true],
  );
  assert.equal(outputs.delay_minutes, -1);
  // The 5 towards Fléac Gymnase follows.
  assert.equal(
    outputs.summary,
    'Prochain passage à Angoulême Gare SNCF : A vers La Couronne Gallands dans 3 min. Le suivant dans 4 min.',
  );
  // No device given: the first stop.
  const first = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {});
  assert.equal(first.data.outputs.stop_name, 'Angoulême Hôtel de Ville (A → La Couronne)');
  assert.deepEqual(Object.values(SCENE_ACTIONS), ['get_next_departures']);
});

test('configuration actions: test, find a stop, diagnostic', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  assert.equal(tested.success, true);
  const fr = tested.data.message.fr;
  assert.match(fr, /^Open data Möbius joint : 12 lignes, 366 arrêts/);
  assert.match(
    fr,
    /Angoulême Hôtel de Ville \(A → La Couronne\) : \d+ passage\(s\), prochain A dans 1 min/,
  );
  assert.match(fr, /Angoulême Gare SNCF : 19 passage\(s\), prochain A dans 3 min/);
  assert.match(fr, /inconnu ou ambigu : Nulle part$/);
  // The timetable asked again with If-Modified-Since: a 304.
  const gtfs = api.calls.filter((call) => call.path === GTFS_URL);
  assert.equal(gtfs.length, 2);
  assert.equal(gtfs[1].headers['if-modified-since'], GTFS_LAST_MODIFIED);
  const found = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'gare sncf' });
  const text = found.data.message.fr;
  assert.match(text, /^Saisissez le nom/);
  // The short ids of the platforms, the lines in the order of the network.
  assert.match(
    text,
    /\n• Angoulême Gare SNCF \[20119, 20120, 23513, 23528\] → A, 2, 4, 5, 6, 8, 10$/,
  );
  const short = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'r' });
  assert.match(short.data.message.en, /at least two letters/);
  const none = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'zzz' });
  assert.equal(none.data.message.en, 'No stop matches "zzz".');
  const diagnostic = await gladys.fake.action(ACTIONS.DIAGNOSTIC);
  assert.match(diagnostic.data.message.en, /Möbius diagnostic/);
});

test('test the connection: the open data unreachable', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  api.state.fail = 'network';
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  // The timetable kept answers for the lines and stops; the real time says
  // the failure.
  assert.match(tested.data.message.fr, /^Open data Möbius joint : 12 lignes, 366 arrêts · /);
  assert.match(
    tested.data.message.fr,
    / · Open data Möbius : l’open data du réseau Möbius ne répond pas · /,
  );
  assert.match(tested.data.message.en, /Möbius open data: the open data of Möbius do not answer/);
});

test('add, list and remove stops with the buttons, beyond the three of the form', async (t) => {
  const { gladys, app } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const added = await gladys.fake.action(ACTIONS.ADD_STOP, {
    stop: 'gare sncf',
    line: 'ligne 6',
  });
  assert.match(added.data.message.en, /^Stop added: Angoulême Gare SNCF \(6\)\. 3 stop\(s\)/);
  // Stored as resolved: the stop code and the route id of the 6.
  assert.deepEqual(gladys.fake.config.added_stops, [
    { stop: 'angouleme-gare-sncf', line: '182', direction: '' },
  ]);
  assert.ok(
    gladys.fake.discoveredDevices.some(
      (device) => device.external_id === `${PREFIX}:stop:angouleme-gare-sncf_6`,
    ),
  );
  const snapshot = app.getSnapshot('angouleme-gare-sncf_6');
  assert.ok(snapshot.passages.length > 0);
  assert.ok(snapshot.passages.every((p) => p.lineId === '182' && p.line === '6'));
  const again = await gladys.fake.action(ACTIONS.ADD_STOP, {
    stop: 'Angoulême Gare SNCF',
    line: '6',
  });
  assert.match(again.data.message.en, /already followed/);
  const unknown = await gladys.fake.action(ACTIONS.ADD_STOP, { stop: 'Nowhere' });
  assert.equal(unknown.data.message.en, 'Unknown or ambiguous: Nowhere.');
  const list = await gladys.fake.action(ACTIONS.LIST_STOPS);
  assert.equal(
    list.data.message.fr,
    '4 arrêt(s) suivi(s) :\n' +
      '1. Angoulême Hôtel de Ville (A → La Couronne) (formulaire, arrêt 1)\n' +
      '2. Angoulême Gare SNCF (formulaire, arrêt 2)\n' +
      '3. Nulle part (formulaire, arrêt 3, inconnu ou ambigu)\n' +
      '4. Angoulême Gare SNCF (6)',
  );
  const inForm = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '2' });
  assert.match(inForm.data.message.en, /is stop 2 of the form/);
  const removed = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '4' });
  assert.match(removed.data.message.en, /^Stop removed: Angoulême Gare SNCF \(6\)/);
  assert.deepEqual(gladys.fake.config.added_stops, []);
  assert.equal(app.getStops().length, 2);
});
