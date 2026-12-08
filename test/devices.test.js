// The traps of the Gladys core that the fake Gladys does not catch
// (community feedback, thread 11005): a device is only polled with
// should_poll AND poll_frequency, every feature needs min / max / read_only /
// has_feedback, a wrong category / type pair shows no icon nor label, and a
// single invalid field rejects the whole discovery batch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';

import {
  stopKey,
  followedName,
  idsOf,
  parseExternalId,
  buildStopDevice,
  buildStopStates,
  DEVICE_TYPES,
} from '../src/device.js';
import { LANGUAGES } from '../src/i18n.js';
import { fakeGladys, NOW, TZ, passage } from './helpers/fixtures.js';

const HOTEL_DE_VILLE_A = {
  stop: { code: 'angouleme-hotel-de-ville', name: 'Angoulême Hôtel de Ville' },
  line: { id: '174', name: 'A', mode: 'bus' },
  direction: 'La Couronne Gallands',
};
HOTEL_DE_VILLE_A.key = stopKey(
  HOTEL_DE_VILLE_A.stop,
  HOTEL_DE_VILLE_A.line,
  HOTEL_DE_VILLE_A.direction,
);
HOTEL_DE_VILLE_A.name = followedName(HOTEL_DE_VILLE_A);
const GARE = {
  stop: { code: 'angouleme-gare-sncf', name: 'Angoulême Gare SNCF' },
  line: null,
  direction: '',
};
GARE.key = stopKey(GARE.stop, null, '');
GARE.name = followedName(GARE);
// The line N1 is the route "231": the device uses its name.
const FRANQUIN_N1 = {
  stop: { code: 'franquin', name: 'Franquin' },
  line: { id: '231', name: 'N1', mode: 'bus' },
  direction: '',
};
FRANQUIN_N1.key = stopKey(FRANQUIN_N1.stop, FRANQUIN_N1.line, '');
FRANQUIN_N1.name = followedName(FRANQUIN_N1);
const PASSAGES = [
  passage({ time: '16:27', delay: 1 }),
  passage({ time: '16:42', delay: 0 }),
  passage({ time: '16:23', line: 'N1', destination: 'Alpha' }),
];
const forStop = (list) =>
  list.filter((entry) => entry.lineId === '174').sort((a, b) => a.at - b.at);

const devices = (language) => [
  buildStopDevice(fakeGladys, HOTEL_DE_VILLE_A, language),
  buildStopDevice(fakeGladys, GARE, language),
  buildStopDevice(fakeGladys, FRANQUIN_N1, language),
];

// Pairs with an icon and a label in the Gladys front (front/src/utils/consts.js).
const PAIRS = [
  [DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, undefined],
  [
    DEVICE_FEATURE_CATEGORIES.DURATION,
    DEVICE_FEATURE_TYPES.DURATION.INTEGER,
    DEVICE_FEATURE_UNITS.MINUTES,
  ],
];
test('devices are never polled by Gladys: the integration has its own timer', () => {
  for (const device of devices('en')) {
    assert.equal(device.should_poll, false, device.external_id);
    assert.equal(device.poll_frequency, undefined);
  }
});

test('every feature carries min, max, read_only and has_feedback, in every language', () => {
  for (const language of LANGUAGES) {
    for (const device of devices(language)) {
      for (const feature of device.features) {
        for (const key of ['min', 'max']) {
          assert.equal(typeof feature[key], 'number', `${feature.external_id}.${key}`);
        }
        assert.ok(feature.min <= feature.max, feature.external_id);
        assert.equal(feature.read_only, true, feature.external_id);
        assert.equal(feature.has_feedback, false, feature.external_id);
        assert.ok(feature.name.length > 0 && feature.name.length <= 255);
      }
      const names = new Set(device.features.map((feature) => feature.name));
      assert.equal(names.size, device.features.length, 'every feature has its own name');
    }
  }
});

test('category / type / unit pairs known to the Gladys front, from the SDK constants', () => {
  for (const feature of devices('en').flatMap((device) => device.features)) {
    assert.ok(
      PAIRS.some(
        ([category, type, unit]) =>
          feature.category === category && feature.type === type && feature.unit === unit,
      ),
      `${feature.external_id}: ${feature.category}/${feature.type}/${feature.unit}`,
    );
  }
});

test('ids from the code of the stop, the line name and the direction; read back', () => {
  const [hotelDeVille, gare, franquin] = devices('fr');
  assert.equal(
    hotelDeVille.external_id,
    'ext:mobius-angouleme:stop:angouleme-hotel-de-ville_a_la-couronne-gallands',
  );
  assert.equal(hotelDeVille.name, 'Möbius Angoulême Hôtel de Ville (A → La Couronne Gallands)');
  assert.equal(hotelDeVille.model, 'Möbius');
  assert.equal(gare.external_id, 'ext:mobius-angouleme:stop:angouleme-gare-sncf');
  assert.equal(gare.name, 'Möbius Angoulême Gare SNCF');
  // The line name ("N1"), never the route id ("231").
  assert.deepEqual(
    [franquin.external_id, franquin.name],
    ['ext:mobius-angouleme:stop:franquin_n1', 'Möbius Franquin (N1)'],
  );
  assert.deepEqual(parseExternalId('ext:mobius-angouleme:stop:angouleme-gare-sncf:wait'), {
    type: 'stop',
    key: 'angouleme-gare-sncf',
  });
  assert.deepEqual(parseExternalId('ext:mobius-angouleme:stop:franquin_n1'), {
    type: 'stop',
    key: 'franquin_n1',
  });
  // No line device: a line id is not ours.
  assert.equal(parseExternalId('ext:mobius-angouleme:line:t1'), null);
  assert.equal(parseExternalId('something'), null);
  // Other accents or case in the direction: the same device.
  assert.equal(
    stopKey(HOTEL_DE_VILLE_A.stop, HOTEL_DE_VILLE_A.line, 'LA COURONNE GALLANDS'),
    HOTEL_DE_VILLE_A.key,
  );
  assert.deepEqual(
    hotelDeVille.params.map((param) => [param.name, param.value]),
    [
      ['MOBIUS_STOP', 'Angoulême Hôtel de Ville'],
      ['MOBIUS_LINE', 'A'],
      ['MOBIUS_DIRECTION', 'La Couronne Gallands'],
    ],
  );
  assert.deepEqual(
    gare.params.map((param) => param.name),
    ['MOBIUS_STOP'],
  );
});

test('stop states: the next passage, the two waits and the delay', () => {
  const states = buildStopStates(fakeGladys, HOTEL_DE_VILLE_A, forStop(PASSAGES), {
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  const byKey = Object.fromEntries(
    states.map((s) => [s.device_feature_external_id.split(':').pop(), s.state ?? s.text]),
  );
  // 16:14:55: the bus of 16:27, 1 min late (16:28), then the one of 16:42.
  assert.equal(byKey.wait, 13);
  assert.equal(byKey.following, 27);
  assert.equal(byKey.delay, 1);
  assert.equal(byKey.next, 'A → La Couronne Gallands · 13 min (+1 min de retard)');
  // An early one counts 0.
  const early = buildStopStates(
    fakeGladys,
    HOTEL_DE_VILLE_A,
    [passage({ time: '16:37', delay: -10 })],
    {
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    },
  );
  assert.equal(early.find((s) => s.device_feature_external_id.endsWith(':delay')).state, 0);
  // The timetable only: no delay published, the text says it.
  const scheduled = buildStopStates(
    fakeGladys,
    HOTEL_DE_VILLE_A,
    [passage({ time: '16:20', realtime: false })],
    { language: 'en', now: NOW, timeZone: TZ },
  );
  assert.deepEqual(
    scheduled.map((s) => s.device_feature_external_id.split(':').pop()),
    ['next', 'wait'],
  );
  assert.equal(scheduled[0].text, 'A → La Couronne Gallands · 5 min (timetable)');
  // At 16:14, the first trip of the next service day (05:59 on the 9th) is
  // tomorrow on the clock.
  const morning = buildStopStates(
    fakeGladys,
    HOTEL_DE_VILLE_A,
    [passage({ time: '29:59', realtime: false })],
    { language: 'fr', now: NOW, timeZone: TZ },
  );
  assert.equal(morning[0].text, 'A → La Couronne Gallands · demain 05:59 (théorique)');
  // Nothing announced: the waits are left untouched.
  const empty = buildStopStates(fakeGladys, GARE, [], { language: 'es', now: NOW });
  assert.deepEqual(
    empty.map((s) => s.text),
    ['Ningún paso anunciado'],
  );
});

test('the discovery batch and the states pass the checks of the fake host API', async (t) => {
  const gladys = createFakeGladys({});
  t.after(() => gladys.fake.shutdown());
  await gladys.connect();
  for (const language of LANGUAGES) {
    await gladys.publishDiscoveredDevices([
      buildStopDevice(gladys, HOTEL_DE_VILLE_A, language),
      buildStopDevice(gladys, FRANQUIN_N1, language),
    ]);
  }
  const [stop, other] = gladys.fake.discoveredDevices;
  await gladys.fake.deviceCreated(stop);
  await gladys.fake.deviceCreated(other);
  await gladys.publishStates(
    buildStopStates(gladys, HOTEL_DE_VILLE_A, forStop(PASSAGES), { language: 'en', now: NOW }),
  );
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, HOTEL_DE_VILLE_A.key).device, stop.external_id);
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, FRANQUIN_N1.key).device, other.external_id);
  assert.equal(gladys.fake.lastState(`${stop.external_id}:wait`), 13);
});
