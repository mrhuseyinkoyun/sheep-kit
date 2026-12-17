// Type definitions for @sheep-kit/redis. Keep in step with the classes in this folder.
import type { RedisClientType } from 'redis';

/** Options every class accepts. */
export interface RedisBaseOptions {
  /**
   * Redis address, e.g. "redis://localhost:6379". If missing, blank or invalid,
   * the REDIS_URL environment variable is used, then localhost.
   */
  url?: string;
  /**
   * Added to the start of every key. It is trimmed and ends with ":", which is
   * added if missing, e.g. "shop" becomes "shop:".
   */
  key_prefix?: string;
}

/**
 * The connection and key_prefix handling shared by the classes. Not exported at
 * runtime: use one of the classes that extend it.
 */
declare abstract class RedisBase {
  constructor(options?: RedisBaseOptions);

  /** The normalized key_prefix: empty, or ending with ":". */
  key_prefix: string;
  /** The underlying node-redis client. */
  client: RedisClientType;

  /**
   * Connects unless already connected. Optional: reads and writes call it, so use
   * it only to connect early, e.g. when the app starts.
   */
  connect(): Promise<this>;

  /**
   * Waits for running commands to finish, then disconnects. Call it once, when the
   * app shuts down. A later read or write reconnects.
   */
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// RedisGeo

export interface GeoPoint {
  id: string;
  lat: number;
  lon: number;
}

/** A search result; distance is in the unit given to Search. */
export interface GeoSearchResult extends GeoPoint {
  distance: number;
}

/** 'm' (meters), 'km' (kilometers), 'mi' (miles) or 'ft' (feet). */
export type GeoUnit = 'm' | 'km' | 'mi' | 'ft';

export interface RedisGeoOptions extends RedisBaseOptions {
  /** Instances with the same geo_key and key_prefix share the same geo set. */
  geo_key: string;
}

/** One Redis geo set (a sorted set of locations). */
export declare class RedisGeo extends RedisBase {
  constructor(options: RedisGeoOptions);

  readonly geo_key: string;

  /**
   * Adds the member if it doesn't exist, otherwise updates its location.
   * @returns true if a new member was added, false if an existing one was updated
   */
  UpSert(point: GeoPoint): Promise<boolean>;

  /** Returns the stored location of the member, or null if it doesn't exist. */
  Find(id: string): Promise<GeoPoint | null>;

  /**
   * Returns members within radius of the point, nearest first.
   * @param radius In the given unit, greater than 0
   * @param count Limits the result to the closest N members
   * @param unit Unit of radius and of the returned distances; default 'm'
   */
  Search(lat: number, lon: number, radius: number, count?: number, unit?: GeoUnit): Promise<GeoSearchResult[]>;
}

// ---------------------------------------------------------------------------
// RedisHashSet

export interface RedisHashSetOptions extends RedisBaseOptions {
  /** Instances with the same hashset_key and key_prefix share the same hash. */
  hashset_key: string;
}

/**
 * One Redis hash whose fields (hskey) are strings and whose values (hsvalue) are
 * stored as JSON. T is the type of hsvalue.
 */
export declare class RedisHashSet<T = any> extends RedisBase {
  constructor(options: RedisHashSetOptions);

  readonly hashset_key: string;

  /** Returns every item of the hash. An empty or missing hash returns an empty Map. */
  GetAllItems(): Promise<Map<string, T>>;

  /** Returns the number of items in the hash. A missing hash returns 0. */
  Length(): Promise<number>;

  /**
   * Returns the items with the given hskeys, in the same order. An hskey that does
   * not exist maps to undefined.
   */
  GetItems(hskeys: string[] | null | undefined): Promise<Map<string, T | undefined>>;

  /**
   * Stores each hsvalue as JSON under its hskey, in one command.
   * @returns The number of hskeys that were added, not replaced
   */
  SetItems(items: Map<string, T> | null | undefined): Promise<number>;

  /**
   * Deletes the items with the given hskeys in one command.
   * @returns The number of items that existed and were deleted
   */
  DeleteItems(hskeys: string[] | null | undefined): Promise<number>;

  /**
   * Deletes the whole hash with every item in it.
   * @returns The number of items that were deleted
   */
  DeleteAll(): Promise<number>;
}

// ---------------------------------------------------------------------------
// RedisNameIndexHashSet

export type RedisNameIndexHashSetOptions = RedisHashSetOptions;

/**
 * An append-only Redis hash that gives each name a number (id), starting from 1.
 * Names are trimmed and uppercased.
 */
export declare class RedisNameIndexHashSet extends RedisBase {
  constructor(options: RedisNameIndexHashSetOptions);

  readonly hashset_key: string;

  /** Trims and uppercases a name, e.g. " dolly " becomes "DOLLY". */
  static NormalizeName(name: string): string;

  /** Returns every item, ordered by id: name -> id. */
  GetAllItems(): Promise<Map<string, number>>;

  /** Returns the id of the normalized name, or undefined if it was never added. */
  GetItem(name: string): Promise<number | undefined>;

  /** Same as GetItem(name). */
  NameToId(name: string): Promise<number | undefined>;

  /**
   * Adds the names that are not in the hash yet, giving each the next id, atomically.
   * @returns normalized name -> id, for every given name
   */
  AddItems(names: string[] | null | undefined): Promise<Map<string, number>>;

  /** Returns the number of names in the hash, which is also the highest id. */
  Length(): Promise<number>;

  /**
   * Deletes the whole hash. The next name added gets id 1.
   * @returns The number of names that were deleted
   */
  DeleteAll(): Promise<number>;
}

// ---------------------------------------------------------------------------
// RedisJsonObjects

export interface JsonObjectEntry<T = any> {
  key: string;
  object: T;
  /** Seconds until the key is deleted. */
  ttl?: number;
}

export interface JsonObjectReadResult<T = any> {
  /** undefined if the key does not exist. */
  object: T | undefined;
  /** Seconds, rounded up; undefined if the key does not exist or never expires. */
  ttl: number | undefined;
}

export interface DeleteResult {
  key: string;
  /** false if the key did not exist. */
  deleted: boolean;
}

/** Reads, writes and deletes objects as JSON. */
export declare class RedisJsonObjects extends RedisBase {
  constructor(options?: RedisBaseOptions);

  /**
   * Stores the object as JSON. Without a ttl, an existing key keeps its remaining
   * ttl and a new key never expires.
   * @param ttl Delete the key after this many seconds
   */
  WriteJsonObject(key: string, object: unknown, ttl?: number): Promise<void>;

  /** Stores several objects in one transaction. If any entry is invalid, nothing is written. */
  WriteJsonObjects(entries: JsonObjectEntry[]): Promise<void>;

  /** Reads an object together with its remaining ttl. */
  ReadJsonObject<T = any>(key: string): Promise<JsonObjectReadResult<T>>;

  /** Reads several objects in one transaction, one result per key, in order. */
  ReadJsonObjects<T = any>(keys: string[]): Promise<Array<JsonObjectReadResult<T> & { key: string }>>;

  /** Deletes an object. @returns true if the key was deleted, false if it did not exist */
  DeleteJsonObject(key: string): Promise<boolean>;

  /** Deletes several objects in one transaction, one result per key, in order. */
  DeleteJsonObjects(keys: string[]): Promise<DeleteResult[]>;
}

// ---------------------------------------------------------------------------
// RedisSimpleObjects

export type SimpleValue = string | number | boolean;

export interface SimpleObjectEntry {
  key: string;
  value: SimpleValue;
  /** Seconds until the key is deleted. */
  ttl?: number;
}

export interface SimpleObjectReadResult {
  /** Always read back as a string; undefined if the key does not exist. */
  value: string | undefined;
  /** Seconds, rounded up; undefined if the key does not exist or never expires. */
  ttl: number | undefined;
}

/** Reads, writes and deletes strings, numbers and booleans as plain text. */
export declare class RedisSimpleObjects extends RedisBase {
  constructor(options?: RedisBaseOptions);

  /**
   * Stores the value as plain text. Without a ttl, an existing key keeps its
   * remaining ttl and a new key never expires.
   * @param ttl Delete the key after this many seconds
   */
  WriteSimpleObject(key: string, value: SimpleValue, ttl?: number): Promise<void>;

  /** Stores several values in one transaction. If any entry is invalid, nothing is written. */
  WriteSimpleObjects(entries: SimpleObjectEntry[]): Promise<void>;

  /** Reads a value together with its remaining ttl. */
  ReadSimpleObject(key: string): Promise<SimpleObjectReadResult>;

  /** Reads several values in one transaction, one result per key, in order. */
  ReadSimpleObjects(keys: string[]): Promise<Array<SimpleObjectReadResult & { key: string }>>;

  /** Deletes a value. @returns true if the key was deleted, false if it did not exist */
  DeleteSimpleObject(key: string): Promise<boolean>;

  /** Deletes several values in one transaction, one result per key, in order. */
  DeleteSimpleObjects(keys: string[]): Promise<DeleteResult[]>;
}

// ---------------------------------------------------------------------------
// RedisListQueue

export interface RedisListQueueOptions extends RedisBaseOptions {
  /** Instances with the same queue_name and key_prefix share the same queue. */
  queue_name: string;
}

/** A first-in, first-out queue of objects stored as JSON in one Redis list. T is the item type. */
export declare class RedisListQueue<T = any> extends RedisBase {
  constructor(options: RedisListQueueOptions);

  readonly queue_name: string;

  /** Returns the number of objects in the queue. */
  Length(): Promise<number>;

  /** Returns true if the queue has no objects. */
  IsEmpty(): Promise<boolean>;

  /** Adds the object to the back of the queue. @returns The length of the queue after the push */
  Push(object: T): Promise<number>;

  /** Removes and returns the oldest object; undefined if the queue is empty. */
  Pop(): Promise<T | undefined>;

  /** Returns the oldest object without removing it; undefined if the queue is empty. */
  Peek(): Promise<T | undefined>;
}

// ---------------------------------------------------------------------------
// RedisPubSub

export interface RedisPubSubOptions extends RedisBaseOptions {
  /** Instances with the same topic and key_prefix receive each other's messages. */
  topic: string;
}

/** Publishes objects to one Redis topic and receives them, as JSON. T is the message type. */
export declare class RedisPubSub<T = any> extends RedisBase {
  constructor(options: RedisPubSubOptions);

  readonly topic: string;

  /** Sends the object to every current subscriber. @returns The number of connections that received it */
  Publish(object: T): Promise<number>;

  /**
   * Calls the handler with each object published from now on. Subscribing the same
   * handler again has no effect. The handler may be async; its errors are logged.
   */
  Subscribe(handler: (object: T) => unknown): Promise<void>;

  /** Stops calling the handler. Has no effect if it is not subscribed. */
  Unsubscribe(handler: (object: T) => unknown): Promise<void>;

  /** Stops calling all handlers of this instance. */
  UnsubscribeAll(): Promise<void>;
}

// ---------------------------------------------------------------------------
// RedisJsonNameIndexMap

export interface RedisJsonNameIndexMapOptions extends RedisBaseOptions {
  /** The key of the JSON object, without key_prefix. */
  redis_key: string;
  /** The top level names of the object, e.g. ["nodes", "kpis"]. */
  maps: string[];
  /**
   * Default true. While true, AddNameToMap and SaveToRedis throw, and
   * redis_json_maps and its maps are frozen.
   */
  read_only?: boolean;
}

/**
 * A JSON object in Redis holding named maps of name -> index. Await `ready` before
 * calling the methods.
 */
export declare class RedisJsonNameIndexMap {
  constructor(options: RedisJsonNameIndexMapOptions);

  readonly redis_key: string;
  readonly maps: string[];
  readonly redis_json_objects: RedisJsonObjects;
  /** undefined until ready resolves. */
  redis_json_maps: Record<string, Record<string, number>> | undefined;
  /** Resolves with this instance once redis_json_maps is read, or rejects if the read fails. */
  readonly ready: Promise<this>;
  /** true if this instance does not allow changing the maps or saving them. */
  readonly read_only: boolean;

  /** Disconnects from Redis. A later read or write reconnects. */
  close(): Promise<void>;

  /** Returns the name whose value is index in the map, or undefined. */
  GetNameOfIndex(map_name: string, index: number): string | undefined;

  /** Returns the index of name in the map, or undefined. */
  GetIndexOfName(map_name: string, name: string): number | undefined;

  /** Returns a copy of all name -> index pairs of the map. */
  GetMap(map_name: string): Record<string, number>;

  /** Returns each map name with the number of names in it. */
  GetStats(): Record<string, number>;

  /**
   * Adds name to the map with the next free index and returns that index, or
   * returns its existing index. Call SaveToRedis to write it.
   */
  AddNameToMap(map_name: string, name: string): number;

  /**
   * Writes redis_json_maps to Redis if names were added since the last save.
   * @returns The number of names added since the last save; 0 if nothing was written
   */
  SaveToRedis(): Promise<number>;
}

export {};
