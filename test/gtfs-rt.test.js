import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeFeed, readVarint } from '../src/gtfs-rt.js';
import { TRIP_UPDATES, NOW, encodeFeed, varint } from './helpers/fixtures.js';

test('varints, negative ones on 64 bits', () => {
  assert.deepEqual(readVarint(varint(300), 0), [300n, 2]);
  assert.equal(BigInt.asIntN(64, readVarint(varint(-44), 0)[0]), -44n);
  assert.throws(() => readVarint(Buffer.from([0x80]), 0), { kind: 'invalid' });
});

test('the real trip updates of Möbius', () => {
  const feed = decodeFeed(TRIP_UPDATES);
  // The trip updates and the time of the fixture are one reading.
  assert.equal(feed.timestamp, NOW / 1000);
  assert.equal(feed.tripUpdates.length, 50);
  assert.deepEqual(feed.alerts, []);
  const [first] = feed.tripUpdates;
  // The trip, its route (the route id "180" of the line 4), its direction
  // and its service day.
  assert.deepEqual(
    [first.tripId, first.routeId, first.directionId, first.startDate],
    ['521272', '180', 1, '20261208'],
  );
  // A time and a delay on every event; no trip cancelled.
  const events = feed.tripUpdates.flatMap((update) =>
    update.stops.flatMap((stop) => [stop.arrival, stop.departure].filter(Boolean)),
  );
  assert.equal(events.length, 3083);
  assert.ok(events.every((event) => Number.isFinite(event.time) && event.delay !== null));
  assert.ok(feed.tripUpdates.every((update) => !update.cancelled));
  // A run not left yet from its first platform (27), a run under way from
  // the platform its vehicle stands at (the run of the 4 from the 4th).
  assert.equal(feed.tripUpdates.filter((update) => update.stops[0].sequence === 1).length, 27);
  assert.equal(first.stops[0].sequence, 4);
  // Skipped platforms (the diversion of the works of the Franquin area:
  // 38 runs skip a platform of Franquin) and the platforms already left of
  // 12 runs (NO_DATA): neither carries a time.
  const skipped = feed.tripUpdates.flatMap((update) => update.stops.filter((stop) => stop.skipped));
  assert.equal(skipped.length, 86);
  assert.ok(skipped.every((stop) => stop.arrival === null && stop.departure === null));
  assert.equal(
    feed.tripUpdates.filter((update) =>
      update.stops.some((stop) => stop.skipped && ['21339', '21340'].includes(stop.stopId)),
    ).length,
    38,
  );
  const noData = feed.tripUpdates.flatMap((update) => update.stops.filter((stop) => stop.noData));
  assert.equal(noData.length, 141);
  assert.ok(noData.every((stop) => stop.arrival === null && stop.departure === null));
  assert.deepEqual(
    feed.tripUpdates
      .find((update) => update.tripId === '521663')
      .stops.slice(13, 15)
      .map((stop) => [stop.sequence, stop.stopId, stop.noData]),
    [
      [14, '21271', true],
      [15, '20612', true],
    ],
  );
  assert.deepEqual(first.stops.slice(0, 2), [
    {
      sequence: 4,
      stopId: '20467',
      arrival: { delay: -78, time: 1796742822 },
      departure: { delay: -78, time: 1796742822 },
      skipped: false,
      noData: false,
    },
    {
      sequence: 5,
      stopId: '20469',
      arrival: { delay: -98, time: 1796742862 },
      departure: { delay: -98, time: 1796742862 },
      skipped: false,
      noData: false,
    },
  ]);
});

test('cancelled trips, skipped stops, effects; garbage refused', () => {
  const feed = decodeFeed(
    encodeFeed({
      tripUpdates: [
        { tripId: '1', routeId: 'T1', cancelled: true },
        {
          tripId: '2',
          routeId: 'C4',
          directionId: 1,
          startDate: '20261206',
          stops: [
            { stopId: '596', time: 1796557000, delay: -30 },
            { stopId: '597', skipped: true },
          ],
        },
      ],
      alerts: [
        {
          id: 'a',
          routeIds: ['C'],
          stopIds: ['596'],
          effect: 1,
          url: 'https://x.fr',
        },
      ],
    }),
  );
  assert.equal(feed.tripUpdates[0].cancelled, true);
  const [arrival, skipped] = feed.tripUpdates[1].stops;
  assert.deepEqual(arrival.departure, { delay: -30, time: 1796557000 });
  assert.equal(feed.tripUpdates[1].startDate, '20261206');
  assert.equal(skipped.skipped, true);
  assert.equal(feed.tripUpdates[1].directionId, 1);
  assert.deepEqual(
    [feed.alerts[0].effect, feed.alerts[0].stopIds, feed.alerts[0].url],
    [1, ['596'], 'https://x.fr'],
  );
  assert.throws(() => decodeFeed(Buffer.from('<html>Bad Gateway</html>')), { kind: 'invalid' });
  assert.throws(() => decodeFeed(Buffer.alloc(0)), { kind: 'invalid' });
});
