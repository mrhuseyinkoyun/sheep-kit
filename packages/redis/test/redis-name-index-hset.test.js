const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisNameIndexHashSet } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

/** Creates a name index whose client never contacts Redis. */
function create(t) {
  t.mock.method(console, 'log', () => {});
  const index = new RedisNameIndexHashSet({ key_prefix: 'shop', hashset_key: 'names' });
  const connect = t.mock.method(index.client, 'connect', async () => {});
  return { index, connect };
}

test('requires a hashset_key', (t) => {
  t.mock.method(console, 'log', () => {});
  assert.throws(() => new RedisNameIndexHashSet(), /hashset_key/);
  for (const hashset_key of [undefined, null, '', '  ', 1]) {
    assert.throws(() => new RedisNameIndexHashSet({ hashset_key }), TypeError);
  }
  assert.equal(new RedisNameIndexHashSet({ hashset_key: ' names ' }).hashset_key, 'names');
});

test('NormalizeName trims and uppercases', () => {
  assert.equal(RedisNameIndexHashSet.NormalizeName('  dolly Sheep '), 'DOLLY SHEEP');
  assert.equal(RedisNameIndexHashSet.NormalizeName('   '), '');
  for (const name of [undefined, null, 1, {}]) {
    assert.throws(() => RedisNameIndexHashSet.NormalizeName(name), TypeError);
  }
});

test('GetAllItems returns name -> numeric id ordered by id', async (t) => {
  const { index, connect } = create(t);
  const hGetAll = t.mock.method(index.client, 'hGetAll', async () => ({ B: '2', C: '3', A: '1' }));
  assert.deepEqual([...(await index.GetAllItems())], [['A', 1], ['B', 2], ['C', 3]]);
  assert.deepEqual(hGetAll.mock.calls[0].arguments, ['shop:names']);
  assert.equal(connect.mock.callCount(), 1);
});

test('GetItem and NameToId normalize the name and return a number or undefined', async (t) => {
  const { index } = create(t);
  const hGet = t.mock.method(index.client, 'hGet', async (key, name) => (name === 'DOLLY' ? '7' : null));
  assert.equal(await index.GetItem(' dolly '), 7);
  assert.equal(await index.NameToId('Dolly'), 7);
  assert.equal(await index.NameToId('shaun'), undefined);
  assert.deepEqual(hGet.mock.calls.map((c) => c.arguments), [
    ['shop:names', 'DOLLY'],
    ['shop:names', 'DOLLY'],
    ['shop:names', 'SHAUN'],
  ]);
});

test('GetItem returns undefined for a blank name and rejects non-strings, without contacting Redis', async (t) => {
  const { index, connect } = create(t);
  assert.equal(await index.NameToId('   '), undefined);
  await assert.rejects(index.GetItem(undefined), TypeError);
  await assert.rejects(index.NameToId(5), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('AddItems sends normalized names to one script and maps them to ids', async (t) => {
  const { index } = create(t);
  const evalMock = t.mock.method(index.client, 'eval', async () => [1, 2, 1]);
  const ids = await index.AddItems([' dolly', 'Shaun ', 'DOLLY']);
  assert.deepEqual([...ids], [['DOLLY', 1], ['SHAUN', 2]]);
  assert.equal(evalMock.mock.callCount(), 1);
  const [, options] = evalMock.mock.calls[0].arguments;
  assert.deepEqual(options, { keys: ['shop:names'], arguments: ['DOLLY', 'SHAUN', 'DOLLY'] });
});

test('AddItems adds nothing for undefined, null or [] without contacting Redis', async (t) => {
  const { index, connect } = create(t);
  for (const names of [undefined, null, []]) assert.deepEqual(await index.AddItems(names), new Map());
  assert.equal(connect.mock.callCount(), 0);
});

test('AddItems rejects bad names before contacting Redis', async (t) => {
  const { index, connect } = create(t);
  await assert.rejects(index.AddItems('dolly'), /must be an array/);
  await assert.rejects(index.AddItems(['dolly', '  ']), /must not be blank/);
  await assert.rejects(index.AddItems(['dolly', null]), TypeError);
  await assert.rejects(index.AddItems([1]), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('Length returns the HLEN of the prefixed hash', async (t) => {
  const { index } = create(t);
  const hLen = t.mock.method(index.client, 'hLen', async () => 3);
  assert.equal(await index.Length(), 3);
  assert.deepEqual(hLen.mock.calls[0].arguments, ['shop:names']);
});

test('DeleteAll counts and deletes the prefixed hash in one transaction', async (t) => {
  const { index } = create(t);
  const calls = [];
  const multi = {
    hLen: (...args) => (calls.push(['hLen', ...args]), multi),
    del: (...args) => (calls.push(['del', ...args]), multi),
    exec: async () => [3, 1],
  };
  t.mock.method(index.client, 'multi', () => multi);
  assert.equal(await index.DeleteAll(), 3);
  assert.deepEqual(calls, [['hLen', 'shop:names'], ['del', 'shop:names']]);
});

test('has no methods to delete or change single items', () => {
  for (const method of ['DeleteItems', 'DeleteItem', 'SetItems', 'SetItem']) {
    assert.equal(typeof RedisNameIndexHashSet.prototype[method], 'undefined');
  }
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  let index;

  before(async () => {
    index = await new RedisNameIndexHashSet({ url: redisUrl, key_prefix: prefix, hashset_key: 'names' }).connect();
  });
  afterEach(async () => {
    await index.client.del(`${prefix}:names`);
  });
  after(async () => {
    if (index) await index.close();
  });

  test('gives new names the next ids and keeps existing ids', async () => {
    assert.deepEqual([...(await index.AddItems(['dolly', ' Shaun ']))], [['DOLLY', 1], ['SHAUN', 2]]);
    assert.deepEqual(
      [...(await index.AddItems(['timmy', 'DOLLY', 'timmy', 'bitzer']))],
      [['TIMMY', 3], ['DOLLY', 1], ['BITZER', 4]],
    );
    assert.equal(await index.Length(), 4);
    assert.deepEqual(
      [...(await index.GetAllItems())],
      [['DOLLY', 1], ['SHAUN', 2], ['TIMMY', 3], ['BITZER', 4]],
    );
    assert.equal(await index.NameToId('  timmy'), 3);
    assert.equal(await index.GetItem('Bitzer'), 4);
    assert.equal(await index.NameToId('missing'), undefined);
  });

  test('never gives two names the same id when adding concurrently', async () => {
    const names = Array.from({ length: 50 }, (_, i) => `name${i}`);
    await Promise.all(names.map((name) => index.AddItems([name])));
    const ids = [...(await index.GetAllItems()).values()];
    assert.deepEqual(ids, Array.from({ length: 50 }, (_, i) => i + 1));
  });

  test('DeleteAll removes every name and restarts ids from 1', async () => {
    await index.AddItems(['a', 'b']);
    assert.equal(await index.DeleteAll(), 2);
    assert.equal(await index.client.exists(`${prefix}:names`), 0);
    assert.deepEqual([...(await index.AddItems(['c']))], [['C', 1]]);
  });

  test('handles a missing hash', async () => {
    assert.deepEqual(await index.GetAllItems(), new Map());
    assert.equal(await index.Length(), 0);
    assert.equal(await index.NameToId('a'), undefined);
    assert.equal(await index.DeleteAll(), 0);
  });
});
