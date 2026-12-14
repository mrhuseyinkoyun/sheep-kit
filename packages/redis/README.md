# @sheep-kit/redis

Redis helper classes for Node.js.

```bash
npm install @sheep-kit/redis
```

Requires Node.js 20 or later and a Redis server.

| Class | Use it to |
| --- | --- |
| [`RedisJsonObjects`](#redisjsonobjects) | Store and read objects as JSON, e.g. a cache or sessions |
| [`RedisSimpleObjects`](#redissimpleobjects) | Store and read strings, numbers and booleans as plain text |
| [`RedisListQueue`](#redislistqueue) | Queue objects that wait until they are processed, each by one consumer |
| [`RedisPubSub`](#redispubsub) | Send objects to every subscriber connected right now |

## Quick start

```js
const { RedisJsonObjects } = require('@sheep-kit/redis');

async function main() {
  const store = new RedisJsonObjects({ url: 'redis://localhost:6379', key_prefix: 'shop' });

  await store.WriteJsonObject('user:1', { name: 'Dolly' }, 60); // expires in 60 seconds
  const { object, ttl } = await store.ReadJsonObject('user:1');
  console.log(object, ttl); // { name: 'Dolly' } 60

  await store.close();
}

main();
```

The samples below leave out the `main` function. Run them inside an `async` function, as
above.

## Common to all classes

### Options

All options are passed to the constructor in one object.

| Option | Used by | Description |
| --- | --- | --- |
| `url` | All, optional | Redis address, starting with `redis://` or `rediss://` (TLS). If it is missing or invalid, the `REDIS_URL` environment variable is used, then `redis://localhost:6379` |
| `key_prefix` | All, optional | Added to the start of every key, queue name and topic, so apps can share a Redis server. A `:` is added if missing: with `shop`, the key `user:1` is stored as `shop:user:1` |
| `queue_name` | `RedisListQueue`, required | Name of the queue |
| `topic` | `RedisPubSub`, required | Name of the topic |

### `connect()`

Optional. The other methods connect when they need to, so call it only to connect early,
e.g. to find connection problems when the app starts. It returns the instance.

```js
const store = await new RedisJsonObjects({ key_prefix: 'shop' }).connect();
```

### `close()`

Waits for running commands to finish, then disconnects. Create one instance, reuse it, and
close it once when the app shuts down. Until then, the open connection keeps Node.js
running.

```js
await store.close();
```

### `client`

The underlying [redis](https://www.npmjs.com/package/redis) client, for any other Redis
command. It does not connect or add `key_prefix` for you.

```js
await store.connect();
await store.client.del('shop:user:1'); // the full key, including the prefix
```

## RedisJsonObjects

Stores objects as JSON, each under its own key, with an optional expiry time (ttl) in
seconds. Use it for caches, sessions and other structured data.

```js
const { RedisJsonObjects } = require('@sheep-kit/redis');

const store = new RedisJsonObjects({ key_prefix: 'shop' });
```

### `WriteJsonObject(key, object, ttl)`

Stores an object, adding the key or replacing its current value. `ttl` is optional.

```js
await store.WriteJsonObject('user:1', { name: 'Dolly' }, 60); // expires in 60 seconds
await store.WriteJsonObject('user:1', { name: 'Molly' }); // replaced, keeps its remaining ttl
await store.WriteJsonObject('user:2', { name: 'Shaun' }); // new key without a ttl, never expires
```

- Without a `ttl`, an existing key keeps its remaining ttl and a new key never expires.
- Throws a `RangeError` if `ttl` is not a whole number greater than 0, and a `TypeError` if
  the object cannot be stored as JSON, e.g. `undefined`.
- Values are converted as by `JSON.stringify`, so a `Date` is read back as a string.

### `WriteJsonObjects(entries)`

Stores several objects in one transaction. Each entry has a `key`, an `object` and an
optional `ttl`, with the same rules as above. If any entry is invalid, nothing is written.

```js
await store.WriteJsonObjects([
  { key: 'user:3', object: { name: 'Timmy' }, ttl: 60 },
  { key: 'user:4', object: { name: 'Shirley' } },
]);
```

### `ReadJsonObject(key)`

Returns the object and its remaining ttl in seconds.

```js
const { object, ttl } = await store.ReadJsonObject('user:3');
console.log(object, ttl); // { name: 'Timmy' } 60

console.log(await store.ReadJsonObject('missing')); // { object: undefined, ttl: undefined }
```

- `object` is `undefined` when the key does not exist.
- `ttl` is `undefined` when the key does not exist or never expires.

### `ReadJsonObjects(keys)`

Reads several objects in one transaction. Returns one result per key, in the same order,
including keys that do not exist.

```js
const results = await store.ReadJsonObjects(['user:3', 'user:4', 'missing']);
console.log(results);
// [
//   { key: 'user:3', object: { name: 'Timmy' }, ttl: 60 },
//   { key: 'user:4', object: { name: 'Shirley' }, ttl: undefined },
//   { key: 'missing', object: undefined, ttl: undefined }
// ]
```

### `DeleteJsonObject(key)`

Deletes an object. Returns `true` if it was deleted, or `false` if the key does not exist.

```js
console.log(await store.DeleteJsonObject('user:3')); // true
console.log(await store.DeleteJsonObject('user:3')); // false, already deleted
```

Throws a `TypeError` if `key` is `undefined` or `null`.

### `DeleteJsonObjects(keys)`

Deletes several objects in one transaction. Returns one result per key, in the same order,
including keys that do not exist.

```js
const results = await store.DeleteJsonObjects(['user:4', 'missing']);
console.log(results);
// [
//   { key: 'user:4', deleted: true },
//   { key: 'missing', deleted: false }
// ]
```

Throws a `TypeError` if `keys` is not an array or any key is `undefined` or `null`. In that
case, nothing is deleted. An empty array returns an empty array.

## RedisSimpleObjects

Stores strings, numbers and booleans as plain text, without JSON, with an optional expiry
time (ttl) in seconds. Use it for flags, tokens, numbers and values that other programs
read from Redis.

```js
const { RedisSimpleObjects } = require('@sheep-kit/redis');

const store = new RedisSimpleObjects({ key_prefix: 'shop' });
```

Values are always read back as strings: `42` becomes `'42'` and `false` becomes `'false'`.
Convert them yourself, e.g. `Number(value)` or `value === 'true'`.

### `WriteSimpleObject(key, value, ttl)`

Stores a value, adding the key or replacing its current value. `ttl` is optional.

```js
await store.WriteSimpleObject('city', 'Ankara'); // never expires
await store.WriteSimpleObject('count', 42, 60); // expires in 60 seconds
await store.WriteSimpleObject('count', 43); // replaced, keeps its remaining ttl
```

- Without a `ttl`, an existing key keeps its remaining ttl and a new key never expires.
- Throws a `RangeError` if `ttl` is not a whole number greater than 0, and a `TypeError` if
  the value is not a string, number or boolean, or is `NaN`.

### `WriteSimpleObjects(entries)`

Stores several values in one transaction. Each entry has a `key`, a `value` and an optional
`ttl`, with the same rules as above. If any entry is invalid, nothing is written.

```js
await store.WriteSimpleObjects([
  { key: 'token', value: 'abc123', ttl: 60 },
  { key: 'open', value: true },
]);
```

### `ReadSimpleObject(key)`

Returns the value and its remaining ttl in seconds.

```js
const { value, ttl } = await store.ReadSimpleObject('count');
console.log(value, ttl); // 43 60
console.log(Number(value) + 1); // 44

console.log(await store.ReadSimpleObject('missing')); // { value: undefined, ttl: undefined }
```

- `value` is `undefined` when the key does not exist.
- `ttl` is `undefined` when the key does not exist or never expires.

### `ReadSimpleObjects(keys)`

Reads several values in one transaction. Returns one result per key, in the same order,
including keys that do not exist.

```js
const results = await store.ReadSimpleObjects(['token', 'open', 'missing']);
console.log(results);
// [
//   { key: 'token', value: 'abc123', ttl: 60 },
//   { key: 'open', value: 'true', ttl: undefined },
//   { key: 'missing', value: undefined, ttl: undefined }
// ]
```

### `DeleteSimpleObject(key)`

Deletes a value. Returns `true` if it was deleted, or `false` if the key does not exist.

```js
console.log(await store.DeleteSimpleObject('token')); // true
console.log(await store.DeleteSimpleObject('token')); // false, already deleted
```

Throws a `TypeError` if `key` is `undefined` or `null`.

### `DeleteSimpleObjects(keys)`

Deletes several values in one transaction. Returns one result per key, in the same order,
including keys that do not exist.

```js
const results = await store.DeleteSimpleObjects(['open', 'missing']);
console.log(results);
// [
//   { key: 'open', deleted: true },
//   { key: 'missing', deleted: false }
// ]
```

Throws a `TypeError` if `keys` is not an array or any key is `undefined` or `null`. In that
case, nothing is deleted. An empty array returns an empty array.

## RedisListQueue

A first-in, first-out queue of objects, stored as JSON in a Redis list. Use it to hand work
from one process to another: objects wait in Redis until they are read, and each is given
to only one consumer.

```js
const { RedisListQueue } = require('@sheep-kit/redis');

const queue = new RedisListQueue({ queue_name: 'orders', key_prefix: 'shop' });
```

Each instance serves one queue. Instances with the same `queue_name` and `key_prefix` share
the same queue, also across processes.

### `Push(object)`

Adds an object to the back of the queue and returns the new length of the queue. Throws a
`TypeError` if the object cannot be stored as JSON.

```js
console.log(await queue.Push({ id: 1 })); // 1
console.log(await queue.Push({ id: 2 })); // 2
```

### `Peek()`

Returns the oldest object without removing it, or `undefined` when the queue is empty.

```js
console.log(await queue.Peek()); // { id: 1 }
```

### `Pop()`

Removes and returns the oldest object, or `undefined` when the queue is empty. It does not
wait for an object to arrive.

```js
console.log(await queue.Pop()); // { id: 1 }
```

The object is gone from Redis once it is popped, so it is lost if your app crashes before
it finishes processing it.

To process everything in the queue:

```js
let order;
while ((order = await queue.Pop()) !== undefined) {
  console.log('processing', order); // processing { id: 2 }
}
```

### `Length()`

Returns the number of objects in the queue.

```js
console.log(await queue.Length()); // 0
```

### `IsEmpty()`

Returns `true` if the queue has no objects.

```js
console.log(await queue.IsEmpty()); // true
```

## RedisPubSub

Publishes objects to a Redis topic and receives them, as JSON. Use it to notify every
running process at once, e.g. to refresh a cache when a price changes.

```js
const { RedisPubSub } = require('@sheep-kit/redis');

const pubSub = new RedisPubSub({ topic: 'price-changes', key_prefix: 'shop' });
```

Each instance serves one topic. Instances with the same `topic` and `key_prefix` receive
each other's messages, also across processes.

Messages are not stored. Anyone not connected at that moment misses them; use
`RedisListQueue` if objects must wait until they are read.

### `Subscribe(handler)`

Calls the handler with each object published from now on. The handler may be `async`.

```js
const handler = (object) => console.log('new price', object);

await pubSub.Subscribe(handler);
```

- Several handlers can be subscribed. Subscribing the same one again has no effect.
- Errors thrown by a handler, and messages that are not JSON, are logged with
  `console.error`.
- After a lost connection, handlers are subscribed again automatically, but messages sent
  in the meantime are missed.

### `Publish(object)`

Sends an object to every subscriber, including those of this instance. Returns the number
of connections that received it; several handlers on one instance count as one. Throws a
`TypeError` if the object cannot be stored as JSON.

```js
console.log(await pubSub.Publish({ id: 1, price: 20 })); // 1
// The handler logs: new price { id: 1, price: 20 }
```

### `Unsubscribe(handler)`

Stops calling one handler. Pass the same function that was passed to `Subscribe`, so keep a
reference to it. It has no effect if the handler is not subscribed.

```js
await pubSub.Unsubscribe(handler);
```

### `UnsubscribeAll()`

Stops calling all handlers of this instance. Other instances are not affected.

```js
await pubSub.UnsubscribeAll();
```

### `close()`

Removes all subscriptions, then disconnects. To receive messages again later, call
`Subscribe` again.

```js
await pubSub.close();
```

## License

[MIT](LICENSE)
