const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { RedisCache } = require('@sheep-kit/redis');

const url = process.env.REDIS_URL;

test('rejects bad values before contacting Redis', async () => {
  const cache = new RedisCache();
  await assert.rejects(cache.set('key', undefined), TypeError);
  await assert.rejects(cache.set('key', 1, { ttlSeconds: 0 }), RangeError);
});

describe('with a real Redis', { skip: !url && 'set REDIS_URL to run these' }, () => {
  // A random prefix keeps test keys apart from your own data
  const prefix = `sheep-kit-test:${randomUUID()}:`;
  const cache = new RedisCache({ url, prefix });

  before(() => cache.connect());
  after(async () => {
    for (const key of ['user', 'short']) await cache.delete(key);
    await cache.close();
  });

  test('stores, reads and deletes a value', async () => {
    await cache.set('user', { name: 'Dolly', tags: ['a', 'b'] });
    assert.deepEqual(await cache.get('user'), { name: 'Dolly', tags: ['a', 'b'] });
    assert.equal(await cache.delete('user'), true);
    assert.equal(await cache.get('user'), undefined);
    assert.equal(await cache.delete('user'), false);
  });

  test('sets an expiry time', async () => {
    await cache.set('short', 1, { ttlSeconds: 60 });
    const ttl = await cache.client.ttl('short');
    assert.ok(ttl > 0 && ttl <= 60, `unexpected ttl ${ttl}`);
  });
});
