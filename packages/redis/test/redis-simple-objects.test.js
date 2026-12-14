const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisSimpleObjects } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

test('logs its own class name', (t) => {
  const log = t.mock.method(console, 'log', () => {});
  new RedisSimpleObjects({ url: 'redis://passed:6379' });
  assert.match(log.mock.calls[0].arguments[0], /^RedisSimpleObjects: using passed url/);
});

test('WriteSimpleObject sends the prefixed key, plain text and ttl', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisSimpleObjects({ key_prefix: 'shop' });
  t.mock.method(store.client, 'connect', async () => {});
  const set = t.mock.method(store.client, 'set', async () => 'OK');
  await store.WriteSimpleObject('name', 'Dolly');
  await store.WriteSimpleObject('count', 42, 60);
  await store.WriteSimpleObject('open', false);
  assert.deepEqual(set.mock.calls.map((call) => call.arguments), [
    ['shop:name', 'Dolly', { expiration: 'KEEPTTL' }],
    ['shop:count', '42', { expiration: { type: 'EX', value: 60 } }],
    ['shop:open', 'false', { expiration: 'KEEPTTL' }],
  ]);
});

test('delete methods send prefixed keys and report which existed', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisSimpleObjects({ key_prefix: 'shop' });
  t.mock.method(store.client, 'connect', async () => {});
  let keys;
  const mockReplies = (...replies) => {
    keys = [];
    const multi = { del: (key) => (keys.push(key), multi), exec: async () => replies };
    t.mock.method(store.client, 'multi', () => multi);
  };
  mockReplies(1);
  assert.equal(await store.DeleteSimpleObject('a'), true);
  assert.deepEqual(keys, ['shop:a']);
  mockReplies(0);
  assert.equal(await store.DeleteSimpleObject('missing'), false);
  mockReplies(1, 0);
  assert.deepEqual(await store.DeleteSimpleObjects(['a', 'missing']), [
    { key: 'a', deleted: true },
    { key: 'missing', deleted: false },
  ]);
  assert.deepEqual(keys, ['shop:a', 'shop:missing']);
});

test('rejects bad values before contacting Redis', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisSimpleObjects();
  const connect = t.mock.method(store.client, 'connect', async () => {});
  for (const value of [undefined, null, {}, [], NaN]) {
    await assert.rejects(store.WriteSimpleObject('key', value), TypeError);
  }
  await assert.rejects(store.WriteSimpleObject('key', 'a', 0), RangeError);
  await assert.rejects(store.WriteSimpleObjects([{ key: 'good', value: 1 }, { key: 'bad' }]), /key "bad"/);
  await assert.rejects(store.ReadSimpleObjects('name'), TypeError);
  await assert.rejects(store.DeleteSimpleObject(), TypeError);
  await assert.rejects(store.DeleteSimpleObjects('name'), TypeError);
  await assert.rejects(store.DeleteSimpleObjects(['good', null]), TypeError);
  assert.deepEqual(await store.DeleteSimpleObjects([]), []);
  await store.WriteSimpleObjects([]);
  assert.deepEqual(await store.ReadSimpleObjects([]), []);
  assert.equal(connect.mock.callCount(), 0);
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  let store;

  before(async () => {
    store = await new RedisSimpleObjects({ url: redisUrl, key_prefix: prefix }).connect();
  });
  after(async () => {
    if (!store) return;
    await store.client.del(['name', 'count', 'empty'].map((key) => `${prefix}:${key}`));
    await store.close();
  });

  test('writes plain text and reads strings back', async () => {
    await store.WriteSimpleObject('name', 'Dolly');
    assert.equal(await store.client.get(`${prefix}:name`), 'Dolly');
    assert.deepEqual(await store.ReadSimpleObject('name'), { value: 'Dolly', ttl: undefined });
    assert.deepEqual(await store.ReadSimpleObject('missing'), { value: undefined, ttl: undefined });
  });

  test('handles several keys in order and keeps the ttl', async () => {
    await store.WriteSimpleObjects([
      { key: 'count', value: 42, ttl: 60 },
      { key: 'empty', value: '' },
    ]);
    await store.WriteSimpleObject('count', 43);
    const [empty, missing, count] = await store.ReadSimpleObjects(['empty', 'missing', 'count']);
    assert.deepEqual(empty, { key: 'empty', value: '', ttl: undefined });
    assert.deepEqual(missing, { key: 'missing', value: undefined, ttl: undefined });
    assert.equal(count.value, '43');
    assert.ok(count.ttl >= 1 && count.ttl <= 60, `unexpected ttl ${count.ttl}`);
  });

  test('DeleteSimpleObject and DeleteSimpleObjects delete keys and report missing ones', async () => {
    await store.WriteSimpleObjects([
      { key: 'name', value: 'Dolly' },
      { key: 'count', value: 42 },
      { key: 'empty', value: '' },
    ]);
    assert.equal(await store.DeleteSimpleObject('name'), true);
    assert.equal(await store.DeleteSimpleObject('name'), false);
    assert.deepEqual(await store.DeleteSimpleObjects(['count', 'missing', 'empty']), [
      { key: 'count', deleted: true },
      { key: 'missing', deleted: false },
      { key: 'empty', deleted: true },
    ]);
    assert.equal((await store.ReadSimpleObject('count')).value, undefined);
  });
});
