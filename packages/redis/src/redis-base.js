const { createClient } = require('redis');

const LOCALHOST_URL = 'redis://localhost:6379';

/**
 * Internal. The connection, key_prefix and ttl handling shared by the public classes.
 * Methods starting with _ are for those classes only; they work with plain strings.
 */
class RedisBase {
  /** The connection attempt in progress, shared by calls made at the same time. */
  #connecting;

  /**
   * Uses the first valid address of: `url`, the REDIS_URL environment
   * variable, localhost.
   *
   * @param {object} [options]
   * @param {string} [options.url] Optional. Redis address, e.g. "redis://localhost:6379".
   *   If missing, blank or invalid, REDIS_URL is used, then localhost
   * @param {string} [options.key_prefix] Optional. Added to the start of every key. It is
   *   trimmed and ends with ":", which is added if missing, e.g. "shop" becomes "shop:"
   */
  constructor({ url, key_prefix = '' } = {}) {
    this.key_prefix = normalizeKeyPrefix(key_prefix);
    this.client = createClient({ url: resolveUrl(url, new.target.name) });
    // Without an error listener, a lost connection would crash the app
    this.client.on('error', console.error);
  }

  /**
   * Connects unless already connected. Optional: reads and writes call it, so use
   * it only to connect early, e.g. when the app starts.
   */
  async connect() {
    if (!this.#connecting && !this.client.isOpen) {
      this.#connecting = this.client.connect().finally(() => {
        this.#connecting = undefined;
      });
    }
    await this.#connecting;
    return this;
  }

  /**
   * Waits for running commands to finish, then disconnects. Call it once, when the
   * app shuts down, not after each read or write. A later read or write reconnects.
   */
  async close() {
    if (this.client.isOpen) await this.client.close();
  }

  /** Checks the ttl and returns the arguments for the Redis SET command. */
  _setArguments(key, text, ttl) {
    if (ttl !== undefined && (!Number.isInteger(ttl) || ttl <= 0)) {
      throw new RangeError(`ttl for key "${key}" must be a whole number of seconds greater than 0`);
    }
    const expiration = ttl === undefined ? 'KEEPTTL' : { type: 'EX', value: ttl };
    return [this.key_prefix + key, text, { expiration }];
  }

  /** Runs one SET command. */
  async _write(command) {
    await this.connect();
    await this.client.set(...command);
  }

  /** Runs several SET commands in one transaction. */
  async _writeAll(commands) {
    if (commands.length === 0) return;
    await this.connect();
    const multi = this.client.multi();
    for (const command of commands) multi.set(...command);
    await multi.exec();
  }

  /** Returns { key, text, ttl } per key, in order. `text` is undefined if the key does not exist. */
  async _readAll(keys) {
    // A string would otherwise be read as a list of one-letter keys
    if (!Array.isArray(keys)) throw new TypeError('keys must be an array');
    if (keys.length === 0) return [];
    await this.connect();
    // One transaction, so no key can change or expire between its two reads
    const multi = this.client.multi();
    for (const key of keys) {
      const fullKey = this.key_prefix + key;
      multi.get(fullKey).pTTL(fullKey);
    }
    const replies = await multi.exec();
    return keys.map((key, i) => {
      const ttlMs = replies[i * 2 + 1];
      return {
        key,
        text: replies[i * 2] ?? undefined,
        // Redis reports -1 for no expiry and -2 for a missing key
        ttl: ttlMs < 0 ? undefined : Math.ceil(ttlMs / 1000),
      };
    });
  }

  /** Deletes the keys in one transaction. Returns { key, deleted } per key, in order. */
  async _deleteAll(keys) {
    // A string would otherwise be read as a list of one-letter keys
    if (!Array.isArray(keys)) throw new TypeError('keys must be an array');
    // Check every key first; undefined would otherwise delete the key "undefined"
    for (const key of keys) {
      if (key === undefined || key === null) throw new TypeError('key is required');
    }
    if (keys.length === 0) return [];
    await this.connect();
    const multi = this.client.multi();
    // One command per key, so each reply tells whether that key existed
    for (const key of keys) multi.del(this.key_prefix + key);
    const replies = await multi.exec();
    return keys.map((key, i) => ({ key, deleted: replies[i] === 1 }));
  }
}

function normalizeKeyPrefix(keyPrefix) {
  const prefix = String(keyPrefix ?? '').trim();
  return prefix === '' || prefix.endsWith(':') ? prefix : `${prefix}:`;
}

// URLs can contain a password, so only the source and host are ever logged
function resolveUrl(passedUrl, className) {
  const candidates = [
    { source: 'passed url', url: passedUrl },
    { source: 'REDIS_URL environment variable', url: process.env.REDIS_URL },
  ];
  for (const { source, url: rawUrl } of candidates) {
    const url = String(rawUrl ?? '').trim();
    if (!url) continue;
    if (isRedisUrl(url)) {
      console.log(`${className}: using ${source} (${new URL(url).host})`);
      return url;
    }
    console.warn(`${className}: ignoring ${source}, not a valid redis:// or rediss:// URL`);
  }
  console.log(`${className}: using localhost url (${LOCALHOST_URL})`);
  return LOCALHOST_URL;
}

function isRedisUrl(value) {
  if (!URL.canParse(value)) return false;
  const { protocol, hostname } = new URL(value);
  return (protocol === 'redis:' || protocol === 'rediss:') && hostname !== '';
}

module.exports = { RedisBase };
