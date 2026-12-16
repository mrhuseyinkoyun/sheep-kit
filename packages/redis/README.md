# @sheep-kit/redis

Redis helper classes for Node.js.

> **Why "sheep-kit"?** My name is Huseyin Koyun, and *koyun* is Turkish for "sheep".

```bash
npm install @sheep-kit/redis
```

Requires Node.js 20 or later and a Redis server.

| Class | Use it to |
| --- | --- |
| [`RedisJsonObjects`](#redisjsonobjects) | Store and read objects as JSON, e.g. a cache or sessions |
| [`RedisSimpleObjects`](#redissimpleobjects) | Store and read strings, numbers and booleans as plain text |
| [`RedisHashSet`](#redishashset) | Store objects as JSON under named fields of one Redis hash |
| [`RedisNameIndexHashSet`](#redisnameindexhashset) | Give each name a lasting number: 1, 2, 3, ... (append only) |
| [`RedisJsonNameIndexMap`](#redisjsonnameindexmap) | Keep several name -> number maps in one JSON object, read once and looked up in memory |
| [`RedisGeo`](#redisgeo) | Store locations and find the ones near a point |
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
| `hashset_key` | `RedisHashSet` and `RedisNameIndexHashSet`, required | Name of the hash |
| `redis_key` | `RedisJsonNameIndexMap`, required | Key of the JSON object |
| `maps` | `RedisJsonNameIndexMap`, required | Names of the maps in the object, e.g. `['nodes', 'kpis']` |
| `read_only` | `RedisJsonNameIndexMap`, optional | `true` (default) blocks adding names and saving; pass `false` to allow them |
| `geo_key` | `RedisGeo`, required | Name of the geo set |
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

## RedisHashSet

One Redis hash whose fields (`hskey`) are strings and whose values (`hsvalue`) are objects
stored as JSON.

```js
const { RedisHashSet } = require('@sheep-kit/redis');

const users = new RedisHashSet({ hashset_key: 'users', key_prefix: 'shop' }); // Redis key "shop:users"
```

Each instance serves one hash. Instances with the same `hashset_key` and `key_prefix` share
the same hash. `hashset_key` is required.

### `SetItems(items)`

Takes a `Map` of `hskey` -> `hsvalue` and stores every `hsvalue` as JSON in one `HSET`,
adding the item or replacing its current value. Returns the number of `hskey`s that were
added, not replaced.

```js
console.log(await users.SetItems(new Map([['1', { name: 'Dolly' }], ['2', { name: 'Shaun' }]]))); // 2
```

`undefined`, `null` or an empty `Map` writes nothing and returns `0`. Throws a `TypeError` if
`items` is not a `Map`, an `hskey` is `undefined` or `null`, or an `hsvalue` cannot be stored
as JSON. In that case, nothing is written.

### `GetItems(hskeys)`

Returns a `Map` of `hskey` -> `hsvalue` for the given `hskeys`, in the same order. An `hskey`
that does not exist maps to `undefined`.

```js
const items = await users.GetItems(['1', '3']);
console.log(items); // Map { '1' => { name: 'Dolly' }, '3' => undefined }
```

`undefined`, `null` or an empty array returns an empty `Map`. Throws a `TypeError` if
`hskeys` is not an array or any `hskey` is `undefined` or `null`.

### `GetAllItems()`

Returns every item of the hash as a `Map` of `hskey` -> `hsvalue`, or an empty `Map` when the
hash does not exist.

```js
console.log(await users.GetAllItems()); // Map { '1' => { name: 'Dolly' }, '2' => { name: 'Shaun' } }
```

### `Length()`

Returns the number of items in the hash, or `0` when the hash does not exist.

```js
console.log(await users.Length()); // 2
```

### `DeleteItems(hskeys)`

Deletes the items with the given `hskeys` in one `HDEL`. Returns the number of items that
existed and were deleted; an `hskey` that does not exist is ignored. When the last item is
deleted, Redis removes the hash.

```js
console.log(await users.DeleteItems(['1', '3'])); // 1
```

`undefined`, `null` or an empty array deletes nothing and returns `0`. Throws a `TypeError` if
`hskeys` is not an array or any `hskey` is `undefined` or `null`. In that case, nothing is
deleted.

### `DeleteAll()`

Deletes the whole hash with every item in it. Returns the number of items that were deleted,
or `0` when the hash does not exist.

```js
console.log(await users.DeleteAll()); // 1
```

## RedisNameIndexHashSet

An append-only Redis hash that gives each name a number (id). Names are trimmed and
uppercased, so `" dolly "` and `"DOLLY"` are the same name. The first name gets id `1`, the
next `2`, and so on. A name keeps its id forever: items cannot be deleted one by one, only all
together with `DeleteAll()`.

```js
const { RedisNameIndexHashSet } = require('@sheep-kit/redis');

const breeds = new RedisNameIndexHashSet({ hashset_key: 'breeds', key_prefix: 'farm' }); // Redis key "farm:breeds"
```

Each instance serves one hash. Instances with the same `hashset_key` and `key_prefix` share
the same hash. `hashset_key` is required.

### `AddItems(names)`

Adds the names that are not in the hash yet, giving each the next id in the order given.
Names already in the hash keep their id. Returns a `Map` of normalized name -> id for every
given name, new or existing. Runs as one atomic script, so two clients adding at the same
time never get the same id.

```js
console.log(await breeds.AddItems(['merino', ' Suffolk '])); // Map { 'MERINO' => 1, 'SUFFOLK' => 2 }
console.log(await breeds.AddItems(['dorper', 'MERINO']));    // Map { 'DORPER' => 3, 'MERINO' => 1 }
```

`undefined`, `null` or an empty array adds nothing and returns an empty `Map`. Throws a
`TypeError` if `names` is not an array or any name is not a string or is blank. In that case,
nothing is added.

### `NameToId(name)` and `GetItem(name)`

Trims and uppercases `name` and returns its id, or `undefined` if it was never added. The two
methods do the same thing.

```js
console.log(await breeds.NameToId(' merino ')); // 1
console.log(await breeds.GetItem('texel'));     // undefined
```

A blank name returns `undefined`. Throws a `TypeError` if `name` is not a string.

### `GetAllItems()`

Returns every item as a `Map` of name -> id, ordered by id, or an empty `Map` when the hash
does not exist.

```js
console.log(await breeds.GetAllItems()); // Map { 'MERINO' => 1, 'SUFFOLK' => 2, 'DORPER' => 3 }
```

### `Length()`

Returns the number of names, which is also the highest id, or `0` when the hash does not
exist.

```js
console.log(await breeds.Length()); // 3
```

### `DeleteAll()`

Deletes the whole hash with every name in it. Returns the number of names that were deleted,
or `0` when the hash does not exist. The next name added gets id `1` again.

```js
console.log(await breeds.DeleteAll()); // 3
```

### `RedisNameIndexHashSet.NormalizeName(name)`

Static. Returns `name` trimmed and uppercased, the form in which names are stored.

```js
console.log(RedisNameIndexHashSet.NormalizeName(' merino ')); // 'MERINO'
```

## RedisJsonNameIndexMap

One JSON object in Redis that holds one or more named maps, each giving names a number
(index) starting from `0`:

```json
{ "nodes": { "NODE-01": 0, "NODE-02": 1 }, "kpis": { "QUERY_BY_CLUSTER": 0 } }
```

The constructor reads the object once; after that, every lookup is in memory and does not
contact Redis. Names you add stay in memory until you call `SaveToRedis()`. Use it for small
lookup tables that many processes read and few change, e.g. to turn names into compact
numbers.

```js
const { RedisJsonNameIndexMap } = require('@sheep-kit/redis');

const lookup = new RedisJsonNameIndexMap({
  redis_key: 'lookup',      // Redis key "monitor:lookup"
  key_prefix: 'monitor',
  maps: ['nodes', 'kpis'],
  read_only: false,         // needed to add names and save
});
await lookup.ready;
```

`redis_key` and `maps` are required. If the key does not exist, or a map is missing from
it, that map starts empty. Await `ready` before calling any other method; it rejects if
the read fails, and the methods below throw an `Error` if called before it resolves. Each
method also throws a `TypeError` if `map_name` is not one of `maps`.

An instance is read only unless created with `read_only: false`. Then `AddNameToMap()` throws
and `SaveToRedis()` rejects, and the maps are frozen so they cannot be changed directly
either. `lookup.read_only` tells which kind an instance is; it cannot be changed later.

This class has `close()` but not `connect()` or `client`.

### `AddNameToMap(map_name, name)`

Adds `name` to the map with the next index and returns that index. A name already in the map
keeps its index, which is returned. Names are trimmed, but their casing is kept, so `"Node"`
and `"NODE"` are different names. The next index is one more than the highest in the map,
which is the map's length when the indexes have no gaps.

```js
console.log(lookup.AddNameToMap('nodes', ' NODE-03 ')); // 2
console.log(lookup.AddNameToMap('nodes', 'NODE-01'));   // 0, already there
```

Throws a `TypeError` if `name` is not a string or is blank.

### `SaveToRedis()`

Writes the whole object back under the same key, but only if names were added since the last
save; otherwise it does not contact Redis. Returns the number of names added since the last
save, or `0` if nothing was written. An existing ttl on the key is kept. Saves never overlap,
and names added while a save is running are written by the next one.

```js
console.log(await lookup.SaveToRedis()); // 1
console.log(await lookup.SaveToRedis()); // 0, nothing new
```

The save replaces the object in Redis, so changes another process made to the same key since
this instance read it are lost. Let only one instance add names to a key.

### `GetIndexOfName(map_name, name)`

Returns the index of `name`, or `undefined` if the map does not have it. `name` is matched
exactly: it is not trimmed and its casing matters.

```js
console.log(lookup.GetIndexOfName('nodes', 'NODE-02')); // 1
console.log(lookup.GetIndexOfName('nodes', 'node-02')); // undefined
```

Throws a `TypeError` if `name` is not a string.

### `GetNameOfIndex(map_name, index)`

Returns the name that has `index`, or `undefined` if no name has it.

```js
console.log(lookup.GetNameOfIndex('nodes', 1)); // 'NODE-02'
```

Throws a `TypeError` if `index` is not an integer, `0` or higher.

### `GetMap(map_name)`

Returns every name -> index pair of the map as a plain object. It is a copy, so changing it
does not change the map.

```js
console.log(lookup.GetMap('nodes')); // { 'NODE-01': 0, 'NODE-02': 1, 'NODE-03': 2 }
```

### `GetStats()`

Returns the number of names in each map, in the order of `maps`. Names added but not saved
yet are counted.

```js
console.log(lookup.GetStats()); // { nodes: 3, kpis: 1 }
```

## RedisGeo

A Redis geo set: members with an `id` and a location (`lat`, `lon`). Use it to find the
members near a point, e.g. the shops or drivers closest to a user.

```js
const { RedisGeo } = require('@sheep-kit/redis');

const flock = new RedisGeo({ geo_key: 'sheep', key_prefix: 'farm' }); // Redis key "farm:sheep"
```

Each instance serves one geo set. Instances with the same `geo_key` and `key_prefix` share
the same set. `geo_key` is required.

Locations are stored as geohashes, so they are read back with a small rounding error (well
under a meter). `lat` must be between `-85.05112878` and `85.05112878`, the range Redis
supports, and `lon` between `-180` and `180`; otherwise a `RangeError` is thrown.

### `UpSert(point)`

Adds the member, or moves it if its `id` already exists. `point` is `{ id, lat, lon }`; the
`id` is stored as a string. Returns `true` if the member was added, or `false` if it was
moved.

```js
console.log(await flock.UpSert({ id: 'dolly', lat: 39.92, lon: 32.85 })); // true
console.log(await flock.UpSert({ id: 'dolly', lat: 39.93, lon: 32.85 })); // false, moved
await flock.UpSert({ id: 'shaun', lat: 40.02, lon: 32.85 });
```

Throws a `TypeError` if `point` is not an object or `id` is `undefined` or `null`.

### `Find(id)`

Returns the stored location of the member, or `null` if it does not exist.

```js
console.log(await flock.Find('dolly'));   // { id: 'dolly', lat: 39.93000105131286, lon: 32.84999817609787 }
console.log(await flock.Find('missing')); // null
```

Throws a `TypeError` if `id` is `undefined` or `null`.

### `Search(lat, lon, radius, count, unit)`

Returns the members within `radius` of the point, nearest first, each with its location and
its `distance` from the point.

- `count` is optional: return only the closest `count` members.
- `unit` is optional: the unit of `radius` and of the returned distances. One of `'m'`
  (meters, the default), `'km'`, `'mi'` (miles) or `'ft'` (feet).

```js
console.log(await flock.Search(39.92, 32.85, 20, undefined, 'km'));
// [
//   { id: 'dolly', distance: 1.1124, lat: 39.93000105131286, lon: 32.84999817609787 },
//   { id: 'shaun', distance: 11.1225, lat: 40.01999886079634, lon: 32.84999817609787 }
// ]

console.log(await flock.Search(39.92, 32.85, 2000, 1)); // the closest within 2000 meters
// [ { id: 'dolly', distance: 1112.3799, lat: 39.93000105131286, lon: 32.84999817609787 } ]
```

Returns an empty array when nothing is in range or the geo set does not exist. Throws a
`RangeError` if `radius` is not a number greater than 0, `count` is not a whole number
greater than 0, or `unit` is not one of the above.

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

## Running Redis with Docker

### Installing Docker

If you don't have Docker yet, install Docker Desktop. It includes the `docker compose`
command used below.

- **macOS**: download Docker Desktop from <https://docs.docker.com/desktop/setup/install/mac-install/>.
  Pick the build for your Mac's chip (Apple silicon or Intel), open the `.dmg` file and drag
  Docker to Applications. With Homebrew you can instead run
  `brew install --cask docker-desktop`.
- **Windows**: download Docker Desktop from <https://docs.docker.com/desktop/setup/install/windows-install/>
  and run the installer. Keep the WSL 2 option selected; the installer turns WSL 2 on if it is
  not on yet, which may ask you to restart. With winget you can instead run
  `winget install -e --id Docker.DockerDesktop`.

Start Docker Desktop and wait until it says Docker is running. Then check the install in a
terminal:

```sh
docker --version
docker compose version
```

Docker Desktop is free for personal use, education and small businesses. Larger companies
need a paid subscription; see <https://www.docker.com/pricing/>.

### Starting Redis

To run Redis on your own computer, save this file as `compose.yaml`. It starts two containers:

- `redis`: Redis 8 on port 6379. It saves data to disk, so data is kept when the container
  restarts.
- `redisinsight`: Redis Insight, a web interface for browsing and editing the data. It
  connects to the `redis` container by itself.

Both ports are open only on `127.0.0.1`, so other computers cannot reach them.

```yaml
services:
  redis:
    image: redis:8.4.5-alpine
    command:
      - redis-server
      - --appendonly
      - "yes"
      - --appendfsync
      - everysec
      - --save
      - "3600 1 300 100 60 10000"
    ports:
      - "127.0.0.1:6379:6379"
    volumes:
      - redis-data:/data
    healthcheck:
      test: ["CMD-SHELL", "redis-cli ping | grep -q PONG"]
      interval: 5s
      timeout: 3s
      retries: 10
    restart: unless-stopped

  redisinsight:
    image: redis/redisinsight:latest
    environment:
      # Adds the Redis connection automatically
      RI_REDIS_HOST: redis
      RI_REDIS_PORT: "6379"
      RI_REDIS_ALIAS: local-redis
    ports:
      - "127.0.0.1:5540:5540"
    volumes:
      - redisinsight-data:/data
    depends_on:
      redis:
        condition: service_healthy
    restart: unless-stopped

volumes:
  redis-data:
    name: redis84-data
  redisinsight-data:
    name: redisinsight-data
```

Run these commands in the folder that contains `compose.yaml`.

Start the containers in the background:

```sh
docker compose up -d
```

Check that they are running:

```sh
docker compose ps
```

Stop and remove the containers. The data stays in the volumes:

```sh
docker compose down
```

Stop the containers without removing them, and start them again later:

```sh
docker compose stop
docker compose start
```

To also delete all data, add `-v`: `docker compose down -v`.

When Redis is running, the classes in this package connect to it with the default address
`redis://localhost:6379`, so no `url` option is needed.

To see the data in a browser, open Redis Insight at <http://localhost:5540>. The connection
`local-redis` is already added.

## License

[MIT](LICENSE)
