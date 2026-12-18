import { Redis } from "ioredis";
import { env } from "../config";

/** General-purpose connection (commands, registry, rate limits). */
export const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });

/** BullMQ needs its own connections with maxRetriesPerRequest = null. */
export function createRedisConnection(): Redis {
  return new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
}
