const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisPubSub } = require('@sheep-kit/redis');

const redisUrl = process.env.REDIS_URL;

/** Creates an instance whose client never contacts Redis. */
function create(t) {
  t.mock.method(console, 'log', () => {});
  const pubSub = new RedisPubSub({ key_prefix: 'shop', topic: 'orders' });
  const connect = t.mock.method(pubSub.client, 'connect', async () => {});
  return { pubSub, connect };
}

test('requires a topic', (t) => {
  t.mock.method(console, 'log', () => {});
  assert.throws(() => new RedisPubSub(), /topic/);
  for (const topic of [undefined, null, '', '  ', 1]) {
    assert.throws(() => new RedisPubSub({ topic }), TypeError);
  }
  assert.equal(new RedisPubSub({ topic: ' orders ' }).topic, 'orders');
});

test('Publish sends JSON to the prefixed topic', async (t) => {
  const { pubSub, connect } = create(t);
  const publish = t.mock.method(pubSub.client, 'publish', async () => 2);
  assert.equal(await pubSub.Publish({ id: 1 }), 2);
  assert.deepEqual(publish.mock.calls[0].arguments, ['shop:orders', '{"id":1}']);
  assert.equal(connect.mock.callCount(), 1);
});

test('rejects invalid arguments before contacting Redis', async (t) => {
  const { pubSub, connect } = create(t);
  await assert.rejects(pubSub.Publish(undefined), /topic "orders"/);
  await assert.rejects(pubSub.Subscribe(), TypeError);
  await assert.rejects(pubSub.Unsubscribe(), TypeError);
  assert.equal(connect.mock.callCount(), 0);
});

test('logs bad messages and handler errors instead of throwing', async (t) => {
  const { pubSub } = create(t);
  const error = t.mock.method(console, 'error', () => {});
  const subscribe = t.mock.method(pubSub.client, 'subscribe', async () => {});
  const handlers = [() => { throw new Error('sync'); }, async () => { throw new Error('async'); }];
  for (const handler of handlers) await pubSub.Subscribe(handler);
  const [first, second] = subscribe.mock.calls.map((call) => call.arguments[1]);
  await first('{}');
  await second('{}');
  await first('not json');
  assert.equal(error.mock.callCount(), 3);
});

test('unsubscribing and closing before connecting do nothing', async (t) => {
  const { pubSub, connect } = create(t);
  await pubSub.Unsubscribe(() => {});
  await pubSub.UnsubscribeAll();
  await pubSub.close();
  assert.equal(connect.mock.callCount(), 0);
});

describe('with a real Redis', { skip: !redisUrl && 'set REDIS_URL to run these', timeout: 10000 }, () => {
  let options;
  let pubSub;
  let other;

  beforeEach(() => {
    // A random prefix keeps test messages apart from your own
    options = { url: redisUrl, key_prefix: `sheep-kit-test:${randomUUID()}`, topic: 'orders' };
    pubSub = new RedisPubSub(options);
    other = new RedisPubSub(options);
  });
  afterEach(async () => {
    await pubSub.close();
    await other.close();
  });

  /** Returns a handler and a function that waits for its next object. */
  function inbox() {
    const objects = [];
    let notify = () => {};
    const handler = (object) => {
      objects.push(object);
      notify();
    };
    const next = async () => {
      if (objects.length === 0) await new Promise((resolve) => { notify = resolve; });
      return objects.shift();
    };
    return { objects, handler, next };
  }

  test('delivers objects to every instance, including the publisher', async () => {
    const mine = inbox();
    const theirs = inbox();
    await pubSub.Subscribe(mine.handler);
    await other.Subscribe(theirs.handler);
    assert.equal(await pubSub.Publish({ id: 1 }), 2);
    assert.deepEqual(await mine.next(), { id: 1 });
    assert.deepEqual(await theirs.next(), { id: 1 });
  });

  test('calls a handler once even if subscribed twice', async () => {
    const { handler, next, objects } = inbox();
    await Promise.all([pubSub.Subscribe(handler), pubSub.Subscribe(handler)]);
    await pubSub.Subscribe(handler);
    await other.Publish(1);
    await other.Publish(2);
    assert.equal(await next(), 1);
    assert.equal(await next(), 2);
    assert.equal(objects.length, 0);
  });

  test('Unsubscribe removes one handler and UnsubscribeAll the rest', async () => {
    const removed = inbox();
    const kept = inbox();
    await pubSub.Subscribe(removed.handler);
    await pubSub.Subscribe(kept.handler);
    await pubSub.Unsubscribe(removed.handler);
    await other.Publish('a');
    assert.equal(await kept.next(), 'a');
    assert.equal(removed.objects.length, 0);
    await pubSub.UnsubscribeAll();
    assert.equal(await other.Publish('b'), 0);
  });

  test('close removes subscriptions, and the instance can be used again', async () => {
    const { handler, next } = inbox();
    await pubSub.Subscribe(handler);
    await pubSub.close();
    await pubSub.Unsubscribe(handler);
    assert.equal(await pubSub.Publish('missed'), 0);
    await pubSub.Subscribe(handler);
    assert.equal(await pubSub.Publish('again'), 1);
    assert.equal(await next(), 'again');
  });
});
