const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisHashSet } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

/** Creates a hash set whose client never contacts Redis. */
function create(t) {
  t.mock.method(console, 'log', () => {});
  const hset = new RedisHashSet({ key_prefix: 'shop', hashset_key: 'users' });
  const connect = t.mock.method(hset.client, 'connect', async () => {});
  return { hset, connect };
}

test('requires a hashset_key', (t) => {
  t.mock.method(console, 'log', () => {});
  assert.throws(() => new RedisHashSet(), /hashset_key/);
  for (const hashset_key of [undefined, null, '', '  ', 1]) {
    assert.throws(() => new RedisHashSet({ hashset_key }), TypeError);
  }
  assert.equal(new RedisHashSet({ hashset_key: ' users ' }).hashset_key, 'users');
});

test('GetAllItems parses every value of the prefixed hash', async (t) => {
  const { hset, connect } = create(t);
  const hGetAll = t.mock.method(hset.client, 'hGetAll', async () => ({ a: '{"id":1}', b: 'null' }));
  assert.deepEqual(await hset.GetAllItems(), new Map([['a', { id: 1 }], ['b', null]]));
  assert.deepEqual(hGetAll.mock.calls[0].arguments, ['shop:users']);
  assert.equal(connect.mock.callCount(), 1);
});

test('GetAllItems returns an empty Map for a missing hash', async (t) => {
  const { hset } = create(t);
  t.mock.method(hset.client, 'hGetAll', async () => ({}));
  assert.deepEqual(await hset.GetAllItems(), new Map());
});

test('Length returns the HLEN of the prefixed hash', async (t) => {
  const { hset, connect } = create(t);
  const hLen = t.mock.method(hset.client, 'hLen', async () => 3);
  assert.equal(await hset.Length(), 3);
  assert.deepEqual(hLen.mock.calls[0].arguments, ['shop:users']);
  assert.equal(connect.mock.callCount(), 1);
});

test('GetItems maps found hskeys to objects and missing ones to undefined', async (t) => {
  const { hset } = create(t);
  const hmGet = t.mock.method(hset.client, 'hmGet', async () => ['{"id":1}', null, 'null']);
  const items = await hset.GetItems(['a', 'missing', 'b']);
  assert.deepEqual([...items], [['a', { id: 1 }], ['missing', undefined], ['b', null]]);
  assert.deepEqual(hmGet.mock.calls[0].arguments, ['shop:users', ['a', 'missing', 'b']]);
});

test('GetItems returns an empty Map for undefined, null or [] without contacting Redis', async (t) => {
  const { hset, connect } = create(t);
  for (const hskeys of [undefined, null, []]) assert.deepEqual(await hset.GetItems(hskeys), new Map());
  assert.equal(connect.mock.callCount(), 0);
});

test('GetItems rejects bad hskeys before contacting Redis', async (t) => {
  const { hset, connect } = create(t);
  await assert.rejects(hset.GetItems('a'), /must be an array/);
  await assert.rejects(hset.GetItems(['a', undefined]), /hskey is required/);
  await assert.rejects(hset.GetItems([null]), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('SetItems sends every hsvalue as JSON in one HSET', async (t) => {
  const { hset } = create(t);
  const hSet = t.mock.method(hset.client, 'hSet', async () => 2);
  const added = await hset.SetItems(new Map([['a', { id: 1 }], ['b', null]]));
  assert.equal(added, 2);
  assert.equal(hSet.mock.callCount(), 1);
  assert.deepEqual(hSet.mock.calls[0].arguments, ['shop:users', new Map([['a', '{"id":1}'], ['b', 'null']])]);
});

test('SetItems writes nothing for undefined, null or an empty Map', async (t) => {
  const { hset, connect } = create(t);
  for (const items of [undefined, null, new Map()]) assert.equal(await hset.SetItems(items), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('SetItems rejects bad input before contacting Redis', async (t) => {
  const { hset, connect } = create(t);
  await assert.rejects(hset.SetItems({ a: 1 }), /must be a Map/);
  await assert.rejects(hset.SetItems(new Map([[undefined, 1]])), /hskey is required/);
  await assert.rejects(hset.SetItems(new Map([['a', 1], ['b', undefined]])), /hskey "b"/);
  await assert.rejects(hset.SetItems(new Map([['a', () => {}]])), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('DeleteItems deletes every hskey in one HDEL', async (t) => {
  const { hset } = create(t);
  const hDel = t.mock.method(hset.client, 'hDel', async () => 1);
  assert.equal(await hset.DeleteItems(['a', 'missing']), 1);
  assert.equal(hDel.mock.callCount(), 1);
  assert.deepEqual(hDel.mock.calls[0].arguments, ['shop:users', ['a', 'missing']]);
});

test('DeleteItems deletes nothing for undefined, null or [] without contacting Redis', async (t) => {
  const { hset, connect } = create(t);
  for (const hskeys of [undefined, null, []]) assert.equal(await hset.DeleteItems(hskeys), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('DeleteItems rejects bad hskeys before contacting Redis', async (t) => {
  const { hset, connect } = create(t);
  await assert.rejects(hset.DeleteItems('a'), /must be an array/);
  await assert.rejects(hset.DeleteItems(['a', undefined]), /hskey is required/);
  await assert.rejects(hset.DeleteItems([null]), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('DeleteAll counts and deletes the prefixed hash in one transaction', async (t) => {
  const { hset, connect } = create(t);
  const calls = [];
  const multi = {
    hLen: (...args) => (calls.push(['hLen', ...args]), multi),
    del: (...args) => (calls.push(['del', ...args]), multi),
    exec: async () => [3, 1],
  };
  t.mock.method(hset.client, 'multi', () => multi);
  assert.equal(await hset.DeleteAll(), 3);
  assert.deepEqual(calls, [['hLen', 'shop:users'], ['del', 'shop:users']]);
  assert.equal(connect.mock.callCount(), 1);
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  let hset;

  before(async () => {
    hset = await new RedisHashSet({ url: redisUrl, key_prefix: prefix, hashset_key: 'users' }).connect();
  });
  afterEach(async () => {
    await hset.client.del(`${prefix}:users`);
  });
  after(async () => {
    if (hset) await hset.close();
  });

  test('sets, gets and replaces items', async () => {
    assert.equal(await hset.SetItems(new Map([['a', { id: 1 }], ['b', [1, 2]]])), 2);
    assert.equal(await hset.SetItems(new Map([['a', { id: 3 }], ['c', 'text']])), 1);
    assert.equal(await hset.Length(), 3);
    assert.deepEqual(
      await hset.GetAllItems(),
      new Map([['a', { id: 3 }], ['b', [1, 2]], ['c', 'text']]),
    );
    assert.deepEqual(
      [...(await hset.GetItems(['c', 'missing', 'a']))],
      [['c', 'text'], ['missing', undefined], ['a', { id: 3 }]],
    );
  });

  test('deletes items', async () => {
    await hset.SetItems(new Map([['a', 1], ['b', 2], ['c', 3]]));
    assert.equal(await hset.DeleteItems(['a', 'missing', 'c']), 2);
    assert.deepEqual(await hset.GetAllItems(), new Map([['b', 2]]));
    assert.equal(await hset.DeleteItems(['b']), 1);
    assert.equal(await hset.client.exists(`${prefix}:users`), 0);
  });

  test('deletes the whole hash', async () => {
    await hset.SetItems(new Map([['a', 1], ['b', 2]]));
    assert.equal(await hset.DeleteAll(), 2);
    assert.equal(await hset.client.exists(`${prefix}:users`), 0);
  });

  test('handles a missing hash', async () => {
    assert.deepEqual(await hset.GetAllItems(), new Map());
    assert.equal(await hset.DeleteAll(), 0);
    assert.equal(await hset.Length(), 0);
    assert.deepEqual([...(await hset.GetItems(['a']))], [['a', undefined]]);
  });
});
