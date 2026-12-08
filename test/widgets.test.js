// The widget contents pass the validator of the SDK (what the core would
// drop or truncate), in every language.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import {
  buildDeparturesWidget,
  messageContent,
  readCount,
  routeValue,
  BOARD_COUNT,
  WIDGETS,
} from '../src/widgets.js';
import { LANGUAGES } from '../src/i18n.js';
import { NOW, TZ, passage, fixturePassages } from './helpers/fixtures.js';

const HOTEL_DE_VILLE = await fixturePassages('Angoulême Hôtel de Ville');
const GARE = await fixturePassages('Angoulême Gare SNCF');

/**
 * @description Assert that the core would keep the content whole.
 * @param {object} content - The content.
 * @param {string} label - For the message.
 */
function assertValid(content, label) {
  assert.deepEqual(validateWidgetContent(content), [], label);
}

test('one widget only: the departures (Möbius publishes no traffic)', () => {
  assert.deepEqual(WIDGETS, { DEPARTURES: 'departures' });
});

test('departures widget: one compact row per route, soonest first, in every language', () => {
  for (const language of LANGUAGES) {
    const content = buildDeparturesWidget({
      title: 'Angoulême Hôtel de Ville',
      passages: HOTEL_DE_VILLE,
      readAt: NOW,
      count: 6,
      language,
      now: NOW,
      timeZone: TZ,
    });
    assertValid(content, language);
    const [heading, caption, status] = content.components;
    assert.equal(heading.text, 'Angoulême Hôtel de Ville');
    assert.match(caption.text, /^Möbius · .*16:14/);
    assert.equal(status.items.length, 6);
  }
  // Angoulême Hôtel de Ville: the routes of the platform the works close
  // (20109) come after, their next trips cancelled.
  const hotelDeVille = buildDeparturesWidget({
    title: 'Angoulême Hôtel de Ville',
    passages: HOTEL_DE_VILLE,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    hotelDeVille.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['B → St Michel Voie Ferrée', '1 min · 10 min', 'success'],
      ['A → La Couronne Gallands', '1 min · 7 min', 'success'],
      ['N1 → Alpha', '6 min · 35 min', 'success'],
      ['7 → Nersac les Epinettes', '6 min · 27 min', 'success'],
      ['5 → Fléac Gymnase', '9 min · 32 min', 'success'],
      ['1 → Fléac Gymnase', '13 min · 19 min', 'success'],
    ],
  );
  // Angoulême Gare SNCF: the 2 and the 8 ending at another platform of the
  // station are arrivals, not rows.
  const gare = buildDeparturesWidget({
    title: 'Angoulême Gare SNCF',
    passages: GARE,
    readAt: NOW,
    count: 4,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    gare.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['A → La Couronne Gallands', '3 min · 16 min', 'success'],
      ['5 → Fléac Gymnase', '4 min · 27 min', 'success'],
      ['6 → Angoulême Frégeneuil', '4 min · 33 min', 'success'],
      ['A → Ruelle Cité Scolaire', '5 min · 21 min', 'success'],
    ],
  );
});

test('departures widget: a cancelled trip and a late one colour their row', () => {
  const passages = [
    passage({ time: '16:20', line: 'N1', destination: 'Alpha', cancelled: true, trip: 'C1' }),
    passage({ time: '16:28', line: 'N1', destination: 'Alpha', trip: 'C2' }),
    passage({ time: '16:18', line: 'B', destination: 'St Michel Voie Ferrée', delay: 6 }),
    passage({ time: '16:22', line: '3', destination: 'Magnac Mairie' }),
  ].sort((a, b) => a.at - b.at);
  const content = buildDeparturesWidget({
    title: 'Angoulême Hôtel de Ville',
    passages,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'troubled');
  assert.deepEqual(
    content.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['3 → Magnac Mairie', '7 min', 'success'],
      ['B → St Michel Voie Ferrée', '9 min', 'warning'],
      ['N1 → Alpha', 'supprimé 16:20 · 13 min', 'warning'],
    ],
  );
});

test('departures widget: the two next trips, the cancellations of the hour, the colour of what is shown', () => {
  const rows = (passages) =>
    buildDeparturesWidget({
      title: 'Angoulême Hôtel de Ville',
      passages: passages.sort((a, b) => a.at - b.at),
      readAt: NOW,
      count: 6,
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    }).components[2].items.map((item) => [item.label, item.value, item.color]);
  // A short destination: room for two trips and a cancellation.
  const short = (fields) => passage({ line: 'N1', destination: 'Alpha', ...fields });
  // A cancellation after the two next trips is shown: it explains the orange.
  assert.deepEqual(
    rows([
      short({ time: '16:22' }),
      short({ time: '16:32' }),
      short({ time: '16:42', cancelled: true }),
    ]),
    [['N1 → Alpha', '7 min · 17 min · supprimé 16:42', 'warning']],
  );
  // A cancellation between two trips does not hide the second one.
  assert.deepEqual(
    rows([
      short({ time: '16:22' }),
      short({ time: '16:32', cancelled: true }),
      short({ time: '16:42' }),
    ]),
    [['N1 → Alpha', '7 min · supprimé 16:32 · 27 min', 'warning']],
  );
  // Beyond the hour, the same service day: still two trips.
  assert.deepEqual(rows([short({ time: '17:35' }), short({ time: '17:44' })]), [
    ['N1 → Alpha', '17:35 · 17:44', 'success'],
  ]);
  // Too long for one line: the trip after the next goes first, then the
  // latest cancellations; the next trip that runs always stays.
  const far = (fields) => passage({ line: '1', destination: 'Fléac Gymnase', ...fields });
  assert.deepEqual(
    rows([
      far({ time: '16:19', cancelled: true }),
      far({ time: '16:20', cancelled: true }),
      far({ time: '16:23' }),
      far({ time: '16:37' }),
    ]),
    [['1 → Fléac Gymnase', 'supprimé 16:19 · 8 min', 'warning']],
  );
  // A row cut down to its next trip is no longer orange for what it hides.
  const longest = (fields) =>
    passage({
      line: '4',
      destination: "Isle d'Esp. CCI Campus Nord / Angoulême Arche / Gond Pontouvre",
      ...fields,
    });
  assert.deepEqual(
    rows([longest({ time: '16:20', cancelled: true }), longest({ time: '16:23' })]).map(
      ([, value, color]) => [value, color],
    ),
    [['8 min', 'success']],
  );
});

test('departures widget: times beyond an hour, the next days, nothing announced', () => {
  const options = { language: 'en', now: NOW, timeZone: TZ };
  const late = [passage({ time: '16:22' }), passage({ time: '16:48', realtime: false })];
  assert.equal(routeValue(late, options), '7 min · 33 min');
  // Later today on the clock stays a plain time.
  assert.equal(routeValue([passage({ time: '17:44' })], options), '17:44');
  const timetable = (time) => passage({ time, realtime: false });
  assert.equal(routeValue([timetable('23:50')], options), '23:50');
  const tomorrow = buildDeparturesWidget({
    title: 'Franquin',
    passages: [timetable('29:55'), timetable('30:16')],
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(tomorrow, 'tomorrow');
  assert.equal(tomorrow.components[2].items[0].value, 'demain 05:55');
  assert.equal(routeValue([timetable('53:10')], options), 'Thu 05:10');
  const empty = buildDeparturesWidget({
    title: 'Franquin',
    passages: [],
    readAt: NOW,
    count: 6,
    language: 'de',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(empty, 'empty');
  assert.equal(
    empty.components[1].text,
    'Keine Abfahrt angekündigt. Möbius · aktualisiert um 16:14.',
  );
  assert.equal(empty.ttl_seconds, 300);
});

test('departures widget: several stops in one list, a row per stop then its routes', () => {
  const content = buildDeparturesWidget({
    boards: [
      {
        title: 'Angoulême Hôtel de Ville',
        label: 'Angoulême Hôtel de Ville',
        passages: HOTEL_DE_VILLE.filter((p) => p.lineId === '174'),
        readAt: NOW,
      },
      {
        title: 'Angoulême Gare SNCF',
        label: 'Angoulême Gare SNCF',
        passages: GARE,
        readAt: NOW - 60000,
      },
      { title: 'Franquin', label: 'Franquin', passages: [], readAt: NOW },
    ],
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'several');
  const [heading, caption, status] = content.components;
  // Cut to the length the core keeps.
  assert.equal(heading.text, 'Angoulême Hôtel de Ville · Angoulême Ga…');
  assert.equal(caption.text, 'Möbius');
  assert.equal(status.items[0].icon, 'map-pin');
  assert.equal(status.items[0].value, 'lu à 16:14');
  // Ten rows at most: each stop keeps its row, its routes share the rest.
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['Angoulême Hôtel de Ville', 'lu à 16:14'],
      // The A towards Ruelle skips the platform of the works: not shown
      // without a trip that runs.
      ['A → La Couronne Gallands', '1 min · 7 min'],
      ['Angoulême Gare SNCF', 'lu à 16:13'],
      ['A → La Couronne Gallands', '3 min · 16 min'],
      ['5 → Fléac Gymnase', '4 min · 27 min'],
      ['Franquin', 'Aucun passage annoncé'],
    ],
  );
  assert.ok(status.items.length <= 10);
});

test('messages and settings', () => {
  assertValid(messageContent('Hello'), 'message');
  assert.equal(readCount(undefined, BOARD_COUNT), BOARD_COUNT.default);
  assert.equal(readCount('99', BOARD_COUNT), BOARD_COUNT.max);
  assert.equal(readCount(0, BOARD_COUNT), BOARD_COUNT.min);
});
