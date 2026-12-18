/// <reference path="../../sdk/lunaris.d.ts" />
// Koakuma (koakuma.moe), formerly NiyaNiya: a server-rendered site. Its pages sit behind a
// bot check (which a browser passes by itself) and an 18+ confirmation, and its reader also
// behind a daily "verify you're human" check. Its API wants the same confirmation and leaves
// out tags and images, so every function renders the site's own page with verify: when a
// check is up, Lunaris shows the window for the user to pass it, and the site keeps the
// result in the window's cookies for later calls. Galleries are one chapter each.

const BASE = "https://koakuma.moe";

/** @param {string} url */
function galleryId(url) {
  // NiyaNiya's URLs carry a key after the id: /g/<id>/<key>.
  const m = url.match(/\/g\/(\d+)/);
  if (!m) throw new Error(`Koakuma: not a gallery URL: ${url}`);
  return m[1];
}

/** @param {string} src */
const abs = (src) => (/^https?:/.test(src) ? src : BASE + src);

/**
 * Renders path once sel matches, which it only does past the site's checks.
 * @param {string} path @param {string} sel
 */
function page(path, sel) {
  return html(render(BASE + path, { waitFor: sel, verify: true }));
}

/**
 * Page n of a list's gallery cards, or none past its last page.
 * @param {string} path the list, with its query @param {number} n @returns {Item[]}
 */
function cards(path, n) {
  const doc = page(
    `${path}${path.includes("?") ? "&" : "?"}page=${n}`,
    "[data-gallery-card], [data-list-state]",
  );
  // Past the last page the site shows the last one again; its pager says which it is.
  const current = doc
    .querySelectorAll('nav [aria-current="page"]')
    .map((e) => Number(e.text()))
    .find((x) => x > 0);
  if ((current ?? 1) !== n) return [];
  return doc.querySelectorAll("[data-gallery-card]").flatMap((card) => {
    const a = card.querySelector('h2 a[href^="/g/"]');
    if (!a) return [];
    const cover = card.querySelector("figure img")?.attr("src");
    return [
      {
        title: a.attr("title") || a.text(),
        url: BASE + a.attr("href"),
        cover: cover ? abs(cover) : undefined,
      },
    ];
  });
}

/** Tag namespaces that read as tags; artists and groups are credits. */
const TAGS = ["tag", "parody", "female", "male", "mixed", "other"];

extension({
  info: {
    id: "niyaniya",
    name: "Koakuma (NiyaNiya)",
    lang: "en",
    kinds: ["manga"],
    version: "2.0.0",
    api: 2,
    content: "nsfw",
    site: BASE,
  },

  search(query, page) {
    const q = query.trim();
    return cards(q ? `/browse?q=${encodeURIComponent(q)}` : "/browse", page);
  },

  popular(page) {
    return cards("/popular", page);
  },

  // With no search the site lists the newest galleries.
  latest(page) {
    return cards("/browse", page);
  },

  chapters(url) {
    return [{ title: "Chapter 1", url: `${BASE}/g/${galleryId(url)}/read/1` }];
  },

  details(url) {
    const doc = page(`/g/${galleryId(url)}`, "#gallery-title");
    /** @param {string} ns */
    const names = (ns) =>
      doc
        .querySelectorAll(`ul[data-namespace="${ns}"] li a`)
        .map((a) => (a.querySelector("span") ?? a).text());
    const artists = names("artist").join(", ");
    const favorites = Number(doc.querySelector('[data-stat="favorites"]')?.attr("title"));
    return {
      tags: TAGS.flatMap(names),
      author: names("group").join(", ") || artists,
      artist: artists,
      altTitles: doc.querySelectorAll("#gallery-title + [lang]").map((e) => e.text()),
      bookmarks: Number.isFinite(favorites) ? favorites : undefined,
    };
  },

  pages(url) {
    // The reader lists every page with its image, then shows them as the user scrolls.
    const images = page(`/g/${galleryId(url)}/read/1`, "[data-reader-preview][data-src]")
      .querySelectorAll("[data-reader-preview]")
      .map((p) => p.attr("data-src"))
      .filter(Boolean)
      .map(abs);
    if (!images.length) throw new Error("Koakuma: this gallery has no pages");
    return images;
  },
});
