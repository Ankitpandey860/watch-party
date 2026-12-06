// "Direct video" playback provider: a plain https link to a video FILE (mp4/webm/ogv/m4v) played in an
// HTML5 <video> element. To keep this from becoming an open relay for arbitrary links, the host must be on
// an allowlist: hosts declared by enabled media providers (e.g. archive.org for the Internet Archive adapter,
// the hosts in your own library catalogue) plus anything in DIRECT_MEDIA_HOSTS. The server never fetches the
// URL; the viewers' browsers do.
//
// URLs with a query string, fragment, credentials or a non-default port are refused: they often carry
// access tokens, and the URL is stored in room state that every participant can see.
const FILE_RE = /\.(mp4|m4v|webm|ogv)$/i;
const MAX_URL = 500;

let allowedHosts = new Set();

/** Replaces the allowlist (called at startup from configuration + the media registry). */
export function setDirectMediaHosts(hosts) {
  allowedHosts = new Set([...hosts].filter((h) => typeof h === "string" && h).map((h) => h.toLowerCase()));
}
export const getDirectMediaHosts = () => [...allowedHosts];

function hostAllowed(hostname) {
  const h = hostname.toLowerCase();
  for (const a of allowedHosts) if (h === a || h.endsWith(`.${a}`)) return true;
  return false;
}

export function analyseDirect(input) {
  if (typeof input !== "string" || input.length > MAX_URL) return { reason: "That link is too long or isn't text." };
  let u;
  const raw = input.trim();
  // Checked on the RAW text: URL parsing would silently resolve "/a/../b" and hide the traversal.
  if (/(^|\/)\.\.?(\/|$)|%2e|\\/i.test(raw.replace(/^https?:\/\/[^/]*/i, ""))) return { reason: "That link's path is not allowed." };
  try { u = new URL(raw); } catch { return { reason: "That isn't a valid link." }; }
  if (u.protocol !== "https:") return { reason: "Only https video links are supported." };
  if (u.username || u.password) return { reason: "Links containing a username or password are refused." };
  if (u.port) return { reason: "Links with a custom port are refused." };
  if (u.search || u.hash) return { reason: "Links with a query string or fragment are refused (they often contain access tokens)." };
  if (!FILE_RE.test(u.pathname)) return { reason: "That doesn't look like an mp4, webm, ogv or m4v video file." };
  if (/%2e|\.\.\//i.test(u.pathname) || u.pathname.includes("//")) return { reason: "That link's path is not allowed." };
  if (!hostAllowed(u.hostname)) return { reason: "That host isn't an authorized media source for this server." };
  return { mediaId: u.href };
}

export const directProvider = Object.freeze({
  id: "direct",
  label: "Direct video",
  mode: "embedded",
  parse(input) {
    const r = analyseDirect(input);
    return r.mediaId ? { mediaId: r.mediaId, params: {} } : null;
  },
  explain(input) {
    const r = analyseDirect(input);
    return r.reason || "That doesn't look like a supported video link or ID.";
  },
});
