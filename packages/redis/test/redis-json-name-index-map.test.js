'use strict';
const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisJsonNameIndexMap, RedisJsonObjects } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

/**
 * Creates a map whose reads and writes never contact Redis. ReadJsonObject returns
 * stored; WriteJsonObject records each call in writes.
 */
async function create(t, options = {}) {
  // Checked with `in` so that stored: undefined means "the key does not exist"
  const stored = 'stored' in options ? options.stored : { nodes: { A: 0, B: 1 }, kpis: { Q: 0 } };
  delete options.stored;
  t.mock.method(console, 'log', () => {});
  const read = t.mock.method(RedisJsonObjects.prototype, 'ReadJsonObject', async () => ({
    object: structuredClone(stored),
    ttl: undefined,
  }));
  const writes = [];
  const write = t.mock.method(RedisJsonObjects.prototype, 'WriteJsonObject', async (key, object, ttl) => {
    writes.push({ key, json: JSON.stringify(object), ttl });
  });
  const map = new RedisJsonNameIndexMap({ redis_key: 'lookup', maps: ['nodes', 'kpis'], ...options });
  await map.ready;
  return { map, read, write, writes };
}

describe('constructor', () => {
  test('requires a redis_key', (t) => {
    t.mock.method(console, 'log', () => {});
    for (const redis_key of [undefined, null, '', '  ', 1]) {
      assert.throws(() => new RedisJsonNameIndexMap({ redis_key, maps: ['nodes'] }), /redis_key/);
    }
    assert.throws(() => new RedisJsonNameIndexMap(), TypeError);
  });

  test('requires maps as a non-empty array of non-empty strings', (t) => {
    t.mock.method(console, 'log', () => {});
    for (const maps of [undefined, null, [], 'nodes', ['nodes', ''], ['  '], [1]]) {
      assert.throws(() => new RedisJsonNameIndexMap({ redis_key: 'lookup', maps }), TypeError);
    }
  });

  test('requires read_only to be a boolean', (t) => {
    t.mock.method(console, 'log', () => {});
    for (const read_only of [null, 0, 1, 'false']) {
      assert.throws(() => new RedisJsonNameIndexMap({ redis_key: 'lookup', maps: ['nodes'], read_only }), /read_only/);
    }
  });

  test('trims redis_key and map names and reads the key', async (t) => {
    const { map, read } = await create(t, { redis_key: ' lookup ', maps: [' nodes ', 'kpis'] });
    assert.equal(map.redis_key, 'lookup');
    assert.deepEqual(map.maps, ['nodes', 'kpis']);
    assert.equal(read.mock.callCount(), 1);
    assert.deepEqual(read.mock.calls[0].arguments, ['lookup']);
  });

  test('ready resolves with the instance', async (t) => {
    const { map } = await create(t);
    assert.equal(await map.ready, map);
  });

  test('ready rejects if the read fails, without an unhandled rejection', async (t) => {
    t.mock.method(console, 'log', () => {});
    t.mock.method(RedisJsonObjects.prototype, 'ReadJsonObject', async () => {
      throw new Error('connection refused');
    });
    const map = new RedisJsonNameIndexMap({ redis_key: 'lookup', maps: ['nodes'] });
    await assert.rejects(map.ready, /connection refused/);
    assert.equal(map.redis_json_maps, undefined);
  });

  test('starts every map empty when the key does not exist', async (t) => {
    const { map } = await create(t, { stored: undefined });
    assert.deepEqual(map.redis_json_maps, { nodes: {}, kpis: {} });
  });

  test('adds missing or invalid maps and keeps other top level entries', async (t) => {
    const { map } = await create(t, { stored: { nodes: [1], other: { X: 0 } } });
    assert.deepEqual(map.redis_json_maps, { nodes: {}, kpis: {}, other: { X: 0 } });
  });

  test('replaces a stored value that is not an object', async (t) => {
    const { map } = await create(t, { stored: [1, 2] });
    assert.deepEqual(map.redis_json_maps, { nodes: {}, kpis: {} });
  });
});

describe('methods before ready', () => {
  test('throw until the object is read', (t) => {
    t.mock.method(console, 'log', () => {});
    t.mock.method(RedisJsonObjects.prototype, 'ReadJsonObject', () => new Promise(() => {}));
    const map = new RedisJsonNameIndexMap({ redis_key: 'lookup', maps: ['nodes'], read_only: false });
    assert.throws(() => map.GetNameOfIndex('nodes', 0), /await ready/);
    assert.throws(() => map.GetIndexOfName('nodes', 'A'), /await ready/);
    assert.throws(() => map.GetMap('nodes'), /await ready/);
    assert.throws(() => map.GetStats(), /await ready/);
    assert.throws(() => map.AddNameToMap('nodes', 'A'), /await ready/);
    return assert.rejects(map.SaveToRedis(), /await ready/);
  });
});

describe('lookups', () => {
  test('GetNameOfIndex returns the name or undefined', async (t) => {
    const { map } = await create(t);
    assert.equal(map.GetNameOfIndex('nodes', 1), 'B');
    assert.equal(map.GetNameOfIndex('kpis', 0), 'Q');
    assert.equal(map.GetNameOfIndex('nodes', 5), undefined);
  });

  test('GetNameOfIndex checks its arguments', async (t) => {
    const { map } = await create(t);
    assert.throws(() => map.GetNameOfIndex('missing', 0), /map_name must be one of: nodes, kpis/);
    for (const index of [-1, 1.5, '1', undefined, NaN]) {
      assert.throws(() => map.GetNameOfIndex('nodes', index), TypeError);
    }
  });

  test('GetIndexOfName matches the name exactly', async (t) => {
    const { map } = await create(t);
    assert.equal(map.GetIndexOfName('nodes', 'B'), 1);
    assert.equal(map.GetIndexOfName('nodes', 'b'), undefined);
    assert.equal(map.GetIndexOfName('nodes', ' B'), undefined);
    assert.equal(map.GetIndexOfName('nodes', 'toString'), undefined);
  });

  test('GetIndexOfName checks its arguments', async (t) => {
    const { map } = await create(t);
    assert.throws(() => map.GetIndexOfName('missing', 'A'), TypeError);
    assert.throws(() => map.GetIndexOfName('nodes', 1), TypeError);
  });

  test('GetMap returns a copy of the pairs', async (t) => {
    const { map } = await create(t, { read_only: false });
    const copy = map.GetMap('nodes');
    assert.deepEqual(copy, { A: 0, B: 1 });
    copy.C = 2;
    assert.equal(map.GetIndexOfName('nodes', 'C'), undefined);
    assert.throws(() => map.GetMap('missing'), TypeError);
  });

  test('GetStats counts the names of each map in the order of maps', async (t) => {
    const { map } = await create(t, { stored: { kpis: { Q: 0 }, nodes: { A: 0, B: 1 }, other: { X: 0 } } });
    assert.deepEqual(Object.entries(map.GetStats()), [['nodes', 2], ['kpis', 1]]);
  });
});

describe('read only', () => {
  test('is the default and cannot be changed', async (t) => {
    const { map } = await create(t);
    assert.equal(map.read_only, true);
    assert.throws(() => {
      map.read_only = false;
    }, TypeError);
  });

  test('blocks AddNameToMap and SaveToRedis without contacting Redis', async (t) => {
    const { map, write } = await create(t);
    assert.throws(() => map.AddNameToMap('nodes', 'C'), /read_only/);
    await assert.rejects(map.SaveToRedis(), /read_only/);
    assert.equal(write.mock.callCount(), 0);
    assert.deepEqual(map.GetMap('nodes'), { A: 0, B: 1 });
  });

  test('freezes the maps against direct changes', async (t) => {
    const { map } = await create(t);
    assert.throws(() => {
      map.redis_json_maps.nodes.C = 2;
    }, TypeError);
    assert.throws(() => {
      map.redis_json_maps.extra = {};
    }, TypeError);
  });

  test('read_only false leaves the maps writable', async (t) => {
    const { map } = await create(t, { read_only: false });
    assert.equal(map.read_only, false);
    assert.equal(Object.isFrozen(map.redis_json_maps), false);
    assert.equal(Object.isFrozen(map.redis_json_maps.nodes), false);
  });
});

describe('AddNameToMap', () => {
  test('gives a new name the next index and keeps existing ones', async (t) => {
    const { map } = await create(t, { read_only: false });
    assert.equal(map.AddNameToMap('nodes', 'C'), 2);
    assert.equal(map.AddNameToMap('nodes', 'A'), 0);
    assert.equal(map.AddNameToMap('kpis', 'R'), 1);
    assert.deepEqual(map.GetMap('nodes'), { A: 0, B: 1, C: 2 });
  });

  test('trims the name and keeps its casing', async (t) => {
    const { map } = await create(t, { read_only: false });
    assert.equal(map.AddNameToMap('nodes', '  Node-x '), 2);
    assert.equal(map.AddNameToMap('nodes', 'Node-x'), 2);
    assert.equal(map.AddNameToMap('nodes', 'NODE-X'), 3);
    assert.equal(map.GetIndexOfName('nodes', 'Node-x'), 2);
  });

  test('starts an empty map at 0', async (t) => {
    const { map } = await create(t, { stored: undefined, read_only: false });
    assert.equal(map.AddNameToMap('nodes', 'A'), 0);
    assert.equal(map.AddNameToMap('nodes', 'B'), 1);
  });

  test('uses one more than the highest index when indexes have gaps', async (t) => {
    const { map } = await create(t, { stored: { nodes: { A: 0, C: 2 } }, read_only: false });
    assert.equal(map.AddNameToMap('nodes', 'D'), 3);
  });

  test('checks its arguments', async (t) => {
    const { map } = await create(t, { read_only: false });
    assert.throws(() => map.AddNameToMap('missing', 'A'), TypeError);
    for (const name of [undefined, null, '', '   ', 1]) {
      assert.throws(() => map.AddNameToMap('nodes', name), TypeError);
    }
    assert.deepEqual(map.GetStats(), { nodes: 2, kpis: 1 });
  });
});

describe('SaveToRedis', () => {
  test('does not contact Redis when nothing was added', async (t) => {
    const { map, write } = await create(t, { read_only: false });
    map.AddNameToMap('nodes', 'A'); // already there
    assert.equal(await map.SaveToRedis(), 0);
    assert.equal(write.mock.callCount(), 0);
  });

  test('writes the whole object without a ttl and returns the number added', async (t) => {
    const { map, writes } = await create(t, { read_only: false });
    map.AddNameToMap('nodes', 'C');
    map.AddNameToMap('kpis', 'R');
    assert.equal(await map.SaveToRedis(), 2);
    assert.deepEqual(writes, [
      { key: 'lookup', json: JSON.stringify({ nodes: { A: 0, B: 1, C: 2 }, kpis: { Q: 0, R: 1 } }), ttl: undefined },
    ]);
    assert.equal(await map.SaveToRedis(), 0);
    assert.equal(writes.length, 1);
  });

  test('runs overlapping saves one after another and writes once', async (t) => {
    const { map, writes } = await create(t, { read_only: false });
    map.AddNameToMap('nodes', 'C');
    assert.deepEqual(await Promise.all([map.SaveToRedis(), map.SaveToRedis()]), [1, 0]);
    assert.equal(writes.length, 1);
  });

  test('keeps names added during a save for the next save', async (t) => {
    const { map, write, writes } = await create(t, { read_only: false });
    let finishWrite;
    write.mock.mockImplementationOnce(async (key, object) => {
      writes.push({ key, json: JSON.stringify(object) });
      await new Promise((resolve) => {
        finishWrite = resolve;
      });
    });
    map.AddNameToMap('nodes', 'C');
    const first = map.SaveToRedis();
    await new Promise(setImmediate);
    map.AddNameToMap('nodes', 'D');
    finishWrite();
    assert.equal(await first, 1);
    assert.equal(JSON.parse(writes[0].json).nodes.D, undefined);
    assert.equal(await map.SaveToRedis(), 1);
    assert.equal(JSON.parse(writes[1].json).nodes.D, 3);
  });

  test('keeps the count after a failed save so the next save retries', async (t) => {
    const { map, write } = await create(t, { read_only: false });
    write.mock.mockImplementationOnce(async () => {
      throw new Error('write failed');
    });
    map.AddNameToMap('nodes', 'C');
    await assert.rejects(map.SaveToRedis(), /write failed/);
    assert.equal(await map.SaveToRedis(), 1);
    assert.equal(write.mock.callCount(), 2);
  });
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  let store;
  const open = [];

  /** Creates a map on the test key and closes it after the test. */
  async function createMap(options) {
    const map = new RedisJsonNameIndexMap({ url: redisUrl, key_prefix: prefix, redis_key: 'lookup', maps: ['nodes', 'kpis'], ...options });
    open.push(map);
    return map.ready;
  }

  before(() => {
    store = new RedisJsonObjects({ url: redisUrl, key_prefix: prefix });
  });
  afterEach(async () => {
    await Promise.all(open.splice(0).map((map) => map.close()));
    await store.DeleteJsonObject('lookup');
  });
  after(async () => {
    if (store) await store.close();
  });

  test('reads an existing object', async () => {
    await store.WriteJsonObject('lookup', { nodes: { A: 0, B: 1 } });
    const map = await createMap();
    assert.equal(map.GetNameOfIndex('nodes', 1), 'B');
    assert.equal(map.GetIndexOfName('nodes', 'A'), 0);
    assert.deepEqual(map.GetStats(), { nodes: 2, kpis: 0 });
  });

  test('saves added names so a new instance reads them', async () => {
    const writer = await createMap({ read_only: false });
    writer.AddNameToMap('nodes', 'A');
    writer.AddNameToMap('nodes', 'B');
    writer.AddNameToMap('kpis', 'Q');
    assert.equal(await writer.SaveToRedis(), 3);

    const reader = await createMap();
    assert.deepEqual(reader.GetMap('nodes'), { A: 0, B: 1 });
    assert.deepEqual(reader.GetMap('kpis'), { Q: 0 });
  });

  test('keeps the ttl of the key when saving', async () => {
    await store.WriteJsonObject('lookup', { nodes: { A: 0 } }, 300);
    const map = await createMap({ read_only: false });
    map.AddNameToMap('nodes', 'B');
    await map.SaveToRedis();
    const { object, ttl } = await store.ReadJsonObject('lookup');
    assert.deepEqual(object, { nodes: { A: 0, B: 1 }, kpis: {} });
    assert.ok(ttl > 290 && ttl <= 300, `ttl was ${ttl}`);
  });

  test('does not create the key when nothing was added', async () => {
    const map = await createMap({ read_only: false });
    assert.equal(await map.SaveToRedis(), 0);
    assert.equal((await store.ReadJsonObject('lookup')).object, undefined);
  });
});
