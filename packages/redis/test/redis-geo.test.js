const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisGeo } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

/** Creates a geo set whose client never contacts Redis. */
function create(t) {
  t.mock.method(console, 'log', () => {});
  const geo = new RedisGeo({ key_prefix: 'farm', geo_key: 'sheep' });
  const connect = t.mock.method(geo.client, 'connect', async () => {});
  return { geo, connect };
}

test('requires a geo_key', (t) => {
  t.mock.method(console, 'log', () => {});
  assert.throws(() => new RedisGeo(), /geo_key/);
  for (const geo_key of [undefined, null, '', '  ', 1]) {
    assert.throws(() => new RedisGeo({ geo_key }), TypeError);
  }
  assert.equal(new RedisGeo({ geo_key: ' sheep ' }).geo_key, 'sheep');
});

test('UpSert sends GEOADD to the prefixed key and reports whether the member is new', async (t) => {
  const { geo, connect } = create(t);
  const geoAdd = t.mock.method(geo.client, 'geoAdd', async () => 1);
  assert.equal(await geo.UpSert({ id: 7, lat: 39.92, lon: 32.85 }), true);
  assert.deepEqual(geoAdd.mock.calls[0].arguments, [
    'farm:sheep',
    { longitude: 32.85, latitude: 39.92, member: '7' },
  ]);
  assert.equal(connect.mock.callCount(), 1);

  geoAdd.mock.mockImplementation(async () => 0);
  assert.equal(await geo.UpSert({ id: '7', lat: 40, lon: 33 }), false);
});

test('UpSert rejects bad points before contacting Redis', async (t) => {
  const { geo, connect } = create(t);
  for (const point of [undefined, null, 'a']) {
    await assert.rejects(geo.UpSert(point), /point must be an object/);
  }
  await assert.rejects(geo.UpSert({ lat: 1, lon: 1 }), /id is required/);
  await assert.rejects(geo.UpSert({ id: null, lat: 1, lon: 1 }), TypeError);
  for (const lat of [undefined, '1', NaN, Infinity, 85.06, -85.06]) {
    await assert.rejects(geo.UpSert({ id: 'a', lat, lon: 1 }), RangeError);
  }
  for (const lon of [undefined, '1', NaN, 180.1, -180.1]) {
    await assert.rejects(geo.UpSert({ id: 'a', lat: 1, lon }), RangeError);
  }
  assert.equal(connect.mock.callCount(), 0);
});

test('UpSert accepts the edges of the valid range', async (t) => {
  const { geo } = create(t);
  t.mock.method(geo.client, 'geoAdd', async () => 1);
  await geo.UpSert({ id: 0, lat: 85.05112878, lon: 180 });
  await geo.UpSert({ id: 0, lat: -85.05112878, lon: -180 });
});

test('Find returns the stored location as numbers, or null', async (t) => {
  const { geo, connect } = create(t);
  // RESP2 replies carry coordinates as strings
  const geoPos = t.mock.method(geo.client, 'geoPos', async () => [{ longitude: '32.85', latitude: '39.92' }]);
  assert.deepEqual(await geo.Find(7), { id: '7', lat: 39.92, lon: 32.85 });
  assert.deepEqual(geoPos.mock.calls[0].arguments, ['farm:sheep', '7']);
  assert.equal(connect.mock.callCount(), 1);

  geoPos.mock.mockImplementation(async () => [null]);
  assert.equal(await geo.Find('missing'), null);
});

test('Find rejects a missing id before contacting Redis', async (t) => {
  const { geo, connect } = create(t);
  await assert.rejects(geo.Find(), /id is required/);
  await assert.rejects(geo.Find(null), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('Search sends GEOSEARCH nearest first and maps the results', async (t) => {
  const { geo, connect } = create(t);
  const geoSearchWith = t.mock.method(geo.client, 'geoSearchWith', async () => [
    { member: 'a', distance: '0.5', coordinates: { longitude: '32.85', latitude: '39.92' } },
    { member: 'b', distance: '12.25', coordinates: { longitude: '32.9', latitude: '39.95' } },
  ]);
  assert.deepEqual(await geo.Search(39.92, 32.85, 1000), [
    { id: 'a', distance: 0.5, lat: 39.92, lon: 32.85 },
    { id: 'b', distance: 12.25, lat: 39.95, lon: 32.9 },
  ]);
  assert.deepEqual(geoSearchWith.mock.calls[0].arguments, [
    'farm:sheep',
    { longitude: 32.85, latitude: 39.92 },
    { radius: 1000, unit: 'm' },
    ['WITHDIST', 'WITHCOORD'],
    { SORT: 'ASC' },
  ]);
  assert.equal(connect.mock.callCount(), 1);
});

test('Search passes count and unit', async (t) => {
  const { geo } = create(t);
  const geoSearchWith = t.mock.method(geo.client, 'geoSearchWith', async () => []);
  assert.deepEqual(await geo.Search(1, 2, 5, 3, 'km'), []);
  const [, , by, , options] = geoSearchWith.mock.calls[0].arguments;
  assert.deepEqual(by, { radius: 5, unit: 'km' });
  assert.deepEqual(options, { SORT: 'ASC', COUNT: 3 });
});

test('Search rejects bad arguments before contacting Redis', async (t) => {
  const { geo, connect } = create(t);
  await assert.rejects(geo.Search(90, 0, 1), /lat must be/);
  await assert.rejects(geo.Search(0, 181, 1), /lon must be/);
  for (const radius of [undefined, 0, -1, NaN, '1']) {
    await assert.rejects(geo.Search(0, 0, radius), /radius must be/);
  }
  for (const count of [0, -1, 1.5, '2', null]) {
    await assert.rejects(geo.Search(0, 0, 1, count), /count must be/);
  }
  for (const unit of ['M', 'yd', null]) {
    await assert.rejects(geo.Search(0, 0, 1, undefined, unit), /unit must be one of/);
  }
  assert.equal(connect.mock.callCount(), 0);
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  let geo;

  before(async () => {
    geo = await new RedisGeo({ url: redisUrl, key_prefix: prefix, geo_key: 'sheep' }).connect();
  });
  afterEach(async () => {
    await geo.client.del(`${prefix}:sheep`);
  });
  after(async () => {
    if (geo) await geo.close();
  });

  // Redis stores locations as 52-bit geohashes, so they come back slightly changed
  const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} ≈ ${expected}`);

  test('adds, updates and finds members', async () => {
    assert.equal(await geo.UpSert({ id: 'dolly', lat: 39.92, lon: 32.85 }), true);
    assert.equal(await geo.UpSert({ id: 'dolly', lat: 41.01, lon: 28.97 }), false);
    const found = await geo.Find('dolly');
    assert.equal(found.id, 'dolly');
    near(found.lat, 41.01);
    near(found.lon, 28.97);
    assert.equal(await geo.Find('missing'), null);
  });

  test('searches nearest first, with count and unit', async () => {
    // Ankara, about 1.1 km and 11 km north of it, and Istanbul
    await geo.UpSert({ id: 'far', lat: 40.02, lon: 32.85 });
    await geo.UpSert({ id: 'here', lat: 39.92, lon: 32.85 });
    await geo.UpSert({ id: 'near', lat: 39.93, lon: 32.85 });
    await geo.UpSert({ id: 'istanbul', lat: 41.01, lon: 28.97 });

    const results = await geo.Search(39.92, 32.85, 20, undefined, 'km');
    assert.deepEqual(results.map((r) => r.id), ['here', 'near', 'far']);
    assert.ok(results[0].distance < 0.01);
    assert.ok(results[1].distance > 1 && results[1].distance < 1.2);
    near(results[1].lat, 39.93);
    near(results[1].lon, 32.85);

    assert.deepEqual((await geo.Search(39.92, 32.85, 20, 2, 'km')).map((r) => r.id), ['here', 'near']);
    const meters = await geo.Search(39.92, 32.85, 2000);
    assert.deepEqual(meters.map((r) => r.id), ['here', 'near']);
    assert.ok(meters[1].distance > 1000 && meters[1].distance < 1200);
  });

  test('handles a missing geo set', async () => {
    assert.equal(await geo.Find('a'), null);
    assert.deepEqual(await geo.Search(0, 0, 100), []);
  });
});
