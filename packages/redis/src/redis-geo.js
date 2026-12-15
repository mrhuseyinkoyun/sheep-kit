const { RedisBase } = require('./redis-base');

/**
 * @typedef {object} GeoPoint
 * @property {string} id
 * @property {number} lat
 * @property {number} lon
 */

/** @typedef {GeoPoint & { distance: number }} GeoSearchResult distance is in the unit given to Search */

/** @typedef {'m' | 'km' | 'mi' | 'ft'} GeoUnit */

const GEO_UNITS = ['m', 'km', 'mi', 'ft'];

/**
 * One Redis geo set (a sorted set of locations). Each instance serves one set. The
 * first command connects to Redis; call close() when finished, or the open
 * connection keeps Node.js running.
 */
class RedisGeo extends RedisBase {
  /** The Redis key of the geo set: key_prefix followed by geo_key. */
  #key;

  /**
   * @param {object} options
   * @param {string} options.geo_key Required. Instances with the same geo_key and
   *   key_prefix share the same geo set
   * @param {string} [options.url] Optional. See RedisBase
   * @param {string} [options.key_prefix] Optional. See RedisBase
   */
  constructor({ geo_key, ...options } = {}) {
    if (typeof geo_key !== 'string' || geo_key.trim() === '') {
      throw new TypeError('geo_key must be a non-empty string');
    }
    super(options);
    this.geo_key = geo_key.trim();
    this.#key = this.key_prefix + this.geo_key;
  }

  /**
   * Adds the member if it doesn't exist, otherwise updates its location.
   *
   * @param {GeoPoint} point
   * @returns {Promise<boolean>} true if a new member was added, false if an existing one was updated
   */
  async UpSert(point) {
    if (!point || typeof point !== 'object') throw new TypeError('point must be an object');
    const { id, lat, lon } = point;
    checkId(id);
    checkCoordinates(lat, lon);
    await this.connect();
    const added = await this.client.geoAdd(this.#key, { longitude: lon, latitude: lat, member: String(id) });
    return added === 1;
  }

  /**
   * Returns the stored location of the member, or null if it doesn't exist.
   *
   * @param {string} id
   * @returns {Promise<GeoPoint | null>}
   */
  async Find(id) {
    checkId(id);
    await this.connect();
    const [pos] = await this.client.geoPos(this.#key, String(id));
    if (!pos) return null;
    return { id: String(id), lat: Number(pos.latitude), lon: Number(pos.longitude) };
  }

  /**
   * Returns members within radius of the point, nearest first.
   *
   * @param {number} lat
   * @param {number} lon
   * @param {number} radius In the given unit, greater than 0
   * @param {number} [count] Optional. Limits the result to the closest N members
   * @param {GeoUnit} [unit] Optional. Unit of radius and of the returned distances:
   *   'm' (meters, default), 'km' (kilometers), 'mi' (miles) or 'ft' (feet)
   * @returns {Promise<GeoSearchResult[]>}
   */
  async Search(lat, lon, radius, count, unit = 'm') {
    checkCoordinates(lat, lon);
    if (!GEO_UNITS.includes(unit)) {
      throw new RangeError(`unit must be one of: ${GEO_UNITS.join(', ')}`);
    }
    if (!Number.isFinite(radius) || radius <= 0) {
      throw new RangeError('radius must be a number greater than 0');
    }
    if (count !== undefined && (!Number.isInteger(count) || count <= 0)) {
      throw new RangeError('count must be a whole number greater than 0');
    }
    await this.connect();
    const results = await this.client.geoSearchWith(
      this.#key,
      { longitude: lon, latitude: lat },
      { radius, unit },
      ['WITHDIST', 'WITHCOORD'],
      { SORT: 'ASC', ...(count !== undefined && { COUNT: count }) },
    );
    return results.map((r) => ({
      id: String(r.member),
      distance: Number(r.distance),
      lat: Number(r.coordinates.latitude),
      lon: Number(r.coordinates.longitude),
    }));
  }
}

// undefined would otherwise be stored or read as the member "undefined"
function checkId(id) {
  if (id === undefined || id === null) throw new TypeError('id is required');
}

function checkCoordinates(lat, lon) {
  if (!Number.isFinite(lat) || lat < -85.05112878 || lat > 85.05112878) {
    throw new RangeError('lat must be a number between -85.05112878 and 85.05112878');
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new RangeError('lon must be a number between -180 and 180');
  }
}

module.exports = { RedisGeo };
