import { HttpError } from "../../utils/http-error.js";

const API_BASE_URL = "https://api.alquran.cloud/v1";
const REQUEST_TIMEOUT_MS = 15_000;
const CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 128;
const responseCache = new Map();

function getCachedResponse(url) {
  const cached = responseCache.get(url);
  if (!cached) return undefined;
  if (cached.expiresAt <= Date.now()) {
    responseCache.delete(url);
    return undefined;
  }
  responseCache.delete(url);
  responseCache.set(url, cached);
  return cached.value;
}

function cacheResponse(url, value) {
  if (responseCache.size >= MAX_CACHE_ENTRIES) {
    responseCache.delete(responseCache.keys().next().value);
  }
  responseCache.set(url, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

export async function fetchAlQuranContent(path) {
  const url = `${API_BASE_URL}${path}`;
  const cached = getCachedResponse(url);
  if (cached !== undefined) return cached;

  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new HttpError(502, "AlQuran Cloud is temporarily unavailable. Please try again.");
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new HttpError(502, "AlQuran Cloud returned an invalid response.");
  }

  if (!response.ok || payload?.code !== 200 || !("data" in payload)) {
    if (response.status === 429) {
      throw new HttpError(503, "AlQuran Cloud is busy. Please try again shortly.");
    }
    throw new HttpError(502, "AlQuran Cloud could not complete this request. Please try again.");
  }

  cacheResponse(url, payload.data);
  return payload.data;
}

export function clearAlQuranCache() {
  responseCache.clear();
}
