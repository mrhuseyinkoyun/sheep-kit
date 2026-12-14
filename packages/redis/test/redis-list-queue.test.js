const { test, describe, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisListQueue } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

/** Creates a queue whose client never contacts Redis. */
function create(t) {
  t.mock.method(console, 'log', () => {});
  const queue = new RedisListQueue({ key_prefix: 'shop', queue_name: 'jobs' });
  const connect = t.mock.method(queue.client, 'connect', async () => {});
  return { queue, connect };
}

test('requires a queue_name', (t) => {
  t.mock.method(console, 'log', () => {});
  assert.throws(() => new RedisListQueue(), /queue_name/);
  for (const queue_name of [undefined, null, '', '  ', 1]) {
    assert.throws(() => new RedisListQueue({ queue_name }), TypeError);
  }
  assert.equal(new RedisListQueue({ queue_name: ' jobs ' }).queue_name, 'jobs');
});

test('Push adds JSON to the back of the prefixed list', async (t) => {
  const { queue, connect } = create(t);
  const rPush = t.mock.method(queue.client, 'rPush', async () => 1);
  assert.equal(await queue.Push({ id: 1 }), 1);
  assert.deepEqual(rPush.mock.calls[0].arguments, ['shop:jobs', '{"id":1}']);
  assert.equal(connect.mock.callCount(), 1);
});

test('Pop and Peek read from the front of the prefixed list', async (t) => {
  const { queue } = create(t);
  const lPop = t.mock.method(queue.client, 'lPop', async () => '{"id":1}');
  const lIndex = t.mock.method(queue.client, 'lIndex', async () => '{"id":2}');
  assert.deepEqual(await queue.Pop(), { id: 1 });
  assert.deepEqual(await queue.Peek(), { id: 2 });
  assert.deepEqual(lPop.mock.calls[0].arguments, ['shop:jobs']);
  assert.deepEqual(lIndex.mock.calls[0].arguments, ['shop:jobs', 0]);
});

test('Pop and Peek tell an empty queue from a stored null', async (t) => {
  const { queue } = create(t);
  let reply = null;
  t.mock.method(queue.client, 'lPop', async () => reply);
  t.mock.method(queue.client, 'lIndex', async () => reply);
  assert.equal(await queue.Pop(), undefined);
  assert.equal(await queue.Peek(), undefined);
  reply = 'null';
  assert.equal(await queue.Pop(), null);
  assert.equal(await queue.Peek(), null);
});

test('Length and IsEmpty use the length of the prefixed list', async (t) => {
  const { queue } = create(t);
  let length = 2;
  const lLen = t.mock.method(queue.client, 'lLen', async () => length);
  assert.equal(await queue.Length(), 2);
  assert.equal(await queue.IsEmpty(), false);
  length = 0;
  assert.equal(await queue.IsEmpty(), true);
  assert.deepEqual(lLen.mock.calls[0].arguments, ['shop:jobs']);
});

test('rejects objects that are not JSON before contacting Redis', async (t) => {
  const { queue, connect } = create(t);
  await assert.rejects(queue.Push(undefined), /queue "jobs"/);
  await assert.rejects(queue.Push(() => {}), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}`;
  let queue;

  before(async () => {
    queue = await new RedisListQueue({ url: redisUrl, key_prefix: prefix, queue_name: 'jobs' }).connect();
  });
  afterEach(async () => {
    await queue.client.del(`${prefix}:jobs`);
  });
  after(async () => {
    if (queue) await queue.close();
  });

  test('returns objects in the order they were pushed', async () => {
    assert.equal(await queue.Push({ id: 1 }), 1);
    assert.equal(await queue.Push({ id: 2 }), 2);
    assert.deepEqual(await queue.Peek(), { id: 1 });
    assert.equal(await queue.Length(), 2);
    assert.deepEqual(await queue.Pop(), { id: 1 });
    assert.deepEqual(await queue.Pop(), { id: 2 });
  });

  test('handles an empty queue', async () => {
    assert.equal(await queue.Length(), 0);
    assert.equal(await queue.IsEmpty(), true);
    assert.equal(await queue.Peek(), undefined);
    assert.equal(await queue.Pop(), undefined);
  });
});
