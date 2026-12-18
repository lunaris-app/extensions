/// <reference path="../../sdk/lunaris.d.ts" />
// MangaFire, a React app whose API calls are signed per request and answered in an encoded
// binary form, so they can't be made or read from here. Pages go through render(): lists
// and details come from the page's HTML, chapters from the list it draws (with each row's
// data from its React props), and page images from the reader's React props.

const BASE = "https://mangafire.to";

/** @param {string} url */
const pathOf = (url) => url.replace(/^https?:\/\/[^/]+/, "");

// The functions below run inside the page (render's script), not in the extension:
// they can't see anything else in this file, so until is passed in.

/**
 * Resolves with cond()'s first truthy value. Timers fire about once a second in a hidden
 * window, so it checks on page changes instead.
 * @template T @param {() => T | false | 0 | "" | null | undefined} cond @param {string} what for the error
 * @returns {Promise<T>}
 */
function until(cond, what) {
  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => check());
    const timer = setTimeout(() => {
      observer.disconnect();
      reject(new Error(`MangaFire: ${what} didn't load`));
    }, 15000);
    const check = () => {
      const v = cond();
      if (v) {
        observer.disconnect();
        clearTimeout(timer);
        resolve(v);
      }
    };
    observer.observe(document, { childList: true, subtree: true, attributes: true });
    check();
  });
}

/** The browse page's result rows, once they have loaded. @param {typeof until} wait */
async function listRows(wait) {
  await wait(
    () => document.querySelector('.manga-list[aria-busy="false"] a, .results__empty'),
    "the results",
  );
  return [...document.querySelectorAll('.manga-list a[href^="/title/"]')].map((a) => ({
    href: a.getAttribute("href") ?? "",
    title: a.querySelector('[class$="__title"]')?.textContent?.trim() ?? "",
    cover: a.querySelector("img")?.getAttribute("src") ?? "",
    // "Manhwa · #1"
    meta: a.querySelector('[class$="__meta"]')?.textContent ?? "",
  }));
}

/**
 * Every English chapter, newest first. Picks English in the list's language menu, then reads
 * each page of the list. A row's language, type and date come from the data in its React
 * props, whose field names are minified, so by their values.
 * @param {typeof until} wait
 */
async function allChapters(wait) {
  /** The row's chapter data: the props object that holds its id. @param {Element} el */
  const dataOf = (el) => {
    const id = el.querySelector("a")?.getAttribute("href")?.split("/").pop();
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
    /** @type {any} */
    let fiber = key && /** @type {any} */ (el)[key];
    for (let i = 0; fiber && i < 3; i++, fiber = fiber.return) {
      const c = fiber.memoizedProps?.chapter;
      if (c && typeof c === "object" && Object.values(c).includes(id))
        return /** @type {Record<string, unknown>} */ (c);
    }
    return undefined;
  };
  // The list is first drawn without the app's data; wait for the rows that have it.
  const rows = () => {
    if (document.querySelector('.chapters__list[aria-busy="true"]')) return null;
    const all = [...document.querySelectorAll(".chapters__list .chapter")];
    const data = all.map(dataOf);
    return all.length && data.every(Boolean)
      ? all.map((row, i) => {
          const values = Object.values(/** @type {Record<string, unknown>} */ (data[i]));
          return {
            href: row.querySelector("a")?.getAttribute("href") ?? "",
            label: row.querySelector(".chapter__label")?.textContent?.trim() ?? "",
            english: values.includes("en"),
            official: values.includes("official"),
            time: /** @type {number | undefined} */ (
              values.find((v) => typeof v === "number" && v > 1e9)
            ),
          };
        })
      : null;
  };
  let got = await wait(rows, "the chapter list");

  const menu = document
    .querySelector('.dropdown__toggle[aria-label^="Language"]')
    ?.closest(".dropdown");
  // Narrow windows show codes ("EN") instead of names; English also has the British flag.
  const english = (/** @type {Element | null | undefined} */ el) =>
    !!el &&
    (/^(english|en)$/i.test(el.textContent?.trim() ?? "") ||
      !!el.querySelector('img[src*="/gb."]'));
  const picked = () => english(menu?.querySelector(".dropdown__toggle"));
  if (menu && !picked()) {
    /** @type {HTMLElement} */ (menu.querySelector(".dropdown__toggle")).click();
    const options = await wait(() => {
      const o = [...menu.querySelectorAll(".dropdown__option")];
      return o.length && o;
    }, "the language menu");
    const option = options.find(english);
    // The title has no English chapters.
    if (!option) return [];
    // The menu's options act on the press, not on click() alone.
    for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup"])
      option.dispatchEvent(
        new (type.startsWith("pointer") ? PointerEvent : MouseEvent)(type, {
          bubbles: true,
          cancelable: true,
        }),
      );
    /** @type {HTMLElement} */ (option).click();
    // Until then the all-language rows may still be up; once all are English, the page is
    // the English list's first either way.
    got = await wait(() => {
      const r = picked() && rows();
      return r && r.every((c) => c.english) && r;
    }, "the English chapters");
  }

  const all = [...got];
  // shortcut: reads the list 20 rows a page (about 0.4 s each, so a series of about 1,200 chapters nears the one-minute call limit), read the reader's 50-row chapter menu if long series time out
  for (;;) {
    // The pager hides "Next page" near the end, but shows the next page's number.
    const page = Number(document.querySelector('.pagination [aria-current="page"]')?.textContent);
    const next = [...document.querySelectorAll(".pagination__page")].find(
      (b) => b.textContent?.trim() === String(page + 1),
    );
    if (!next) break;
    const first = got[0].href;
    /** @type {HTMLElement} */ (next).click();
    got = await wait(() => {
      const r = rows();
      return r && r.length && r[0].href !== first && r;
    }, "the next page of the chapter list");
    all.push(...got);
  }
  // Rows from before the language switch landed, if any, are filtered out here.
  return all.filter((c) => c.english);
}

/** The reader's image URLs, read from each page's React props. @param {typeof until} wait */
async function readerPages(wait) {
  const urlOf = (/** @type {Element} */ el) => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
    /** @type {any} */
    let fiber = key && /** @type {any} */ (el)[key];
    for (let i = 0; fiber && i < 4; i++, fiber = fiber.return) {
      const page = fiber.memoizedProps?.page;
      // The props' names are minified, so take the page's URL by its shape.
      const url =
        page && Object.values(page).find((v) => typeof v === "string" && /^https?:\/\//.test(v));
      if (url) return url;
    }
    return "";
  };
  return wait(() => {
    const pages = [...document.querySelectorAll(".reader-page")];
    const urls = pages.map(urlOf);
    return pages.length && urls.every(Boolean) && urls;
  }, "the chapter's pages");
}

const POPULAR = "sort=views_7d:desc";

/** @type {Record<string, Kind>} */
const KINDS = { manga: "manga", manhwa: "manhwa", manhua: "manhua" };

/**
 * A page of the browse list, filtered and sorted by params.
 * @param {string} params @param {number} n @returns {Item[]}
 */
function list(params, n) {
  /** @type {{ href: string, title: string, cover: string, meta: string }[]} */
  const rows = JSON.parse(
    render(`${BASE}/browse?${params}&page=${n}`, { script: `(${listRows})(${until})` }),
  );
  return rows.map((r) => ({
    title: r.title,
    url: BASE + r.href,
    // The list shows 100px thumbnails; the site has the same cover at 300px.
    cover: r.cover.replace(/@100\.(\w+)$/, "@300.$1") || undefined,
    kind: KINDS[r.meta.split("·")[0].trim().toLowerCase()],
  }));
}

/** "25.9K" as 25900. @param {string} text */
function count(text) {
  const m = text.trim().match(/^([\d.,]+)\s*([KM]?)$/i);
  if (!m) return undefined;
  const n = Number(m[1].replace(/,/g, ""));
  return Math.round(n * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] ?? 1));
}

extension({
  info: {
    id: "mangafire",
    name: "MangaFire",
    lang: "en",
    kinds: ["manga", "manhwa", "manhua"],
    version: "1.4.0",
    api: 2,
    content: "mixed",
    site: BASE,
  },

  search(query, n) {
    const q = query.trim();
    // An empty search (older Lunaris browsing a source) lists this week's most read.
    return list(q ? `keyword=${encodeURIComponent(q)}&sort=relevance:desc` : POPULAR, n);
  },

  popular(n) {
    return list(POPULAR, n);
  },

  latest(n) {
    return list("sort=chapter_updated_at:desc", n);
  },

  chapters(url) {
    /** @type {{ href: string, label: string, official: boolean, time?: number }[]} */
    const rows = JSON.parse(render(BASE + pathOf(url), { script: `(${allChapters})(${until})` }));
    const seen = new Set();
    return rows
      .filter((c) => c.href && !seen.has(c.href) && seen.add(c.href))
      .map((c) => ({
        // "Ch. 352", with the chapter's name after it when it has one. A chapter can come
        // from several groups; the site badges the official one.
        title: `${c.label.replace(/^Ch\.\s*/i, "Chapter ")}${c.official ? " (official)" : ""}`,
        url: BASE + c.href,
        date: c.time ? new Date(c.time * 1000).toISOString() : undefined,
      }));
  },

  details(url) {
    const doc = html(render(BASE + pathOf(url), { waitFor: ".hero__title" }));
    /** @type {Record<string, string>} */
    const credits = {};
    for (const span of doc.querySelectorAll(".hero__credits > span")) {
      const label = span.querySelector(".hero__label")?.text() ?? "";
      const names = span.querySelectorAll("a").map((a) => a.text());
      // The site labels them "Story" and "Art".
      if (/^story|^author/i.test(label)) credits.author = names.join(", ");
      if (/^art/i.test(label)) credits.artist = names.join(", ");
    }
    const status =
      doc
        .querySelectorAll(".hero__badges .badge")
        .find((b) => b.querySelector(".badge__dot"))
        ?.text()
        .toLowerCase() ?? "";
    const rating = Number(doc.querySelector(".hero__stat.rating strong")?.text());
    const follows = doc
      .querySelectorAll(".hero__stat")
      .find((s) => /follows/i.test(s.text()))
      ?.querySelector("strong")
      ?.text();
    return {
      description: doc.querySelector(".synopsis__text")?.text() ?? "",
      // Genres, themes and tags; the trackers group holds links, not tags.
      tags: doc
        .querySelectorAll(".chip-group")
        .filter((g) => g.querySelector(".chip-group__label")?.text() !== "Trackers")
        .flatMap((g) => g.querySelectorAll("a.chip").map((a) => a.text())),
      // The site says "releasing" and "finished".
      status: { releasing: "ongoing", finished: "completed" }[status] ?? status,
      author: credits.author,
      artist: credits.artist,
      altTitles: (doc.querySelector(".hero__alt-text")?.text() ?? "")
        .split(" / ")
        .map((t) => t.trim())
        .filter(Boolean),
      rating: rating || undefined,
      bookmarks: follows ? count(follows) : undefined,
    };
  },

  pages(url) {
    if (!/\/chapter\/[^/?#]+/.test(url)) throw new Error(`MangaFire: not a chapter URL: ${url}`);
    /** @type {string[]} */
    const images = JSON.parse(render(BASE + pathOf(url), { script: `(${readerPages})(${until})` }));
    if (!images.length) throw new Error("MangaFire: this chapter has no pages");
    return images;
  },
});
