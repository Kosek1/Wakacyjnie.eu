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
  { path: "o-nas.html", priority: "0.4", changefreq: "monthly" },
  { path: "kontakt.html", priority: "0.3", changefreq: "yearly" },
  // polityka-prywatnosci.html i regulamin.html mają <meta name="robots" content="noindex">,
  // więc celowo nie ma ich w mapie strony (Google zgłasza taką sprzeczność jako błąd).
];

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

  // Google ufa lastmod tylko wtedy, gdy jest prawdziwe. Strony z listami
  // zmieniają się z najnowszym artykułem; pozostałe nie dostają daty wcale.
  const newest = (cat) =>
    articles.filter((a) => !cat || categoryOf(a) === cat).map((a) => a.date || "").sort().pop() || null;
  const LIST_PAGES = { "": null, "newsy.html": "newsy", "miejsca.html": "miejsca", "ciekawostki.html": "ciekawostki", "poradniki.html": "poradniki" };

  for (const page of STATIC_PAGES) {
    urls.push({
      loc: `${SITE_URL}/${page.path}`,
      lastmod: page.path in LIST_PAGES ? newest(LIST_PAGES[page.path]) : null,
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
        `  <url>\n    <loc>${xmlEscape(u.loc)}</loc>\n${u.lastmod ? `    <lastmod>${u.lastmod}</lastmod>\n` : ""}    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`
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

// ---------------------------------------------------------------------------
// Adres kanoniczny artykułów (SEO).
// Generator artykułów kopiuje <head> ze strony głównej razem z jej canonical,
// przez co artykuł mówił Google, że jego oryginałem jest strona główna.
// Tu każdy artykuł dostaje dokładnie jeden canonical: własny adres, ten sam
// co w sitemap.xml. Usuwamy też skopiowany rel="alternate" do mobile.html,
// bo dotyczy tylko strony głównej.
// Lokalny test: OG_TAGS=1 node build.js (potem cofnij zmiany w artykuly/).
// ---------------------------------------------------------------------------
function fixCanonicals() {
  const enabled = process.env.NETLIFY === "true" || process.env.OG_TAGS === "1";
  if (!enabled || !fs.existsSync(ARTICLES_DIR)) return;
  let fixed = 0;
  for (const file of fs.readdirSync(ARTICLES_DIR).filter((f) => f.endsWith(".html"))) {
    const filePath = path.join(ARTICLES_DIR, file);
    const html = fs.readFileSync(filePath, "utf-8");
    const meta = readMeta(filePath);
    const end = html.indexOf("</head>");
    if (!meta || end === -1) continue;
    const pageUrl = `${SITE_URL}/${meta.url || `artykuly/${file}`}`;
    const head = html
      .slice(0, end)
      .replace(/<link\b[^>]*\brel="canonical"[^>]*>[ \t]*\r?\n?/g, "")
      .replace(/<link\b(?=[^>]*\brel="alternate")(?=[^>]*\bmedia=)[^>]*>[ \t]*\r?\n?/g, "");
    const out = `${head}<link rel="canonical" href="${attrEscape(pageUrl)}" />\n${html.slice(end)}`;
    if (out === html) continue;
    fs.writeFileSync(filePath, out, "utf-8");
    fixed++;
  }
  console.log(`Ustawiono własny adres kanoniczny w ${fixed} artykuł(ach).`);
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


// ---------------------------------------------------------------------------
// Prerender kart artykułów (SEO).
// Listy na stronie głównej i w zakładkach Newsy/Miejsca/Ciekawostki/Poradniki
// są rysowane w przeglądarce z data/articles.json. Google czyta najpierw
// surowy HTML, w którym nie było ani jednego linku do artykułu — dlatego
// artykuły nie trafiały do indeksu. Tu wpisujemy te same karty prosto do
// HTML-a (w kopii wdrażanej przez Netlify, jak przy tagach OG). Skrypt na
// stronie i tak podmienia zawartość siatki, więc odwiedzający widzi to samo.
// Lokalny test: PRERENDER=1 node build.js (potem cofnij zmiany w plikach .html).
// ---------------------------------------------------------------------------
const TAG_COLORS = {
  Kierunki: "#3454c7", "Bezpieczeństwo": "#a02f2f", Loty: "#345a44",
  "Formalności": "#6d3fc9", Pogoda: "#c85f1e", Trendy: "#33455e",
  Natura: "#2f7d4f", Aplikacja: "#0f766e",
};
const TAG_TO_CATEGORY = {
  Kierunki: "miejsca", Aplikacja: "newsy", "Bezpieczeństwo": "newsy",
  Loty: "newsy", "Formalności": "poradniki", Pogoda: "ciekawostki",
  Trendy: "ciekawostki", Natura: "ciekawostki",
};
const categoryOf = (a) => a.category || TAG_TO_CATEGORY[a.tag] || "newsy";
const textEscape = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function cardHtml(a, i, mobileLimit) {
  const color = a.tagColor || TAG_COLORS[a.tag] || "#e8752e";
  const gradient = a.gradient || "linear-gradient(160deg,#8c9db3,#d8d2c4 60%,#f3f1ec)";
  const featured = i === 0;
  const desktopOnly = mobileLimit && i >= mobileLimit ? "hidden lg:block" : "";
  return `
          <article class="group bg-white border border-ink-900/[0.07] rounded-3xl overflow-hidden hover:shadow-soft hover:-translate-y-1 transition-all duration-300 ease-out ${featured ? "sm:col-span-2 lg:col-span-2" : ""} ${desktopOnly}">
            <a href="${attrEscape(a.url)}" class="${featured ? "grid sm:grid-cols-2 h-full" : "block"}">
              <div class="relative ${featured ? "aspect-[16/10] sm:aspect-auto sm:h-full sm:min-h-[220px]" : "aspect-[16/10]"} overflow-hidden" style="background-image:${attrEscape(gradient)};background-size:cover;">
                ${featured ? `<span class="absolute top-3.5 left-3.5 z-10 bg-white/95 text-ink-900 text-[10.5px] font-bold uppercase tracking-wide px-2.5 py-1 rounded-full shadow-softer">Najnowsze</span>` : ""}
                ${a.image ? `<img src="${attrEscape(a.image)}" alt="" loading="lazy" onerror="this.remove()" class="absolute inset-0 w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out">` : ""}
              </div>
              <div class="${featured ? "p-6 sm:p-7 flex flex-col justify-center" : "p-5"}">
                <span class="inline-flex w-fit items-center text-[11px] font-bold uppercase tracking-wide mb-2.5 px-2.5 py-1 rounded-full" style="color:${color};background-color:${color}17;">${textEscape(a.tag)}</span>
                <h3 class="font-display font-bold ${featured ? "text-[19px] sm:text-[21px]" : "text-[15.5px]"} leading-snug text-ink-950 mb-2">${textEscape(a.title)}</h3>
                <p class="${featured ? "text-[14.5px]" : "text-[13px]"} text-ink-500 leading-relaxed mb-3">${textEscape(a.excerpt)}</p>
                <div class="text-[11px] text-ink-400 uppercase tracking-wide">${textEscape(a.readTime)} · ${textEscape(a.dateLabel)}</div>
              </div>
            </a>
          </article>`;
}

function fillGrid(file, gridId, cards) {
  const filePath = path.join(ROOT, file);
  if (!fs.existsSync(filePath)) return false;
  let html = fs.readFileSync(filePath, "utf-8");
  const re = new RegExp(`(<div id="${gridId}"[^>]*>)([\\s\\S]*?)(</div>)`);
  const m = html.match(re);
  if (!m || /<article/.test(m[2])) return false; // brak siatki albo już wypełniona
  html = html.replace(re, `$1<!-- karty wpisane przez build.js (SEO) -->${cards}\n      $3`);
  fs.writeFileSync(filePath, html, "utf-8");
  return true;
}

function prerenderLists(articles) {
  const enabled = process.env.NETLIFY === "true" || process.env.PRERENDER === "1";
  if (!enabled) return;
  const sorted = [...articles].sort((a, b) => new Date(b.date) - new Date(a.date));
  let done = 0;
  for (const cat of ["newsy", "miejsca", "ciekawostki", "poradniki"]) {
    const list = sorted.filter((a) => categoryOf(a) === cat);
    if (list.length && fillGrid(`${cat}.html`, "catGrid", list.map((a, i) => cardHtml(a, i)).join(""))) done++;
  }
  const home = sorted.filter((a) => categoryOf(a) === "newsy").slice(0, 5);
  if (home.length && fillGrid("index.html", "newsGrid", home.map((a, i) => cardHtml(a, i, 3)).join(""))) done++;
  console.log(`Wpisano karty artykułów do HTML-a na ${done} stronach (SEO).`);
}

// ---------------------------------------------------------------------------
// Jeden adres każdej strony w linkach wewnętrznych (SEO).
// Adres z canonical i sitemap.xml kończy się na .html, więc linki też muszą.
// Link do wersji bez .html (albo do index.html zamiast "/") pokazuje Google
// drugi adres tej samej treści. Działa razem z pretty_urls = false
// w netlify.toml. Zmieniamy tylko linki, dla których plik .html istnieje.
// Lokalny test: PRERENDER=1 node build.js (potem cofnij zmiany w plikach .html).
// ---------------------------------------------------------------------------
function normalizeInternalLinks() {
  const enabled = process.env.NETLIFY === "true" || process.env.PRERENDER === "1";
  if (!enabled) return;
  const pages = [ROOT, ARTICLES_DIR, GUIDES_DIR]
    .filter((dir) => fs.existsSync(dir))
    .flatMap((dir) => fs.readdirSync(dir).filter((f) => f.endsWith(".html")).map((f) => path.join(dir, f)));
  let changed = 0;
  for (const filePath of pages) {
    const html = fs.readFileSync(filePath, "utf-8");
    const out = html
      .replace(/(<a\b[^>]*?\shref=")(?:https:\/\/ogarnijwakacje\.pl\/|\.\.\/|\.\/|\/)?index\.html(?=[#?"])/g, "$1/")
      .replace(
        /(<a\b[^>]*?\shref=")((?:https:\/\/ogarnijwakacje\.pl)?\/)([a-z0-9\/-]*[a-z0-9-])\/?(?=[#?"])/g,
        (m, start, base, page) =>
          fs.existsSync(path.join(ROOT, `${page}.html`)) ? `${start}${base}${page}.html` : m
      );
    if (out === html) continue;
    fs.writeFileSync(filePath, out, "utf-8");
    changed++;
  }
  console.log(`Ujednolicono linki wewnętrzne w ${changed} plikach (SEO).`);
}

// ---------------------------------------------------------------------------
// Blok "Czytaj także" na końcu każdego artykułu (SEO + wygoda czytelnika).
// Trzy artykuły najbliższe tematem (wspólne słowa w tytule i adresie, rzadkie
// słowa ważą więcej) i jeden z tej samej kategorii, do którego prowadzi
// najmniej linków — dzięki temu żaden artykuł nie zostaje bez linków.
// Tylko w kopii wdrażanej przez Netlify. Używaj tu wyłącznie klas Tailwinda,
// które są już w plikach .html (build.js nie jest skanowany przez Tailwinda).
// Lokalny test: PRERENDER=1 node build.js (potem cofnij zmiany w plikach .html).
// ---------------------------------------------------------------------------
const STOP_STEMS = new Set(["ktore", "ktory", "kiedy", "jecha", "gdzie", "przed", "przez", "ponad", "warto", "zobac",
  "najpi", "miejs", "nowe", "nowy", "nowa", "otwar", "stycz", "luteg", "grudn", "wrzes", "sierp", "liste", "pazdz",
  "marca", "czerw", "lipca", "rokup", "euro", "wszys", "teraz", "tylko", "swiat", "turys", "zamia", "jeden", "dwoch",
  "tysie", "milio", "pierw", "polsk", "polak", "dojaz", "dziec", "osob", "najwi"]);

function stemsOf(a) {
  const text = `${a.slug || ""} ${a.title || ""}`.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  return new Set(text.split(/[^a-z]+/).filter((w) => w.length >= 4).map((w) => w.slice(0, 5)).filter((w) => !STOP_STEMS.has(w)));
}

function injectRelated(articles) {
  const enabled = process.env.NETLIFY === "true" || process.env.PRERENDER === "1";
  if (!enabled) return;
  const items = [...articles]
    .sort((a, b) => (a.url < b.url ? -1 : 1))
    .map((a) => ({ a, stems: stemsOf(a), cat: categoryOf(a), inbound: 0 }));
  const df = {};
  for (const it of items) for (const w of it.stems) df[w] = (df[w] || 0) + 1;
  const score = (x, y) => {
    let s = x.cat === y.cat ? 0.5 : 0;
    for (const w of x.stems) if (y.stems.has(w)) s += Math.log(items.length / df[w]);
    return s;
  };
  let done = 0;
  for (const it of items) {
    const filePath = path.join(ROOT, it.a.url);
    if (!fs.existsSync(filePath)) continue;
    const html = fs.readFileSync(filePath, "utf-8");
    const end = html.lastIndexOf("</article>");
    if (end === -1 || html.includes('id="czytaj-takze"')) continue;
    const pool = items.filter((o) => o !== it && !html.includes(`/${o.a.url.replace(/\.html$/, "")}`));
    const picks = pool
      .map((o) => ({ o, s: score(it, o) }))
      .sort((x, y) => y.s - x.s || x.o.inbound - y.o.inbound)
      .slice(0, 3)
      .map((x) => x.o);
    const rest = pool.filter((o) => !picks.includes(o));
    const sameCat = rest.filter((o) => o.cat === it.cat);
    const least = (sameCat.length ? sameCat : rest).sort((x, y) => x.inbound - y.inbound)[0];
    if (least) picks.push(least);
    for (const o of picks) o.inbound++;
    const links = picks
      .map((o) => `<a class="block font-display font-bold text-ink-950 underline underline-offset-4 mb-3" href="/${attrEscape(o.a.url)}">${textEscape(o.a.title)}</a>`)
      .join("\n        ");
    const block = `  <div class="max-w-3xl mx-auto px-5 sm:px-8">
      <nav id="czytaj-takze" aria-label="Czytaj także" class="!my-8 rounded-3xl border border-ink-900/[0.08] bg-ink-50 p-5 sm:p-7">
        <div class="text-[11.5px] font-bold uppercase tracking-wide mb-3" style="color:#3454c7">Czytaj także</div>
        ${links}
      </nav>
    </div>
  `;
    fs.writeFileSync(filePath, html.slice(0, end) + block + html.slice(end), "utf-8");
    done++;
  }
  console.log(`Dodano blok "Czytaj także" w ${done} artykułach (SEO).`);
}

function main() {
  const articles = collectArticles();
  const guideUrls = collectGuideUrls();
  writeArticlesJson(articles);
  writeSitemap(articles, guideUrls);
  fixCanonicals();
  injectOgTags();
  prerenderLists(articles);
  injectRelated(articles);
  normalizeInternalLinks();
}

main();
