const { createClient } = require('redis');

/** Stores any JSON value in Redis, with an optional expiry time. */
class RedisCache {
  /**
   * @param {object} [options]
   * @param {string} [options.url] Redis address
   * @param {string} [options.prefix] Added to the start of every key, e.g. "shop:"
   * @param {(error: Error) => void} [options.onError] Called on connection errors
   */
  constructor({ url = 'redis://localhost:6379', prefix = '', onError = console.error } = {}) {
    this.client = createClient({ url, ...(prefix && { keyPrefix: prefix }) });
    // Without an error listener, a lost connection would crash the app
    this.client.on('error', onError);
  }

  async connect() {
    await this.client.connect();
    return this;
  }

  /** Waits for running commands to finish, then disconnects. */
  async close() {
    if (this.client.isOpen) await this.client.close();
  }

  /**
   * @param {string} key
   * @param {unknown} value Anything JSON can represent
   * @param {object} [options]
   * @param {number} [options.ttlSeconds] Delete the key after this many seconds
   */
  async set(key, value, { ttlSeconds } = {}) {
    const json = JSON.stringify(value);
    if (json === undefined) throw new TypeError('value cannot be stored as JSON');
    if (ttlSeconds === undefined) {
      await this.client.set(key, json);
      return;
    }
    if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0) {
      throw new RangeError('ttlSeconds must be a whole number greater than 0');
    }
    await this.client.set(key, json, { expiration: { type: 'EX', value: ttlSeconds } });
  }

  /** Returns the stored value, or undefined if the key does not exist. */
  async get(key) {
    const json = await this.client.get(key);
    return json === null ? undefined : JSON.parse(json);
  }

  /** Returns true if the key existed. */
  async delete(key) {
    return (await this.client.del(key)) > 0;
  }
}

module.exports = { RedisCache };
