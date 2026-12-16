const { RedisJsonObjects } = require('./redis-json-objects');

/**
 * A JSON object in Redis holding one or more named maps, each mapping a name to a
 * number (index), e.g. with maps ["nodes", "kpis"]:
 *
 *   { "nodes": { "NODE-01": 0, "NODE-02": 1 }, "kpis": { "QUERY_BY_CLUSTER": 0 } }
 *
 * The constructor starts reading the object from Redis; await ready before using
 * redis_json_maps. If the key does not exist, redis_json_maps starts as an empty
 * map for each name in maps, e.g. { "nodes": {}, "kpis": {} }.
 * An instance is read only unless created with read_only: false.
 * Call close() when finished, or the open connection keeps Node.js running.
 */
class RedisJsonNameIndexMap {
  /** Set by the constructor and never changed; see the read_only getter. */
  #read_only;
  /** Names added by AddNameToMap that SaveToRedis has not written yet. */
  #unsaved_additions = 0;
  /** The last SaveToRedis call; the next one waits for it, so saves never overlap. */
  #saving = Promise.resolve();

  /**
   * @param {object} options
   * @param {string} options.redis_key Required. The key of the JSON object, without key_prefix
   * @param {string[]} options.maps Required. The top level names of the object, e.g. ["nodes", "kpis"]
   * @param {string} [options.key_prefix] Optional. See RedisBase
   * @param {string} [options.url] Optional. See RedisBase
   * @param {boolean} [options.read_only=true] Optional. While true, AddNameToMap and
   *   SaveToRedis throw, and redis_json_maps and its maps are frozen
   */
  constructor({ redis_key, maps, key_prefix, url, read_only = true } = {}) {
    if (typeof redis_key !== 'string' || redis_key.trim() === '') {
      throw new TypeError('redis_key must be a non-empty string');
    }
    if (!Array.isArray(maps) || maps.length === 0) {
      throw new TypeError('maps must be a non-empty array of strings');
    }
    for (const map of maps) {
      if (typeof map !== 'string' || map.trim() === '') {
        throw new TypeError('each map name must be a non-empty string');
      }
    }
    if (typeof read_only !== 'boolean') {
      throw new TypeError('read_only must be true or false');
    }

    this.redis_key = redis_key.trim();
    this.maps = maps.map((map) => map.trim());
    this.#read_only = read_only;
    this.redis_json_objects = new RedisJsonObjects({ url, key_prefix });

    /** @type {Record<string, Record<string, number>> | undefined} Set once ready resolves */
    this.redis_json_maps = undefined;

    /**
     * Resolves with this instance once redis_json_maps is read from Redis, or
     * rejects if the read fails.
     *
     * @type {Promise<RedisJsonNameIndexMap>}
     */
    this.ready = this.redis_json_objects.ReadJsonObject(this.redis_key).then(({ object }) => {
      this.redis_json_maps = this.#withAllMaps(object);
      return this;
    });
    // A failed read is reported to whoever awaits ready; without this, it would
    // also crash the app as an unhandled rejection when nobody awaits it.
    this.ready.catch(() => {});
  }

  /** true if this instance does not allow changing the maps or saving them. */
  get read_only() {
    return this.#read_only;
  }

  /** Disconnects from Redis. A later read or write reconnects. */
  async close() {
    await this.redis_json_objects.close();
  }

  /**
   * Returns the name whose value is index in the given map, e.g. with
   * { "nodes": { "NODE-01": 0, "NODE-02": 1 } }, GetNameOfIndex("nodes", 1) returns "NODE-02".
   * The reverse of GetIndexOfName. Await ready before calling.
   *
   * @param {string} map_name One of this.maps
   * @param {number} index An integer, 0 or higher
   * @returns {string | undefined} The name, or undefined if no name has that index
   */
  GetNameOfIndex(map_name, index) {
    if (!this.maps.includes(map_name)) {
      throw new TypeError(`map_name must be one of: ${this.maps.join(', ')}`);
    }
    if (!Number.isInteger(index) || index < 0) {
      throw new TypeError('index must be an integer, 0 or higher');
    }
    if (this.redis_json_maps === undefined) {
      throw new Error('redis_json_maps is not read yet; await ready first');
    }

    const map = this.redis_json_maps[map_name];
    return Object.keys(map).find((name) => map[name] === index);
  }

  /**
   * Returns the index of name in the given map, e.g. with
   * { "nodes": { "NODE-01": 0, "NODE-02": 1 } }, GetIndexOfName("nodes", "NODE-02") returns 1.
   * The reverse of GetNameOfIndex. Await ready before calling.
   *
   * @param {string} map_name One of this.maps
   * @param {string} name The name to look up
   * @returns {number | undefined} The index, or undefined if the map has no such name
   */
  GetIndexOfName(map_name, name) {
    if (!this.maps.includes(map_name)) {
      throw new TypeError(`map_name must be one of: ${this.maps.join(', ')}`);
    }
    if (typeof name !== 'string') {
      throw new TypeError('name must be a string');
    }
    if (this.redis_json_maps === undefined) {
      throw new Error('redis_json_maps is not read yet; await ready first');
    }

    const map = this.redis_json_maps[map_name];
    return Object.hasOwn(map, name) ? map[name] : undefined;
  }

  /**
   * Returns all name:index pairs of the given map, e.g. with
   * { "nodes": { "NODE-01": 0, "NODE-02": 1 } }, GetMap("nodes") returns
   * { "NODE-01": 0, "NODE-02": 1 }. The result is a copy: changing it does not
   * change redis_json_maps. Await ready before calling.
   *
   * @param {string} map_name One of this.maps
   * @returns {Record<string, number>} The pairs; an empty object if the map has none
   */
  GetMap(map_name) {
    if (!this.maps.includes(map_name)) {
      throw new TypeError(`map_name must be one of: ${this.maps.join(', ')}`);
    }
    if (this.redis_json_maps === undefined) {
      throw new Error('redis_json_maps is not read yet; await ready first');
    }

    return { ...this.redis_json_maps[map_name] };
  }

  /**
   * Returns each map name with the number of names in it, e.g. with
   * { "nodes": { "NODE-01": 0, "NODE-02": 1 }, "kpis": { "QUERY_BY_CLUSTER": 0 } },
   * GetStats() returns { "nodes": 2, "kpis": 1 }. Lists the names in this.maps,
   * in that order. Await ready before calling.
   *
   * @returns {Record<string, number>}
   */
  GetStats() {
    if (this.redis_json_maps === undefined) {
      throw new Error('redis_json_maps is not read yet; await ready first');
    }

    return Object.fromEntries(
      this.maps.map((map_name) => [map_name, Object.keys(this.redis_json_maps[map_name]).length])
    );
  }

  /**
   * Adds name to the given map with the next free index and returns that index.
   * If the map already has name, nothing changes and its index is returned.
   * name is trimmed; its casing is kept. The next index is one more than the
   * highest index in the map, which is the map's length when the indexes are
   * 0, 1, 2, ... without gaps. Changes redis_json_maps only; call SaveToRedis
   * to write it. Await ready before calling.
   *
   * @param {string} map_name One of this.maps
   * @param {string} name The name to add; must not be empty after trimming
   * @returns {number} The index of name in the map
   */
  AddNameToMap(map_name, name) {
    this.#throwIfReadOnly('AddNameToMap');
    if (!this.maps.includes(map_name)) {
      throw new TypeError(`map_name must be one of: ${this.maps.join(', ')}`);
    }
    if (typeof name !== 'string' || name.trim() === '') {
      throw new TypeError('name must be a non-empty string');
    }
    if (this.redis_json_maps === undefined) {
      throw new Error('redis_json_maps is not read yet; await ready first');
    }

    const map = this.redis_json_maps[map_name];
    const trimmed_name = name.trim();
    if (Object.hasOwn(map, trimmed_name)) {
      return map[trimmed_name];
    }

    const indexes = Object.values(map).filter((index) => Number.isInteger(index));
    const next_index = indexes.length === 0 ? 0 : Math.max(...indexes) + 1;
    map[trimmed_name] = next_index;
    this.#unsaved_additions += 1;
    return next_index;
  }

  /**
   * Writes redis_json_maps to Redis under redis_key, replacing the stored object,
   * but only if AddNameToMap added a name since the last save; otherwise Redis is
   * not contacted. An existing ttl on the key is kept. Await ready before calling.
   *
   * @returns {Promise<number>} The number of names added since the last save; 0 if nothing was written
   */
  async SaveToRedis() {
    this.#throwIfReadOnly('SaveToRedis');
    if (this.redis_json_maps === undefined) {
      throw new Error('redis_json_maps is not read yet; await ready first');
    }
    const save = this.#saving.then(() => this.#save());
    // A failed save is reported to its caller; the next save still runs
    this.#saving = save.catch(() => {});
    return save;
  }

  /** Throws if this instance was created read only. */
  #throwIfReadOnly(method_name) {
    if (this.#read_only) {
      throw new Error(`${method_name} is not allowed: this instance was created with read_only true`);
    }
  }

  /** Writes redis_json_maps if names were added since the last save; returns how many. */
  async #save() {
    const added = this.#unsaved_additions;
    if (added === 0) return 0;
    // WriteJsonObject turns the object into JSON before its first await, so names
    // added while the write is in flight are not in it and stay counted for the next save
    await this.redis_json_objects.WriteJsonObject(this.redis_key, this.redis_json_maps);
    this.#unsaved_additions -= added;
    return added;
  }

  /**
   * Returns the object read from Redis with an empty map added for each missing
   * name; frozen, with its maps, when read only.
   */
  #withAllMaps(object) {
    const result = object !== null && typeof object === 'object' && !Array.isArray(object) ? object : {};
    for (const map of this.maps) {
      if (result[map] === null || typeof result[map] !== 'object' || Array.isArray(result[map])) {
        result[map] = {};
      }
    }
    if (this.#read_only) {
      // Block direct changes too: assignments are ignored, or throw in strict mode code
      for (const map of Object.values(result)) {
        if (map !== null && typeof map === 'object') Object.freeze(map);
      }
      Object.freeze(result);
    }
    return result;
  }
}

module.exports = { RedisJsonNameIndexMap };
