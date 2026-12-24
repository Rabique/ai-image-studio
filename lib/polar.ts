import "server-only";
import type { BillingProductKey } from "./billing/catalog";

export type PolarEnvironment = "sandbox" | "production";

export class PolarConfigurationError extends Error {}

export class PolarApiError extends Error {
  constructor(readonly status: number) {
    super(`Polar API returned HTTP ${status}.`);
  }
}

const productEnvironmentNames: Record<BillingProductKey, string> = {
  start: "POLAR_PRODUCT_START",
  standard: "POLAR_PRODUCT_STANDARD",
  premium: "POLAR_PRODUCT_PREMIUM",
  topup: "POLAR_PRODUCT_TOPUP",
};

function getEnvironment(): PolarEnvironment {
  const environment = process.env.POLAR_ENVIRONMENT ?? "sandbox";
  if (environment !== "sandbox" && environment !== "production") {
    throw new PolarConfigurationError("POLAR_ENVIRONMENT must be sandbox or production.");
  }
  return environment;
}

export function getPolarProductId(key: BillingProductKey) {
  const productId = process.env[productEnvironmentNames[key]];
  if (!productId) {
    throw new PolarConfigurationError(`${productEnvironmentNames[key]} must be configured.`);
  }
  return productId;
}

export function getPolarProductKey(productId: string | null | undefined): BillingProductKey | null {
  if (!productId) return null;
  for (const key of Object.keys(productEnvironmentNames) as BillingProductKey[]) {
    const configuredId = process.env[productEnvironmentNames[key]];
    if (configuredId && configuredId === productId) return key;
  }
  return null;
}

export function getAppUrl() {
  const value = process.env.APP_URL;
  if (!value) throw new PolarConfigurationError("APP_URL must be configured.");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PolarConfigurationError("APP_URL must be a valid absolute URL.");
  }
  if (url.protocol !== "https:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
    throw new PolarConfigurationError("APP_URL must use HTTPS outside local development.");
  }
  return url.origin;
}

export async function polarRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = process.env.POLAR_ACCESS_TOKEN;
  if (!token) throw new PolarConfigurationError("POLAR_ACCESS_TOKEN must be configured.");

  const environment = getEnvironment();
  const baseUrl = environment === "sandbox" ? "https://sandbox-api.polar.sh" : "https://api.polar.sh";
  const response = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "Polar-Version": "2026-10",
      ...init.headers,
    },
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  if (!response.ok) throw new PolarApiError(response.status);
  return await response.json() as T;
}

export function getPolarWebhookSecret() {
  const secret = process.env.POLAR_WEBHOOK_SECRET;
  if (!secret) throw new PolarConfigurationError("POLAR_WEBHOOK_SECRET must be configured.");
  return secret;
}

export function getPolarEnvironment() {
  return getEnvironment();
}
