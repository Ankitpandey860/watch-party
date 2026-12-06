import { AUTHORIZATION_BASES, MEDIA_TYPES } from "./contract.js";

/**
 * The standard response format. Whatever an adapter returns, clients only ever see these shapes.
 *
 * MediaItem   { id, providerId, mediaId, title, description, posterUrl, releaseYear, mediaType, license? }
 *   id = `${providerId}:${mediaId}` (globally unique, safe to put in a URL)
 * MediaSource { id, label, playbackUrl, quality?, mimeType?, authorization: { basis, license?, licenseUrl?, attribution? } }
 *
 * Only https URLs survive; text is stripped of markup and length-limited; anything malformed is dropped
 * (never "repaired" into something misleading). A source with no valid authorization basis is dropped.
 */

const TITLE_MAX = 200;
const DESC_MAX = 1200;
const URL_MAX = 2048;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._~:@+-]{0,199}$/;
export const PROVIDER_ID_RE = /^[a-z][a-z0-9_]{0,39}$/;

/** Plain text from possibly-HTML provider text (arrays are joined). Never returns markup. */
export function cleanText(value, max) {
  let s = Array.isArray(value) ? value.filter((v) => typeof v === "string").join(" ") : value;
  if (typeof s !== "string") return "";
  s = s
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&#0*39;/g, "'")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s;
}

export function safeHttpsUrl(value) {
  if (typeof value !== "string" || value.length > URL_MAX) return null;
  let u;
  try { u = new URL(value.trim()); } catch { return null; }
  if (u.protocol !== "https:" || u.username || u.password) return null;
  return u.href;
}

export function normalizeYear(...candidates) {
  for (const c of candidates) {
    const m = /(?:^|\D)((?:18|19|20)\d{2})(?!\d)/.exec(Array.isArray(c) ? String(c[0] ?? "") : String(c ?? ""));
    if (m) { const y = Number(m[1]); if (y >= 1850 && y <= new Date().getFullYear() + 2) return y; }
  }
  return null;
}

export const globalId = (providerId, mediaId) => `${providerId}:${mediaId}`;

/** Splits `${providerId}:${mediaId}` (mediaId may itself contain ":"). Returns null when malformed. */
export function parseGlobalId(id) {
  if (typeof id !== "string") return null;
  const i = id.indexOf(":");
  if (i < 1) return null;
  const providerId = id.slice(0, i);
  const mediaId = id.slice(i + 1);
  return PROVIDER_ID_RE.test(providerId) && isValidMediaId(mediaId) ? { providerId, mediaId } : null;
}

export const isValidMediaId = (v) => typeof v === "string" && ID_RE.test(v);

export function normalizeAuthorization(raw) {
  if (!raw || typeof raw !== "object" || !AUTHORIZATION_BASES.includes(raw.basis)) return null;
  const out = { basis: raw.basis };
  const license = cleanText(raw.license, 120);
  if (license) out.license = license;
  const licenseUrl = safeHttpsUrl(raw.licenseUrl);
  if (licenseUrl) out.licenseUrl = licenseUrl;
  const attribution = cleanText(raw.attribution, 200);
  if (attribution) out.attribution = attribution;
  return out;
}

/** @returns {object|null} a MediaItem, or null when the raw item is unusable. */
export function normalizeItem(raw, providerId) {
  if (!raw || typeof raw !== "object") return null;
  const mediaId = raw.mediaId ?? raw.id;
  if (!isValidMediaId(mediaId)) return null;
  const title = cleanText(raw.title, TITLE_MAX);
  if (!title) return null;
  const mediaType = MEDIA_TYPES.includes(raw.mediaType) ? raw.mediaType : "movie";
  const item = {
    id: globalId(providerId, mediaId),
    providerId,
    mediaId,
    title,
    description: cleanText(raw.description, DESC_MAX),
    posterUrl: safeHttpsUrl(raw.posterUrl),
    releaseYear: normalizeYear(raw.releaseYear, raw.year, raw.date),
    mediaType,
  };
  const license = cleanText(raw.license, 120);
  if (license) item.license = license;
  return item;
}

/** @returns {object|null} a MediaSource, or null (no URL / not https / no authorization basis). */
export function normalizeSource(raw, providerId, index = 0) {
  if (!raw || typeof raw !== "object") return null;
  const playbackUrl = safeHttpsUrl(raw.playbackUrl ?? raw.url);
  const authorization = normalizeAuthorization(raw.authorization);
  if (!playbackUrl || !authorization) return null; // "only authorized sources": enforced centrally, not per provider
  const source = {
    id: cleanText(raw.id, 80) || `${providerId}-${index}`,
    label: cleanText(raw.label, 80) || "Source",
    playbackUrl,
    authorization,
  };
  const quality = cleanText(raw.quality, 20);
  if (quality) source.quality = quality;
  const mimeType = typeof raw.mimeType === "string" && /^[a-z]+\/[a-z0-9.+-]{1,40}$/i.test(raw.mimeType) ? raw.mimeType.toLowerCase() : undefined;
  if (mimeType) source.mimeType = mimeType;
  return source;
}
