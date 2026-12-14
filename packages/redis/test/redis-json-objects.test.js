const { test, describe, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisJsonObjects } = require('@sheep-kit/redis');

const originalUrl = process.env.REDIS_URL;

beforeEach(() => {
  delete process.env.REDIS_URL;
});
afterEach(() => {
  if (originalUrl === undefined) delete process.env.REDIS_URL;
  else process.env.REDIS_URL = originalUrl;
});

/** Creates an instance and returns the host it will connect to and its logs. */
function create(t, options) {
  const log = t.mock.method(console, 'log', () => {});
  const warn = t.mock.method(console, 'warn', () => {});
  const { client } = new RedisJsonObjects(options);
  const text = (mock) => mock.mock.calls.map((call) => call.arguments.join(' ')).join('\n');
  return { host: client.options.socket.host, log: text(log), warn: text(warn) };
}

test('prefers the passed url', (t) => {
  process.env.REDIS_URL = 'redis://from-env:6379';
  const { host, log } = create(t, { url: 'redis://passed:6379' });
  assert.equal(host, 'passed');
  assert.match(log, /using passed url/);
});

test('uses REDIS_URL when no url is passed', (t) => {
  process.env.REDIS_URL = 'rediss://from-env:6379';
  const { host, log } = create(t);
  assert.equal(host, 'from-env');
  assert.match(log, /using REDIS_URL/);
});

test('uses localhost when nothing is set', (t) => {
  const { host, log, warn } = create(t);
  assert.equal(host, 'localhost');
  assert.match(log, /using localhost url/);
  assert.equal(warn, '');
});

test('skips invalid urls with a warning', (t) => {
  process.env.REDIS_URL = 'http://from-env';
  const { host, warn } = create(t, { url: 'not a url' });
  assert.equal(host, 'localhost');
  assert.match(warn, /ignoring passed url/);
  assert.match(warn, /ignoring REDIS_URL/);
});

test('does not log the password', (t) => {
  const { log } = create(t, { url: 'redis://user:secret@passed:6379' });
  assert.doesNotMatch(log, /secret/);
});

test('trims urls', (t) => {
  assert.equal(create(t, { url: '  redis://passed:6379\n' }).host, 'passed');
  process.env.REDIS_URL = ' redis://from-env:6379\n';
  assert.equal(create(t, { url: '   ' }).host, 'from-env');
});

test('trims key_prefix and makes it end with ":"', (t) => {
  t.mock.method(console, 'log', () => {});
  const prefixOf = (key_prefix) => new RedisJsonObjects({ key_prefix }).key_prefix;
  assert.equal(prefixOf(undefined), '');
  assert.equal(prefixOf(''), '');
  assert.equal(prefixOf('   '), '');
  assert.equal(prefixOf(' shop '), 'shop:');
  assert.equal(prefixOf('shop:'), 'shop:');
});

test('WriteJsonObject sends the prefixed key, JSON and ttl', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisJsonObjects({ key_prefix: 'shop' });
  t.mock.method(store.client, 'connect', async () => {});
  const set = t.mock.method(store.client, 'set', async () => 'OK');
  await store.WriteJsonObject('user:1', { name: 'Dolly' });
  await store.WriteJsonObject('user:1', { name: 'Dolly' }, 60);
  assert.deepEqual(set.mock.calls.map((call) => call.arguments), [
    ['shop:user:1', '{"name":"Dolly"}', { expiration: 'KEEPTTL' }],
    ['shop:user:1', '{"name":"Dolly"}', { expiration: { type: 'EX', value: 60 } }],
  ]);
});

test('WriteJsonObject rejects bad values before contacting Redis', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisJsonObjects();
  const connect = t.mock.method(store.client, 'connect', async () => {});
  const set = t.mock.method(store.client, 'set', async () => 'OK');
  await assert.rejects(store.WriteJsonObject('key', undefined), TypeError);
  for (const ttl of [0, -1, 1.5, '60']) {
    await assert.rejects(store.WriteJsonObject('key', {}, ttl), RangeError);
  }
  assert.equal(set.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('ReadJsonObject reads the prefixed key and returns object and ttl', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisJsonObjects({ key_prefix: 'shop' });
  t.mock.method(store.client, 'connect', async () => {});
  const read = async (...replies) => {
    const keys = [];
    const multi = {
      get: (key) => (keys.push(key), multi),
      pTTL: (key) => (keys.push(key), multi),
      exec: async () => replies,
    };
    t.mock.method(store.client, 'multi', () => multi);
    const result = await store.ReadJsonObject('user:1');
    assert.deepEqual(keys, ['shop:user:1', 'shop:user:1']);
    return result;
  };
  assert.deepEqual(await read('{"name":"Dolly"}', 59001), { object: { name: 'Dolly' }, ttl: 60 });
  assert.deepEqual(await read('{"name":"Dolly"}', -1), { object: { name: 'Dolly' }, ttl: undefined });
  assert.deepEqual(await read(null, -2), { object: undefined, ttl: undefined });
});

test('delete methods send prefixed keys and report which existed', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisJsonObjects({ key_prefix: 'shop' });
  t.mock.method(store.client, 'connect', async () => {});
  let keys;
  const mockReplies = (...replies) => {
    keys = [];
    const multi = { del: (key) => (keys.push(key), multi), exec: async () => replies };
    t.mock.method(store.client, 'multi', () => multi);
  };
  mockReplies(1);
  assert.equal(await store.DeleteJsonObject('a'), true);
  assert.deepEqual(keys, ['shop:a']);
  mockReplies(0);
  assert.equal(await store.DeleteJsonObject('missing'), false);
  mockReplies(1, 0);
  assert.deepEqual(await store.DeleteJsonObjects(['a', 'missing']), [
    { key: 'a', deleted: true },
    { key: 'missing', deleted: false },
  ]);
  assert.deepEqual(keys, ['shop:a', 'shop:missing']);
});

test('batch methods reject bad input and skip Redis when there is nothing to do', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisJsonObjects();
  const connect = t.mock.method(store.client, 'connect', async () => {});
  const multi = t.mock.method(store.client, 'multi', () => assert.fail('contacted Redis'));
  const good = { key: 'good', object: {} };
  await assert.rejects(store.WriteJsonObjects([good, { key: 'bad' }]), /key "bad"/);
  await assert.rejects(store.WriteJsonObjects([good, { key: 'bad', object: {}, ttl: 0 }]), RangeError);
  await assert.rejects(store.ReadJsonObjects('user'), TypeError);
  await assert.rejects(store.DeleteJsonObject(), TypeError);
  await assert.rejects(store.DeleteJsonObjects(), TypeError);
  await assert.rejects(store.DeleteJsonObjects('user'), TypeError);
  await assert.rejects(store.DeleteJsonObjects(['good', null]), TypeError);
  assert.deepEqual(await store.DeleteJsonObjects([]), []);
  await store.WriteJsonObjects([]);
  assert.deepEqual(await store.ReadJsonObjects([]), []);
  assert.equal(multi.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('a failed connection rejects the call and the next call tries again', async (t) => {
  t.mock.method(console, 'log', () => {});
  const store = new RedisJsonObjects();
  t.mock.method(store.client, 'set', async () => 'OK');
  const connect = t.mock.method(store.client, 'connect', async () => {});
  connect.mock.mockImplementationOnce(async () => {
    throw new Error('no connection');
  });
  await assert.rejects(store.WriteJsonObject('key', {}), /no connection/);
  await store.WriteJsonObject('key', {});
  assert.equal(connect.mock.callCount(), 2);
});

describe('with a real Redis', { skip: !originalUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  const key = `${prefix}:user`;
  let store;

  before(async () => {
    store = await new RedisJsonObjects({ url: originalUrl, key_prefix: prefix }).connect();
  });
  after(async () => {
    if (!store) return;
    await store.client.del([key, `${prefix}:a`, `${prefix}:b`]);
    await store.close();
  });

  test('reads and writes connect once when needed, also after close', async (t) => {
    const lazy = new RedisJsonObjects({ url: originalUrl, key_prefix: prefix });
    t.after(() => lazy.close());
    const connect = t.mock.method(lazy.client, 'connect');
    await Promise.all([lazy.WriteJsonObject('a', {}), lazy.ReadJsonObject('b'), lazy.connect()]);
    await lazy.WriteJsonObjects([{ key: 'a', object: {} }]);
    assert.equal(connect.mock.callCount(), 1);

    await lazy.close();
    assert.deepEqual((await lazy.ReadJsonObject('a')).object, {});
    assert.equal(connect.mock.callCount(), 2);
    await lazy.client.del(`${prefix}:a`);
  });

  test('WriteJsonObject adds, then updates, keeping or overriding the ttl', async () => {
    const assertStored = async (json, minTtl, maxTtl) => {
      assert.equal(await store.client.get(key), json);
      const ttl = await store.client.ttl(key);
      assert.ok(ttl >= minTtl && ttl <= maxTtl, `unexpected ttl ${ttl}`);
    };

    // New key without a ttl never expires (Redis reports -1)
    await store.WriteJsonObject('user', { name: 'Dolly' });
    await assertStored('{"name":"Dolly"}', -1, -1);

    await store.WriteJsonObject('user', { name: 'Shaun' }, 60);
    await assertStored('{"name":"Shaun"}', 1, 60);

    // No ttl: the value changes, the remaining ttl stays
    await store.WriteJsonObject('user', { name: 'Timmy' });
    await assertStored('{"name":"Timmy"}', 1, 60);

    await store.WriteJsonObject('user', { name: 'Shirley' }, 600);
    await assertStored('{"name":"Shirley"}', 61, 600);
  });

  test('ReadJsonObject returns the object and its remaining ttl', async () => {
    await store.client.del(key);
    assert.deepEqual(await store.ReadJsonObject('user'), { object: undefined, ttl: undefined });

    await store.WriteJsonObject('user', { name: 'Dolly' });
    assert.deepEqual(await store.ReadJsonObject('user'), { object: { name: 'Dolly' }, ttl: undefined });

    await store.WriteJsonObject('user', { name: 'Dolly' }, 60);
    const { object, ttl } = await store.ReadJsonObject('user');
    assert.deepEqual(object, { name: 'Dolly' });
    assert.ok(ttl >= 1 && ttl <= 60, `unexpected ttl ${ttl}`);
  });

  test('WriteJsonObjects and ReadJsonObjects handle several keys in order', async () => {
    await store.WriteJsonObjects([
      { key: 'a', object: { name: 'Dolly' }, ttl: 60 },
      { key: 'b', object: { name: 'Shaun' } },
    ]);
    const [b, missing, a] = await store.ReadJsonObjects(['b', 'missing', 'a']);
    assert.deepEqual(b, { key: 'b', object: { name: 'Shaun' }, ttl: undefined });
    assert.deepEqual(missing, { key: 'missing', object: undefined, ttl: undefined });
    assert.deepEqual(a.object, { name: 'Dolly' });
    assert.ok(a.ttl >= 1 && a.ttl <= 60, `unexpected ttl ${a.ttl}`);

    // Without a ttl, an existing key keeps its remaining ttl
    await store.WriteJsonObjects([{ key: 'a', object: { name: 'Timmy' } }]);
    const [updated] = await store.ReadJsonObjects(['a']);
    assert.deepEqual(updated.object, { name: 'Timmy' });
    assert.ok(updated.ttl >= 1 && updated.ttl <= 60, `unexpected ttl ${updated.ttl}`);
  });

  test('DeleteJsonObject and DeleteJsonObjects delete keys and report missing ones', async () => {
    await store.WriteJsonObjects([
      { key: 'user', object: {} },
      { key: 'a', object: {} },
      { key: 'b', object: {} },
    ]);
    assert.equal(await store.DeleteJsonObject('user'), true);
    assert.equal(await store.DeleteJsonObject('user'), false);

    // An invalid key means nothing is deleted
    await assert.rejects(store.DeleteJsonObjects(['a', undefined]), TypeError);
    assert.deepEqual(await store.DeleteJsonObjects(['a', 'missing', 'b']), [
      { key: 'a', deleted: true },
      { key: 'missing', deleted: false },
      { key: 'b', deleted: true },
    ]);
    assert.equal((await store.ReadJsonObject('a')).object, undefined);
  });
});
