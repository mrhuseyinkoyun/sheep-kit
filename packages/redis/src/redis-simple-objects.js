const { RedisBase } = require('./redis-base');

/**
 * Reads and writes strings, numbers and booleans as plain text, without JSON.
 * Values are always read back as strings, e.g. 42 becomes "42". The first read or
 * write connects to Redis; call close() when finished, or the open connection
 * keeps Node.js running.
 */
class RedisSimpleObjects extends RedisBase {
  /**
   * Stores the value as plain text, adding the key or replacing its current value.
   * Without a ttl, an existing key keeps its remaining ttl and a new key never
   * expires. Passing a ttl overrides the existing one.
   *
   * @param {string} key Written to Redis with key_prefix in front
   * @param {string | number | boolean} value
   * @param {number} [ttl] Delete the key after this many seconds
   */
  async WriteSimpleObject(key, value, ttl) {
    await this._write(this.#setArguments(key, value, ttl));
  }

  /**
   * Stores several values in one transaction. Each entry follows the same rules
   * as WriteSimpleObject. If any entry is invalid, nothing is written.
   *
   * @param {{ key: string, value: string | number | boolean, ttl?: number }[]} entries ttl is in seconds
   */
  async WriteSimpleObjects(entries) {
    // Check every entry before sending anything
    const commands = entries.map(({ key, value, ttl }) => this.#setArguments(key, value, ttl));
    await this._writeAll(commands);
  }

  /**
   * Reads a value together with its remaining ttl. `value` is undefined if the
   * key does not exist; `ttl` is undefined if the key does not exist or never expires.
   *
   * @param {string} key Read from Redis with key_prefix in front
   * @returns {Promise<{ value: string | undefined, ttl: number | undefined }>} ttl is in seconds, rounded up
   */
  async ReadSimpleObject(key) {
    const [{ value, ttl }] = await this.ReadSimpleObjects([key]);
    return { value, ttl };
  }

  /**
   * Reads several values in one transaction. Returns one result per key, in the
   * same order, with `value` and `ttl` as in ReadSimpleObject.
   *
   * @param {string[]} keys
   * @returns {Promise<{ key: string, value: string | undefined, ttl: number | undefined }[]>}
   */
  async ReadSimpleObjects(keys) {
    const results = await this._readAll(keys);
    return results.map(({ key, text, ttl }) => ({ key, value: text, ttl }));
  }

  /** Checks the values and returns the arguments for the Redis SET command. */
  #setArguments(key, value, ttl) {
    if (!['string', 'number', 'boolean'].includes(typeof value) || Number.isNaN(value)) {
      throw new TypeError(`value for key "${key}" must be a string, number or boolean`);
    }
    return this._setArguments(key, String(value), ttl);
  }
}

module.exports = { RedisSimpleObjects };
