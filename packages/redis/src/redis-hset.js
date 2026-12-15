const { RedisBase } = require('./redis-base');

/**
 * One Redis hash whose fields (hskey) are strings and whose values (hsvalue) are
 * objects stored as JSON. Each instance serves one hash. The first command connects
 * to Redis; call close() when finished, or the open connection keeps Node.js running.
 */
class RedisHashSet extends RedisBase {
  /** The Redis key of the hash: key_prefix followed by hashset_key. */
  #key;

  /**
   * @param {object} options
   * @param {string} options.hashset_key Required. Instances with the same hashset_key
   *   and key_prefix share the same hash
   * @param {string} [options.url] Optional. See RedisBase
   * @param {string} [options.key_prefix] Optional. See RedisBase
   */
  constructor({ hashset_key, ...options } = {}) {
    if (typeof hashset_key !== 'string' || hashset_key.trim() === '') {
      throw new TypeError('hashset_key must be a non-empty string');
    }
    super(options);
    this.hashset_key = hashset_key.trim();
    this.#key = this.key_prefix + this.hashset_key;
  }

  /**
   * Returns every item of the hash. An empty or missing hash returns an empty Map.
   *
   * @returns {Promise<Map<string, any>>} hskey -> hsvalue
   */
  async GetAllItems() {
    await this.connect();
    const reply = await this.client.hGetAll(this.#key);
    const items = new Map();
    for (const [hskey, text] of Object.entries(reply)) items.set(hskey, JSON.parse(text));
    return items;
  }

  /**
   * Returns the number of items in the hash. A missing hash returns 0.
   *
   * @returns {Promise<number>}
   */
  async Length() {
    await this.connect();
    return this.client.hLen(this.#key);
  }

  /**
   * Returns the items with the given hskeys, in the same order. An hskey that does
   * not exist maps to undefined. undefined, null or an empty array returns an empty
   * Map without contacting Redis.
   *
   * @param {string[]} hskeys
   * @returns {Promise<Map<string, any>>} hskey -> hsvalue, or undefined if not found
   */
  async GetItems(hskeys) {
    if (hskeys === undefined || hskeys === null) return new Map();
    // A string would otherwise be read as a list of one-letter hskeys
    if (!Array.isArray(hskeys)) throw new TypeError('hskeys must be an array');
    for (const hskey of hskeys) checkHskey(hskey);
    if (hskeys.length === 0) return new Map();
    await this.connect();
    const texts = await this.client.hmGet(this.#key, hskeys.map(String));
    return new Map(
      hskeys.map((hskey, i) => [hskey, texts[i] === null ? undefined : JSON.parse(texts[i])]),
    );
  }

  /**
   * Stores each hsvalue as JSON under its hskey, adding the item or replacing its
   * current value, in one command. If any item is invalid, nothing is written.
   * undefined, null or an empty Map writes nothing and returns 0.
   *
   * @param {Map<string, any>} items hskey -> hsvalue
   * @returns {Promise<number>} The number of hskeys that were added, not replaced
   */
  async SetItems(items) {
    if (items === undefined || items === null) return 0;
    if (!(items instanceof Map)) throw new TypeError('items must be a Map of hskey -> hsvalue');
    if (items.size === 0) return 0;
    // Check every item before sending anything
    const fields = new Map();
    for (const [hskey, hsvalue] of items) {
      checkHskey(hskey);
      const json = JSON.stringify(hsvalue);
      if (json === undefined) {
        throw new TypeError(`hsvalue for hskey "${hskey}" cannot be stored as JSON`);
      }
      fields.set(String(hskey), json);
    }
    await this.connect();
    return this.client.hSet(this.#key, fields);
  }

  /**
   * Deletes the items with the given hskeys in one command. An hskey that does not
   * exist is ignored. If any hskey is undefined or null, nothing is deleted.
   * undefined, null or an empty array deletes nothing and returns 0.
   *
   * @param {string[]} hskeys
   * @returns {Promise<number>} The number of items that existed and were deleted
   */
  async DeleteItems(hskeys) {
    if (hskeys === undefined || hskeys === null) return 0;
    // A string would otherwise be read as a list of one-letter hskeys
    if (!Array.isArray(hskeys)) throw new TypeError('hskeys must be an array');
    for (const hskey of hskeys) checkHskey(hskey);
    if (hskeys.length === 0) return 0;
    await this.connect();
    return this.client.hDel(this.#key, hskeys.map(String));
  }

  /**
   * Deletes the whole hash with every item in it. A missing hash returns 0.
   *
   * @returns {Promise<number>} The number of items that were deleted
   */
  async DeleteAll() {
    await this.connect();
    // In one transaction, so no item can be added between counting and deleting
    const [count] = await this.client.multi().hLen(this.#key).del(this.#key).exec();
    return count;
  }
}

// undefined would otherwise be stored or read as the hskey "undefined"
function checkHskey(hskey) {
  if (hskey === undefined || hskey === null) throw new TypeError('hskey is required');
}

module.exports = { RedisHashSet };
