const { RedisBase } = require('./redis-base');

/**
 * A first-in, first-out queue of objects, stored as JSON in one Redis list. Each
 * instance serves one queue. The first command connects to Redis; call close() when
 * finished, or the open connection keeps Node.js running.
 */
class RedisListQueue extends RedisBase {
  /** The Redis key of the list: key_prefix followed by queue_name. */
  #key;

  /**
   * @param {object} options
   * @param {string} options.queue_name Required. Instances with the same queue_name
   *   and key_prefix share the same queue
   * @param {string} [options.url] Optional. See RedisBase
   * @param {string} [options.key_prefix] Optional. See RedisBase
   */
  constructor({ queue_name, ...options } = {}) {
    if (typeof queue_name !== 'string' || queue_name.trim() === '') {
      throw new TypeError('queue_name must be a non-empty string');
    }
    super(options);
    this.queue_name = queue_name.trim();
    this.#key = this.key_prefix + this.queue_name;
  }

  /**
   * Returns the number of objects in the queue.
   *
   * @returns {Promise<number>}
   */
  async Length() {
    await this.connect();
    return this.client.lLen(this.#key);
  }

  /**
   * Returns true if the queue has no objects.
   *
   * @returns {Promise<boolean>}
   */
  async IsEmpty() {
    return (await this.Length()) === 0;
  }

  /**
   * Adds the object to the back of the queue.
   *
   * @param {object} object
   * @returns {Promise<number>} The length of the queue after the push
   */
  async Push(object) {
    const json = JSON.stringify(object);
    if (json === undefined) {
      throw new TypeError(`object for queue "${this.queue_name}" cannot be stored as JSON`);
    }
    await this.connect();
    return this.client.rPush(this.#key, json);
  }

  /**
   * Removes and returns the object at the front of the queue, the oldest one.
   * Two callers never get the same object.
   *
   * @returns {Promise<any>} undefined if the queue is empty
   */
  async Pop() {
    await this.connect();
    return parse(await this.client.lPop(this.#key));
  }

  /**
   * Returns the object at the front of the queue without removing it.
   *
   * @returns {Promise<any>} undefined if the queue is empty
   */
  async Peek() {
    await this.connect();
    return parse(await this.client.lIndex(this.#key, 0));
  }
}

/** Redis replies null when there is nothing to return; a stored null is the text "null". */
function parse(json) {
  return json === null ? undefined : JSON.parse(json);
}

module.exports = { RedisListQueue };
