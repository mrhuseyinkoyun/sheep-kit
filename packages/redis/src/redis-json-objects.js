const { RedisBase } = require('./redis-base');

/**
 * Reads, writes and deletes objects as JSON. The first command connects to Redis;
 * call close() when finished, or the open connection keeps Node.js running.
 */
class RedisJsonObjects extends RedisBase {
  /**
   * Stores the object as JSON, adding the key or replacing its current value.
   * Without a ttl, an existing key keeps its remaining ttl and a new key never
   * expires. Passing a ttl overrides the existing one.
   *
   * @param {string} key Written to Redis with key_prefix in front
   * @param {object} object
   * @param {number} [ttl] Delete the key after this many seconds
   */
  async WriteJsonObject(key, object, ttl) {
    await this._write(this.#setArguments(key, object, ttl));
  }

  /**
   * Stores several objects in one transaction. Each entry follows the same rules
   * as WriteJsonObject. If any entry is invalid, nothing is written.
   *
   * @param {{ key: string, object: object, ttl?: number }[]} entries ttl is in seconds
   */
  async WriteJsonObjects(entries) {
    // Check every entry before sending anything
    const commands = entries.map(({ key, object, ttl }) => this.#setArguments(key, object, ttl));
    await this._writeAll(commands);
  }

  /**
   * Reads an object together with its remaining ttl. `object` is undefined if the
   * key does not exist; `ttl` is undefined if the key does not exist or never expires.
   *
   * @param {string} key Read from Redis with key_prefix in front
   * @returns {Promise<{ object: any, ttl: number | undefined }>} ttl is in seconds, rounded up
   */
  async ReadJsonObject(key) {
    const [{ object, ttl }] = await this.ReadJsonObjects([key]);
    return { object, ttl };
  }

  /**
   * Reads several objects in one transaction. Returns one result per key, in the
   * same order, with `object` and `ttl` as in ReadJsonObject.
   *
   * @param {string[]} keys
   * @returns {Promise<{ key: string, object: any, ttl: number | undefined }[]>}
   */
  async ReadJsonObjects(keys) {
    const results = await this._readAll(keys);
    return results.map(({ key, text, ttl }) => ({
      key,
      object: text === undefined ? undefined : JSON.parse(text),
      ttl,
    }));
  }

  /**
   * Deletes an object. A key that does not exist is not an error. Throws a
   * TypeError if the key is undefined or null.
   *
   * @param {string} key Deleted from Redis with key_prefix in front
   * @returns {Promise<boolean>} true if the key was deleted, false if it did not exist
   */
  async DeleteJsonObject(key) {
    const [{ deleted }] = await this.DeleteJsonObjects([key]);
    return deleted;
  }

  /**
   * Deletes several objects in one transaction. Returns one result per key, in the
   * same order; `deleted` is false if the key did not exist. If any key is undefined
   * or null, nothing is deleted.
   *
   * @param {string[]} keys
   * @returns {Promise<{ key: string, deleted: boolean }[]>}
   */
  async DeleteJsonObjects(keys) {
    return this._deleteAll(keys);
  }

  /** Checks the values and returns the arguments for the Redis SET command. */
  #setArguments(key, object, ttl) {
    const json = JSON.stringify(object);
    if (json === undefined) throw new TypeError(`object for key "${key}" cannot be stored as JSON`);
    return this._setArguments(key, json, ttl);
  }
}

module.exports = { RedisJsonObjects };
