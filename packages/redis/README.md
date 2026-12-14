# @sheep-kit/redis

Redis helper classes for Node.js.

```bash
npm install @sheep-kit/redis
```

## RedisCache

Stores any JSON value, with an optional expiry time.

```js
const { RedisCache } = require('@sheep-kit/redis');

async function main() {
  const cache = new RedisCache({ url: 'redis://localhost:6379', prefix: 'shop:' });
  await cache.connect();

  await cache.set('user:1', { name: 'Dolly' }, { ttlSeconds: 60 });
  console.log(await cache.get('user:1')); // { name: 'Dolly' }
  await cache.delete('user:1');

  await cache.close();
}

main();
```

`get` returns `undefined` when the key does not exist.
For any other Redis command, use `cache.client`, the underlying
[redis](https://www.npmjs.com/package/redis) client.

## License

[MIT](LICENSE)
