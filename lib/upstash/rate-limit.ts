import "server-only";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

let limiters: { perMinute: Ratelimit; perDay: Ratelimit } | undefined;

function getLimiters() {
  if (limiters) return limiters;

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) {
    throw new Error("Upstash Redis REST URL and token must be configured.");
  }

  const redis = new Redis({ url, token });
  limiters = {
    perMinute: new Ratelimit({
      redis,
      limiter: Ratelimit.slidingWindow(3, "1 m"),
      prefix: "personacanvas:generation:rpm",
    }),
    perDay: new Ratelimit({
      redis,
      limiter: Ratelimit.fixedWindow(30, "1 d"),
      prefix: "personacanvas:generation:rpd",
    }),
  };
  return limiters;
}

export async function checkGenerationRateLimit(userId: string) {
  const { perMinute, perDay } = getLimiters();
  const [minute, day] = await Promise.all([perMinute.limit(userId), perDay.limit(userId)]);
  const reset = Math.max(minute.reset, day.reset);
  return {
    allowed: minute.success && day.success,
    minuteAllowed: minute.success,
    dayAllowed: day.success,
    retryAfterSeconds: Math.max(1, Math.ceil((reset - Date.now()) / 1000)),
  };
}
