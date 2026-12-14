const { RedisBase } = require('./redis-base');

/**
 * Publishes objects to one Redis topic and receives them, as JSON. Messages are not
 * stored: only subscribers connected at that moment get them. The first command
 * connects to Redis; call close() when finished, or the open connection keeps Node.js
 * running.
 */
class RedisPubSub extends RedisBase {
  /** The Redis channel: key_prefix followed by topic. */
  #channel;

  /** The listener given to the Redis client for each handler, needed to unsubscribe it. */
  #listeners = new WeakMap();

  /**
   * @param {object} options
   * @param {string} options.topic Required. Instances with the same topic and
   *   key_prefix receive each other's messages
   * @param {string} [options.url] Optional. See RedisBase
   * @param {string} [options.key_prefix] Optional. See RedisBase
   */
  constructor({ topic, ...options } = {}) {
    if (typeof topic !== 'string' || topic.trim() === '') {
      throw new TypeError('topic must be a non-empty string');
    }
    super(options);
    this.topic = topic.trim();
    this.#channel = this.key_prefix + this.topic;
  }

  /**
   * Sends the object to every current subscriber of the topic, including this instance.
   *
   * @param {object} object
   * @returns {Promise<number>} The number of connections that received it
   */
  async Publish(object) {
    const json = JSON.stringify(object);
    if (json === undefined) {
      throw new TypeError(`object for topic "${this.topic}" cannot be stored as JSON`);
    }
    await this.connect();
    return this.client.publish(this.#channel, json);
  }

  /**
   * Calls the handler with each object published from now on. Several handlers can be
   * subscribed; subscribing the same one again has no effect. Subscriptions survive a
   * lost connection, but messages sent meanwhile are missed.
   *
   * @param {(object: any) => any} handler May be async. Its errors are logged
   */
  async Subscribe(handler) {
    requireFunction(handler);
    let listener = this.#listeners.get(handler);
    if (!listener) {
      listener = (json) => this.#deliver(handler, json);
      this.#listeners.set(handler, listener);
    }
    await this.connect();
    await this.client.subscribe(this.#channel, listener);
  }

  /**
   * Stops calling the handler. Has no effect if it is not subscribed.
   *
   * @param {Function} handler The same function that was passed to Subscribe
   */
  async Unsubscribe(handler) {
    requireFunction(handler);
    const listener = this.#listeners.get(handler);
    // On a closed client, unsubscribe would never finish
    if (!listener || !this.client.isOpen) return;
    await this.client.unsubscribe(this.#channel, listener);
  }

  /** Stops calling all handlers of this instance. */
  async UnsubscribeAll() {
    if (this.client.isOpen) await this.client.unsubscribe(this.#channel);
  }

  /** Removes all subscriptions, then disconnects. See RedisBase. */
  async close() {
    // The client would otherwise subscribe again if a later call reconnects. Skipped
    // while Redis is unreachable, as it would wait for the connection to return
    if (this.client.isReady) await this.UnsubscribeAll();
    await super.close();
  }

  /** Logs errors instead of throwing, as they would crash the app. */
  async #deliver(handler, json) {
    try {
      await handler(JSON.parse(json));
    } catch (error) {
      console.error(`RedisPubSub: message on topic "${this.topic}" failed:`, error);
    }
  }
}

function requireFunction(handler) {
  if (typeof handler !== 'function') throw new TypeError('handler must be a function');
}

module.exports = { RedisPubSub };
