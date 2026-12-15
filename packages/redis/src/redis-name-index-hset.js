const { RedisBase } = require('./redis-base');

/**
 * Runs atomically in Redis. For each name in ARGV, returns its id, first giving a new
 * name the next id. Items are never deleted one by one, so the hash length is always
 * the highest id and the next id is length + 1.
 */
const ADD_SCRIPT = `
local next_id = redis.call('HLEN', KEYS[1])
local ids = {}
for i, name in ipairs(ARGV) do
  local id = redis.call('HGET', KEYS[1], name)
  if id then
    ids[i] = tonumber(id)
  else
    next_id = next_id + 1
    redis.call('HSET', KEYS[1], name, next_id)
    ids[i] = next_id
  end
end
return ids
`

/**
 * An append-only Redis hash that gives each name a number (id). Names are trimmed and
 * uppercased, so " dolly " and "DOLLY" are the same name. The first name gets id 1,
 * the next 2, and so on. A name keeps its id: items cannot be deleted one by one,
 * only all together with DeleteAll(), after which ids start again from 1.
 * The first command connects to Redis; call close() when finished, or the open
 * connection keeps Node.js running.
 */
class RedisNameIndexHashSet extends RedisBase {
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
   * Trims and uppercases a name, e.g. " dolly " becomes "DOLLY".
   *
   * @param {string} name
   * @returns {string}
   */
  static NormalizeName(name) {
    if (typeof name !== 'string') throw new TypeError('name must be a string');
    return name.trim().toUpperCase();
  }

  /**
   * Returns every item, ordered by id. An empty or missing hash returns an empty Map.
   *
   * @returns {Promise<Map<string, number>>} name -> id
   */
  async GetAllItems() {
    await this.connect();
    const reply = await this.client.hGetAll(this.#key);
    const items = Object.entries(reply).map(([name, id]) => [name, Number(id)]);
    items.sort((a, b) => a[1] - b[1]);
    return new Map(items);
  }

  /**
   * Returns the id of the name, after trimming and uppercasing it, or undefined if
   * the name was never added. A blank name returns undefined without contacting Redis.
   *
   * @param {string} name
   * @returns {Promise<number | undefined>}
   */
  async GetItem(name) {
    const normalized = RedisNameIndexHashSet.NormalizeName(name);
    if (normalized === '') return undefined;
    await this.connect();
    const id = await this.client.hGet(this.#key, normalized);
    return id === null ? undefined : Number(id);
  }

  /**
   * Same as GetItem(name): trims and uppercases the name and returns its id, or
   * undefined if not found.
   *
   * @param {string} name
   * @returns {Promise<number | undefined>}
   */
  async NameToId(name) {
    return this.GetItem(name);
  }

  /**
   * Adds the names that are not in the hash yet, giving each the next id, in the
   * order given. Names already in the hash keep their id. Runs atomically, so two
   * clients adding at the same time never get the same id. If any name is invalid,
   * nothing is added. undefined, null or an empty array returns an empty Map without
   * contacting Redis.
   *
   * @param {string[]} names
   * @returns {Promise<Map<string, number>>} normalized name -> id, for every given name
   */
  async AddItems(names) {
    if (names === undefined || names === null) return new Map();
    // A string would otherwise be read as a list of one-letter names
    if (!Array.isArray(names)) throw new TypeError('names must be an array');
    const normalized = names.map((name) => {
      const value = RedisNameIndexHashSet.NormalizeName(name);
      if (value === '') throw new TypeError('name must not be blank');
      return value;
    });
    if (normalized.length === 0) return new Map();
    await this.connect();
    const ids = await this.client.eval(ADD_SCRIPT, { keys: [this.#key], arguments: normalized });
    return new Map(normalized.map((name, i) => [name, Number(ids[i])]));
  }

  /**
   * Returns the number of names in the hash, which is also the highest id.
   * A missing hash returns 0.
   *
   * @returns {Promise<number>}
   */
  async Length() {
    await this.connect();
    return this.client.hLen(this.#key);
  }

  /**
   * Deletes the whole hash with every name in it. The next name added gets id 1.
   * A missing hash returns 0.
   *
   * @returns {Promise<number>} The number of names that were deleted
   */
  async DeleteAll() {
    await this.connect();
    // In one transaction, so no name can be added between counting and deleting
    const [count] = await this.client.multi().hLen(this.#key).del(this.#key).exec();
    return count;
  }
}

module.exports = { RedisNameIndexHashSet };
