import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  zipEntries,
  readEntry,
  splitCsvLine,
  eachRow,
  gtfsSeconds,
  serviceDates,
  readGtfs,
  cleanName,
} from '../src/gtfs.js';
import { GTFS_ZIP, makeZip, gtfsFiles } from './helpers/fixtures.js';

test('a zip, deflated or stored, read through its central directory', async () => {
  for (const store of [false, true]) {
    const zip = makeZip({ 'a.txt': 'héllo', 'dir/b.txt': 'b' }, { store });
    const entries = zipEntries(zip);
    assert.deepEqual([...entries.keys()], ['a.txt', 'b.txt']);
    assert.equal((await readEntry(zip, entries, 'a.txt')).toString('utf8'), 'héllo');
    assert.equal(await readEntry(zip, entries, 'none.txt'), null);
  }
  assert.throws(() => zipEntries(Buffer.from('not a zip at all, not at all')), {
    kind: 'invalid',
  });
});

test('CSV: quotes, CRLF, a byte order mark', () => {
  assert.deepEqual(splitCsvLine('a,"b, c",d'), ['a', 'b, c', 'd']);
  assert.deepEqual(splitCsvLine('"say ""hi""",x'), ['say "hi"', 'x']);
  const rows = [];
  eachRow(Buffer.from('﻿id,name\r\n1,"Gare, Angoulême"\r\n\r\n2,GARE\r\n'), (row, column) =>
    rows.push([row[column('id')], row[column('name')]]),
  );
  assert.deepEqual(rows, [
    ['1', 'Gare, Angoulême'],
    ['2', 'GARE'],
  ]);
  eachRow(null, () => assert.fail('no row'));
});

test('GTFS times beyond midnight; the dates of the services', () => {
  assert.equal(gtfsSeconds('06:43:00'), 6 * 3600 + 43 * 60);
  assert.equal(gtfsSeconds('25:10:30'), 25 * 3600 + 10 * 60 + 30);
  assert.equal(gtfsSeconds('soon'), null);
  const calendar = Buffer.from(
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'WEEK,1,1,1,1,1,0,0,20261001,20261231\n',
  );
  const dates = Buffer.from(
    'service_id,date,exception_type\nWEEK,20261028,2\nSUN,20261101,1\nOLD,20250101,1\n',
  );
  assert.deepEqual(Object.fromEntries(serviceDates(calendar, dates, '20261026', '20261102')), {
    WEEK: ['20261026', '20261027', '20261029', '20261030', '20261102'],
    SUN: ['20261101'],
  });
});

test('names as written, spaces tidied', () => {
  assert.equal(cleanName('  Angoulême  Gare SNCF '), 'Angoulême Gare SNCF');
  assert.equal(cleanName("Isle d'Esp. CCI Campus Nord"), "Isle d'Esp. CCI Campus Nord");
  assert.equal(cleanName(undefined), '');
});

test('the GTFS of Möbius: reference data, then the departures of some platforms', async () => {
  const reference = await readGtfs(GTFS_ZIP);
  // The routes that run, with the order of the network (route_sort_order);
  // the route ids are numbers that differ from the names ("174" is the line
  // A, "176" the line 1). The TAD lines (on demand only) are no lines.
  assert.deepEqual(
    reference.routes.map((route) => [route.id, route.shortName, route.type, route.sortOrder]),
    [
      ['174', 'A', 3, 10],
      ['175', 'B', 3, 20],
      ['176', '1', 3, 30],
      ['178', '2', 3, 40],
      ['179', '3', 3, 50],
      ['180', '4', 3, 60],
      ['181', '5', 3, 70],
      ['182', '6', 3, 80],
      ['184', '7', 3, 90],
      ['200', '8', 3, 100],
      ['186', '10', 3, 120],
      ['231', 'N1', 3, 127],
    ],
  );
  assert.ok(!reference.routes.some((route) => route.shortName.startsWith('TAD')));
  // The platforms only: the stations (location_type 1, "10654" for
  // Franquin) are skipped.
  assert.equal(reference.stops.length, 712);
  assert.equal(reference.timetable, null);
  assert.ok(!reference.stops.some((stop) => stop.id === '10654'));
  assert.deepEqual(
    reference.stops.filter((stop) => stop.name === 'Franquin').map((stop) => stop.id),
    ['21339', '21340'],
  );
  // The names as Möbius writes them, accents and abbreviations included.
  assert.ok(reference.stops.some((stop) => stop.name === 'Angoulême Gare SNCF'));
  assert.ok(reference.stops.some((stop) => stop.name === 'Soyaux L.P. Grégoire'));
  assert.ok(reference.stops.some((stop) => stop.name === "Isle d'Esp. CCI Campus Nord"));
  // Angoulême Gare SNCF: the lines of each platform; the line 8 at a
  // platform of its own.
  const lines = (id) => [...reference.linesByStop[id]].sort();
  assert.deepEqual(lines('20119'), ['174', '178', '180', '181', '182', '186']);
  assert.deepEqual(lines('20120'), ['174', '178', '181', '182', '200']);
  assert.deepEqual(lines('23528'), ['200']);
  const ids = ['21339', '21340'];
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(ids),
    from: '20261208',
    to: '20261209',
  });
  assert.equal(timetable.rows.length, 61);
  assert.deepEqual(
    ids.map((id) => timetable.rows.filter((row) => row[1] === id).length),
    [34, 27],
  );
  // calendar.txt and calendar_dates.txt: the school weeks (3: Monday to
  // Friday) and the Tuesdays (5).
  assert.deepEqual(timetable.services, { 3: ['20261208', '20261209'], 5: ['20261208'] });
  // The destination: the name of the last stop; the N1 sends no headsign.
  assert.deepEqual(timetable.trips['522848'], ['174', '3', 'Ruelle Cité Scolaire', 0]);
  assert.deepEqual(timetable.trips['523719'], ['231', '3', 'Alpha', 0]);
  for (const [tripId, stopId, seconds] of timetable.rows) {
    assert.ok(ids.includes(stopId));
    assert.ok(seconds >= 5 * 3600 && seconds <= 18 * 3600, `${tripId} ${seconds}`);
    const trip = timetable.trips[tripId];
    assert.ok(timetable.services[trip[1]].length > 0, tripId);
  }
  // A terminus is an arrival, never a departure: the last stop of a trip
  // (its highest stop_sequence).
  const files = gtfsFiles();
  const rows = files['stop_times.txt']
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  const tripId = '522848';
  const last = rows
    .filter((row) => row[0] === tripId)
    .sort((a, b) => Number(b[4]) - Number(a[4]))[0];
  const { timetable: end } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set([last[3]]),
    from: '20261207',
    to: '20261214',
  });
  assert.ok(!end.rows.some(([id]) => id === last[0]));
});

test('a trip ending at another platform of the stop: an arrival there', async () => {
  // At Angoulême Gare SNCF, the 2 (520637) calls at 20119 then ends at
  // 23513, the 8 (523545) calls at 20120 then ends at 23528: both arrive,
  // neither leaves "towards Angoulême Gare SNCF".
  const ids = ['20119', '20120', '23513', '23528'];
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(ids),
    from: '20261208',
    to: '20261208',
  });
  assert.ok(timetable.rows.length > 0);
  for (const tripId of ['520637', '523545']) {
    assert.ok(!timetable.rows.some(([id]) => id === tripId), tripId);
  }
  // Another trip through the station still leaves from it.
  assert.ok(timetable.rows.some(([id, stopId]) => id === '522897' && stopId === '20120'));
});

test('a loop leaves from its first stop; the end of a trip under one name arrives', async () => {
  const files = {
    'routes.txt': 'route_id,route_short_name,route_type\nR,9,3\n',
    'stops.txt':
      'stop_id,stop_name,stop_lat,stop_lon\n' +
      'A1,Alpha,45.65,0.16\nA2,Alpha,45.6501,0.1601\nB,Bravo,45.66,0.17\nX,Xray,45.67,0.18\n',
    'trips.txt': 'route_id,service_id,trip_id,trip_headsign\nR,W,loop,\nR,W,end,\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'W,1,1,1,1,1,1,1,20261201,20261231\n',
    'stop_times.txt':
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type\n' +
      // A -> B -> A: a loop, it leaves from A.
      'loop,08:00:00,08:00:00,A1,1,0\nloop,08:10:00,08:10:00,B,2,0\nloop,08:20:00,08:20:00,A1,3,0\n' +
      // X -> A (platform 1) -> A (platform 2): it ends at A.
      'end,09:00:00,09:00:00,X,1,0\nend,09:10:00,09:10:00,A1,2,0\nend,09:12:00,09:12:00,A2,3,0\n',
  };
  const { timetable } = await readGtfs(makeZip(files), {
    stopIds: new Set(['A1', 'A2']),
    from: '20261208',
    to: '20261208',
  });
  assert.deepEqual(
    timetable.rows.map(([tripId, stopId, seconds]) => [tripId, stopId, seconds]),
    [['loop', 'A1', 8 * 3600]],
  );
});

test('on demand (pickup_type 2): never a departure', async () => {
  // The TAD05 runs on demand only: its trip of 06:24 from Mornac AFPA
  // (platform 21759, the terminus of the line 10) has pickup_type 2.
  const trip = '1001623';
  const files = gtfsFiles();
  const booked = `${trip},06:24:00,06:24:00,21759,1,,2,2,,1`;
  assert.ok(files['stop_times.txt'].includes(booked));
  const range = { stopIds: new Set(['21759']), from: '20261209', to: '20261209' };
  const { timetable } = await readGtfs(GTFS_ZIP, range);
  assert.deepEqual(timetable.rows, []);
  // The same call turned regular by hand: a departure, and the TAD05 a line.
  const regular = files['stop_times.txt'].replace(
    booked,
    `${trip},06:24:00,06:24:00,21759,1,,0,0,,1`,
  );
  const zip = makeZip({ ...files, 'stop_times.txt': regular });
  const { timetable: fixed } = await readGtfs(zip, range);
  assert.ok(fixed.rows.some(([tripId]) => tripId === trip));
  assert.ok((await readGtfs(zip)).routes.some((route) => route.shortName === 'TAD05'));
});

test('a bus route of route_type 700 is a line like the others', async () => {
  // The school lines 50 to 75 and the Studibus are route_type 700 (bus
  // service): the line 10 turned one by hand.
  const files = gtfsFiles();
  const zip = makeZip({
    ...files,
    'routes.txt': files['routes.txt'].replace('186,1,10,Ligne 10,,3,', '186,1,10,Ligne 10,,700,'),
  });
  const reference = await readGtfs(zip);
  assert.deepEqual(
    reference.routes.filter((route) => route.id === '186').map((route) => route.type),
    [700],
  );
});

test('a line dropping riders on demand ("FLEX…") is left out with its own platforms', async () => {
  // None at Möbius today (its TAD lines are on demand only, so no lines): a
  // made-up line through a made-up platform.
  const files = gtfsFiles();
  const zip = makeZip({
    ...files,
    'routes.txt': `${files['routes.txt'].trimEnd()}\nFLEX,1,FLEX,Flex,,3,000000,FFFFFF,999\n`,
    'trips.txt': `${files['trips.txt'].trimEnd()}\nFLEX,5,FLEX-1,Flex,0,,,0,0\n`,
    'stops.txt': `${files['stops.txt'].trimEnd()}\nFX0,FX0,Flex zone,,45.70,0.20,,,0,,0,FX0\n`,
    'stop_times.txt': `${files['stop_times.txt'].trimEnd()}\nFLEX-1,16:30:00,16:30:00,21339,1,,0,0,,1\nFLEX-1,16:40:00,16:40:00,FX0,2,,0,0,,1\n`,
  });
  const reference = await readGtfs(zip);
  assert.ok(!reference.routes.some((route) => route.id === 'FLEX'));
  assert.ok(!reference.stops.some((stop) => stop.id === 'FX0'));
  assert.ok(reference.stops.some((stop) => stop.id === '21339'));
});

test('destinations: the last stop of the trip, whatever the headsign', async () => {
  const files = {
    'routes.txt': 'route_id,route_short_name,route_type\nR,9,3\n',
    'stops.txt':
      'stop_id,stop_name,stop_lat,stop_lon\nS1,Un,48.00,0.19\nS2,Deux Sèvres,48.01,0.19\n',
    'trips.txt':
      'route_id,service_id,trip_id,trip_headsign\nR,W,t1,DEUX SEVRES\nR,W,t2,Aller\nR,W,t3,\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'W,1,1,1,1,1,1,1,20261201,20261231\n',
    'stop_times.txt':
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type\n' +
      't1,08:00:00,08:00:00,S1,1,0\nt1,08:05:00,08:05:00,S2,2,0\n' +
      't2,09:00:00,09:00:00,S1,1,\nt2,09:05:00,09:05:00,S2,2,\n' +
      't3,10:00:00,10:00:00,S1,1,2\nt3,10:05:00,10:05:00,S2,2,2\n',
  };
  const zip = makeZip(files);
  const reference = await readGtfs(zip);
  assert.deepEqual(reference.linesByStop, { S1: ['R'], S2: ['R'] });
  const { timetable } = await readGtfs(zip, {
    stopIds: new Set(['S1']),
    from: '20261203',
    to: '20261203',
  });
  assert.deepEqual(
    timetable.rows.map(([tripId]) => [tripId, timetable.trips[tripId][2]]),
    [
      ['t1', 'Deux Sèvres'],
      ['t2', 'Deux Sèvres'],
    ],
  );
  // A line on demand everywhere is no line.
  const onDemand = await readGtfs(
    makeZip({
      ...files,
      'stop_times.txt': files['stop_times.txt'].replace(/,0\n/g, ',2\n').replace(/,\n/g, ',2\n'),
    }),
  );
  assert.deepEqual(onDemand.routes, []);
});

test('a GTFS without its files is refused', async () => {
  await assert.rejects(readGtfs(makeZip({ 'agency.txt': 'agency_id\n1\n' })), {
    kind: 'invalid',
  });
});
