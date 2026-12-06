import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_ORIGIN, canonicalUrl, publicPageHead, HOME_TITLE, HOME_DESCRIPTION } from "./seo";

const root = process.cwd();
const read = (p) => readFileSync(join(root, p), "utf8");
const sitemap = read("public/sitemap.xml");
const robots = read("public/robots.txt");
const routeFiles = readdirSync(join(root, "src/routes")).filter(
  (f) => /\.tsx$/.test(f) && f !== "__root.tsx",
);
const locs = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]);

// Route file -> URL path ("index" -> "/", "room.$roomId" -> "/room/$roomId")
const pathOf = (f) => {
  const name = f.replace(/\.tsx$/, "");
  return name === "index" ? "/" : "/" + name.split(".").join("/");
};
const isNoindex = (f) => /name:\s*"robots",\s*content:\s*"noindex/.test(read(`src/routes/${f}`));

describe("seo: sitemap.xml", () => {
  it("is UTF-8 XML with the sitemap namespace and no BOM", () => {
    expect(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(sitemap).toContain('xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"');
  });

  it("lists absolute https URLs on the production origin only", () => {
    expect(locs.length).toBeGreaterThan(0);
    for (const loc of locs) {
      expect(loc.startsWith(`${SITE_ORIGIN}/`)).toBe(true);
      expect(loc).not.toMatch(/localhost|127\.0\.0\.1|staging|\?|#/);
    }
    expect(new Set(locs).size).toBe(locs.length);
  });

  it("contains exactly the existing, static, indexable routes (no private or dynamic ones)", () => {
    const expected = routeFiles
      .filter((f) => !isNoindex(f) && !f.includes("$"))
      .map((f) => canonicalUrl(pathOf(f)))
      .sort();
    expect([...locs].sort()).toEqual(expected);
    expect(locs.some((l) => /\/room|\/auth|\/create|\/api/.test(l))).toBe(false);
  });

  it("has no invented lastmod values", () => {
    expect(sitemap).not.toContain("<lastmod>");
  });
});

describe("seo: robots.txt", () => {
  it("declares the absolute sitemap and allows crawling by default", () => {
    expect(robots).toContain(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`);
    expect(robots).toMatch(/^User-agent: \*$/m);
    expect(robots).toMatch(/^Allow: \/$/m);
  });

  it("does not block rendering resources or the homepage", () => {
    const disallows = [...robots.matchAll(/^Disallow:\s*(\S*)/gm)].map((m) => m[1]);
    for (const d of disallows) {
      expect(d).not.toBe("/");
      expect(d).not.toMatch(/assets|\.js|\.css|\.png|\.svg|\.ico/);
    }
    expect(disallows).toContain("/room/");
  });
});

describe("seo: page metadata", () => {
  it("publicPageHead emits canonical + Open Graph on the production origin", () => {
    const h = publicPageHead({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" });
    expect(h.links).toEqual([{ rel: "canonical", href: `${SITE_ORIGIN}/` }]);
    expect(h.meta).toContainEqual({ property: "og:url", content: `${SITE_ORIGIN}/` });
    expect(h.meta).toContainEqual({ title: HOME_TITLE });
    expect(h.meta.some((m) => m.name === "robots")).toBe(false);
  });

  it("homepage route uses publicPageHead and never sets noindex", () => {
    const src = read("src/routes/index.tsx");
    expect(src).toContain("publicPageHead");
    expect(src).not.toMatch(/noindex/);
  });

  it("login, create and room routes are noindex", () => {
    for (const f of ["auth.tsx", "create.tsx", "room.$roomId.tsx"]) expect(isNoindex(f)).toBe(true);
  });

  it("source has no localhost/staging/foreign-brand SEO strings", () => {
    const src =
      read("src/lib/seo.ts") + read("src/routes/__root.tsx") + read("src/routes/index.tsx");
    expect(src).not.toMatch(/localhost|@Lovable|staging/i);
  });
});
