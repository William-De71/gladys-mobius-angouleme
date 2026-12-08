import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import {
  createMobiusClient,
  fingerprint,
  USER_AGENT,
  GTFS_URL,
  TRIP_UPDATES_URL,
} from '../src/mobius-api.js';
import {
  fakeMobius,
  GTFS_ZIP,
  GTFS_LAST_MODIFIED,
  makeZip,
  GTFS_URL as TEST_GTFS_URL,
  TRIP_UPDATES_URL as TEST_TRIP_UPDATES_URL,
} from './helpers/fixtures.js';

const urls = {
  gtfsUrl: TEST_GTFS_URL,
  tripUpdatesUrl: TEST_TRIP_UPDATES_URL,
};

test('the official feeds of Möbius by default', () => {
  // The stable link of data.gouv.fr for the timetable, the proxy of
  // transport.data.gouv.fr for the trip updates (Mecatran).
  assert.equal(
    GTFS_URL,
    'https://www.data.gouv.fr/api/1/datasets/r/021fd4a3-ba9a-4d78-aa65-71d4d289f389',
  );
  assert.equal(TRIP_UPDATES_URL, 'https://proxy.transport.data.gouv.fr/resource/mobius-angouleme');
  assert.match(USER_AGENT, /^gladys-mobius-angouleme\//);
});

test('the timetable, then null on a 304 to If-Modified-Since; the feed decoded', async () => {
  const fetch = fakeMobius();
  const api = createMobiusClient({ fetch, ...urls });
  const answer = await api.gtfs();
  // The version is the Last-Modified of the platform.
  assert.equal(answer.version, GTFS_LAST_MODIFIED);
  assert.equal(answer.zip.length, GTFS_ZIP.length);
  assert.equal(fetch.calls[0].headers['if-modified-since'], undefined);
  // Unchanged: a 304, nothing downloaded.
  assert.equal(await api.gtfs(GTFS_LAST_MODIFIED), null);
  assert.equal(fetch.calls[1].headers['if-modified-since'], GTFS_LAST_MODIFIED);
  // A new zip, a new Last-Modified: read again.
  fetch.state.zip = makeZip({ 'agency.txt': 'agency_id\n1\n' });
  fetch.state.lastModified = 'Sat, 05 Dec 2026 18:30:00 GMT';
  const changed = await api.gtfs(GTFS_LAST_MODIFIED);
  assert.equal(changed.version, 'Sat, 05 Dec 2026 18:30:00 GMT');
  assert.equal((await api.tripUpdates()).tripUpdates.length, 50);
  assert.deepEqual(api.requests.byEndpoint, { gtfs: 3, trip_updates: 1 });
  assert.equal(api.requests.notModified, 1);
  assert.deepEqual(
    fetch.calls.map((call) => call.path),
    [TEST_GTFS_URL, TEST_GTFS_URL, TEST_GTFS_URL, TEST_TRIP_UPDATES_URL],
  );
  assert.ok(fetch.calls.every((call) => call.headers['user-agent'] === USER_AGENT));
});

test('a server without Last-Modified: the SHA-1, compared after download', async () => {
  const fetch = fakeMobius();
  fetch.state.lastModified = '';
  const api = createMobiusClient({ fetch, ...urls });
  const answer = await api.gtfs();
  const sha1 = createHash('sha1').update(GTFS_ZIP).digest('hex');
  assert.equal(answer.version, sha1);
  assert.equal(fingerprint(GTFS_ZIP), sha1);
  // A SHA-1 is no date: no If-Modified-Since, the zip compared once received.
  assert.equal(await api.gtfs(sha1), null);
  assert.equal(fetch.calls[1].headers['if-modified-since'], undefined);
  assert.equal(api.requests.notModified, 1);
  fetch.state.zip = makeZip({ 'agency.txt': 'agency_id\n1\n' });
  assert.notEqual((await api.gtfs(sha1)).version, sha1);
});

test('errors: unreachable, busy, invalid', async () => {
  const fetch = fakeMobius();
  const api = createMobiusClient({ fetch, ...urls });
  fetch.state.fail = 'network';
  await assert.rejects(api.tripUpdates(), { kind: 'unreachable', message: 'ECONNREFUSED' });
  fetch.state.fail = 503;
  await assert.rejects(api.tripUpdates(), { kind: 'busy', status: 503 });
  fetch.state.fail = 404;
  await assert.rejects(api.gtfs(), { kind: 'invalid' });
  fetch.state.fail = null;
  fetch.state.tripUpdates = Buffer.from('<html>oops</html>');
  await assert.rejects(api.tripUpdates(), { kind: 'invalid' });
  assert.equal(api.requests.failed, 4);
});
