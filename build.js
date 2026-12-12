#!/usr/bin/env node
/**
 * Uruchamiany automatycznie przez Netlify przy każdym wdrożeniu (patrz
 * netlify.toml -> build.command). Przegląda wszystkie pliki w artykuly/,
 * wyciąga z każdego z nich blok <script type="application/json" id="article-meta">
 * (wstawiany przez generate_article.py) i na tej podstawie buduje
 * data/articles.json — plik, który strona główna pobiera i renderuje jako
 * karty w sekcji Newsy.
 *
 * Dzięki temu dodanie nowego artykułu wymaga wgrania do repozytorium TYLKO
 * jednego pliku (nowej strony w artykuly/) — nie trzeba już ręcznie
 * edytować ani uploadować data/articles.json.
 *
 * Ten sam przebieg buduje też sitemap.xml (strony statyczne + wszystkie
 * artykuły + wszystkie poradniki, jeśli katalog poradniki/ istnieje) —
 * z tego samego powodu: żeby nowa strona/artykuł/poradnik trafiał do
 * mapy strony automatycznie, bez ręcznej edycji.
 *
 * Przy wdrożeniu na Netlify dopisuje też tagi Open Graph do artykułów
 * (podgląd linku na Facebooku) — patrz injectOgTags().
 *
 * Ten skrypt nie ma żadnych zależności zewnętrznych (czysty Node.js),
 * więc Netlify nie musi nic instalować, żeby go uruchomić.
 */
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const ARTICLES_DIR = path.join(ROOT, "artykuly");
const GUIDES_DIR = path.join(ROOT, "poradniki");
const OUTPUT_FILE = path.join(ROOT, "data", "articles.json");
const SITEMAP_FILE = path.join(ROOT, "sitemap.xml");
const SITE_URL = "https://ogarnijwakacje.pl";

// Statyczne podstrony, które nie mają własnych metadanych do wyciągnięcia —
// dopisz tu nową pozycję, jeśli w repo pojawi się kolejna samodzielna strona.
const STATIC_PAGES = [
  { path: "", priority: "1.0", changefreq: "daily" }, // strona główna
  { path: "newsy.html", priority: "0.8", changefreq: "daily" },
  { path: "miejsca.html", priority: "0.7", changefreq: "weekly" },
  { path: "ciekawostki.html", priority: "0.6", changefreq: "weekly" },
  { path: "poradniki.html", priority: "0.7", changefreq: "weekly" },
  { path: "poznaj-aplikacje.html", priority: "0.6", changefreq: "monthly" },
  { path: "czytaj-offline.html", priority: "0.5", changefreq: "monthly" },
  { path: "o-nas.html", priority: "0.4", changefreq: "yearly" },
  { path: "kontakt.html", priority: "0.3", changefreq: "yearly" },
  // polityka-prywatnosci.html i regulamin.html mają noindex — celowo poza sitemapą.
];

// ---------------------------------------------------------------------------
// Archiwum artykułów w newsy.html — zwykłe linki <a href> do wszystkich
// artykułów, wpisywane między znaczniki ARCHIWUM:START/END. Karty newsów są
// renderowane JavaScriptem z data/articles.json, więc bez tej listy Google
// widzi w surowym HTML zero linków do artykułów. Operacja jest idempotentna.
// ---------------------------------------------------------------------------
const ARCHIVE_PAGE = path.join(ROOT, "newsy.html");

function htmlEscape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function writeArchive(articles) {
  if (!fs.existsSync(ARCHIVE_PAGE)) return;
  const html = fs.readFileSync(ARCHIVE_PAGE, "utf-8");
  const re = /(<!-- ARCHIWUM:START -->)[\s\S]*?(<!-- ARCHIWUM:END -->)/;
  if (!re.test(html)) {
    console.warn("  ! newsy.html nie ma znaczników ARCHIWUM — pominięto archiwum.");
    return;
  }
  const items = articles
    .filter((a) => a.url && a.title)
    .map((a) => {
      const date = a.date ? `<time datetime="${htmlEscape(a.date)}">${htmlEscape(a.date)}</time>` : "";
      return `        <li>${date}<a href="${htmlEscape(a.url)}">${htmlEscape(a.title)}</a></li>`;
    })
    .join("\n");
  fs.writeFileSync(ARCHIVE_PAGE, html.replace(re, `$1\n${items}\n$2`), "utf-8");
  console.log(`Wpisano ${articles.length} link(ów) do archiwum w newsy.html.`);
}

function readMeta(filePath) {
  const html = fs.readFileSync(filePath, "utf-8");
  const match = html.match(
    /<script type="application\/json" id="article-meta">([\s\S]*?)<\/script>/
  );
  if (!match) {
    console.warn(`  ! pominięto ${path.basename(filePath)} — brak bloku #article-meta`);
    return null;
  }
  try {
    return JSON.parse(match[1]);
  } catch (err) {
    console.warn(`  ! pominięto ${path.basename(filePath)} — niepoprawny JSON w #article-meta:`, err.message);
    return null;
  }
}

function collectArticles() {
  if (!fs.existsSync(ARTICLES_DIR)) return [];
  const files = fs
    .readdirSync(ARTICLES_DIR)
    .filter((f) => f.endsWith(".html"))
    .sort();
  console.log(`Znaleziono ${files.length} plik(ów) w artykuly/, wyciągam metadane...`);
  const articles = [];
  for (const file of files) {
    const meta = readMeta(path.join(ARTICLES_DIR, file));
    if (meta) articles.push(meta);
  }
  return articles;
}

function collectGuideUrls() {
  if (!fs.existsSync(GUIDES_DIR)) return [];
  return fs
    .readdirSync(GUIDES_DIR)
    .filter((f) => f.endsWith(".html"))
    .sort()
    .map((f) => `poradniki/${f}`);
}

function writeArticlesJson(articles) {
  articles.sort((a, b) => new Date(b.date) - new Date(a.date));
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, JSON.stringify(articles, null, 2) + "\n", "utf-8");
  console.log(`Zapisano ${articles.length} artykuł(ów) do ${path.relative(ROOT, OUTPUT_FILE)}.`);
}

function xmlEscape(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function writeSitemap(articles, guideUrls) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = [];

  for (const page of STATIC_PAGES) {
    urls.push({
      loc: `${SITE_URL}/${page.path}`,
      lastmod: today,
      changefreq: page.changefreq,
      priority: page.priority,
    });
  }

  for (const a of articles) {
    urls.push({
      loc: `${SITE_URL}/${a.url}`,
      lastmod: a.date || today,
      changefreq: "monthly",
      priority: "0.6",
    });
  }

  for (const url of guideUrls) {
    urls.push({
      loc: `${SITE_URL}/${url}`,
      lastmod: today,
      changefreq: "monthly",
      priority: "0.6",
    });
  }

  const body = urls
    .map(
      (u) =>
        `  <url>\n    <loc>${xmlEscape(u.loc)}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
    )
    .join("\n");

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`;

  fs.writeFileSync(SITEMAP_FILE, xml, "utf-8");
  console.log(`Zapisano sitemap.xml z ${urls.length} adresami URL.`);
}

// ---------------------------------------------------------------------------
// Tagi Open Graph (podgląd linku na Facebooku i w komunikatorach).
// Dopisywane do KOPII wdrażanej przez Netlify (zmienna NETLIFY=true), więc
// lokalne `node build.js` nie zmienia plików artykułów w repozytorium.
// Do testu lokalnego: OG_TAGS=1 node build.js (potem cofnij zmiany w artykuly/).
// Obrazek: og/<slug>.jpg, jeśli istnieje (okładka 1200x630), w przeciwnym
// razie zdjęcie główne artykułu (pole image), a w ostateczności logo-facebook.png.
// Artykuły, które mają już własne og:image, są pomijane.
// ---------------------------------------------------------------------------
const OG_DIR = path.join(ROOT, "og");

function attrEscape(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function injectOgTags() {
  const enabled = process.env.NETLIFY === "true" || process.env.OG_TAGS === "1";
  if (!enabled || !fs.existsSync(ARTICLES_DIR)) return;
  const files = fs.readdirSync(ARTICLES_DIR).filter((f) => f.endsWith(".html"));
  let added = 0;
  for (const file of files) {
    const filePath = path.join(ARTICLES_DIR, file);
    let html = fs.readFileSync(filePath, "utf-8");
    if (/property="og:image"/.test(html)) continue;
    const meta = readMeta(filePath);
    if (!meta) continue;
    const slug = meta.slug || file.replace(/\.html$/, "");
    const pageUrl = `${SITE_URL}/${meta.url || `artykuly/${file}`}`;
    const cover = path.join(OG_DIR, `${slug}.jpg`);
    let image;
    let isCover = false;
    if (fs.existsSync(cover)) {
      image = `${SITE_URL}/og/${slug}.jpg`;
      isCover = true;
    } else if (meta.image && /^https?:\/\//.test(meta.image)) {
      image = meta.image;
    } else {
      image = `${SITE_URL}/logo-facebook.png`;
    }
    const tags = [
      /rel="canonical"/.test(html) ? null : `<link rel="canonical" href="${attrEscape(pageUrl)}" />`,
      `<meta property="og:type" content="article" />`,
      `<meta property="og:site_name" content="OgarnijWakacje.pl" />`,
      `<meta property="og:locale" content="pl_PL" />`,
      `<meta property="og:url" content="${attrEscape(pageUrl)}" />`,
      `<meta property="og:title" content="${attrEscape(meta.title || "")}" />`,
      `<meta property="og:description" content="${attrEscape(meta.excerpt || "")}" />`,
      `<meta property="og:image" content="${attrEscape(image)}" />`,
      `<meta property="og:image:secure_url" content="${attrEscape(image)}" />`,
      isCover ? `<meta property="og:image:width" content="1200" />` : null,
      isCover ? `<meta property="og:image:height" content="630" />` : null,
      `<meta name="twitter:card" content="summary_large_image" />`,
      `<meta name="twitter:image" content="${attrEscape(image)}" />`,
    ]
      .filter(Boolean)
      .join("\n");
    const descMatch = html.match(/<meta name="description"[^>]*>\n?/);
    if (descMatch) {
      const at = descMatch.index + descMatch[0].length;
      html = html.slice(0, at) + (descMatch[0].endsWith("\n") ? "" : "\n") + tags + "\n" + html.slice(at);
    } else if (html.includes("</head>")) {
      html = html.replace("</head>", `${tags}\n</head>`);
    } else {
      continue;
    }
    fs.writeFileSync(filePath, html, "utf-8");
    added++;
  }
  console.log(`Dopisano tagi Open Graph do ${added} artykuł(ów).`);
}

function main() {
  const articles = collectArticles();
  const guideUrls = collectGuideUrls();
  writeArticlesJson(articles);
  writeSitemap(articles, guideUrls);
  writeArchive(articles);
  injectOgTags();
}

main();
