// Single source of truth for the public site's SEO identity. public/sitemap.xml and public/robots.txt are
// static files and must contain the same origin literally; src/lib/seo.test.js fails if they drift apart.
export const SITE_ORIGIN = "https://watch-party-lyart-ten.vercel.app";
export const SITE_NAME = "Watch Party";

export const HOME_TITLE = "Watch Party – Watch Videos Together Online";
export const HOME_DESCRIPTION =
  "Create a watch room, invite your friends, and enjoy watching videos together online with synchronized playback and real-time communication.";

/** Absolute canonical URL for a site path ("/" -> "https://…/"). */
export const canonicalUrl = (path = "/") =>
  `${SITE_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;

/** Head tags for an INDEXABLE public page: unique title/description, canonical and Open Graph. */
export function publicPageHead({
  title,
  description,
  path,
}: {
  title: string;
  description: string;
  path: string;
}) {
  const url = canonicalUrl(path);
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
