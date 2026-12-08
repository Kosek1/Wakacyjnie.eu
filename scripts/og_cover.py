#!/usr/bin/env python3
"""
Okładki do udostępniania (og:image, 1200x630) dla OgarnijWakacje.pl.

Każdy artykuł z artykuly/ (i poradnik z poradniki/) dostaje okładkę
og/<slug>.jpg: zdjęcie artykułu, ciemne przejście u dołu, tag w kolorze tagu
(lewy górny róg), dział (prawy górny róg), nagłówek w Plus Jakarta Sans
z akcentem w kolorze marki i logo OgarnijWakacje.pl (lewy dolny róg, biały
napis, bez tła). To ta okładka pokazuje się w podglądzie linku na Facebooku.

Nagłówek okładki bierze się z pola "coverTitle" w bloku #article-meta
(krótki haczyk do ok. 60 znaków; fragment w *gwiazdkach* dostaje kolor
#ffb570). Gdy pola brak, używany jest pełny "title".

Tagi og:* w <head> dopisuje build.js przy każdym wdrożeniu, więc tu
powstaje tylko plik JPG.

Użycie:
    python3 scripts/og_cover.py artykuly/<slug>.html [kolejne pliki...]
    python3 scripts/og_cover.py --all          # wszystkie artykuły i poradniki
    python3 scripts/og_cover.py --missing      # tylko te bez okładki

Wymaga: pip install playwright && playwright install chromium
"""
import argparse
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ASSETS = Path(__file__).resolve().parent / "og-assets"
OUT_DIR = ROOT / "og"

SECTION_LABEL = {"newsy": "NEWS", "ciekawostki": "CIEKAWOSTKA", "miejsca": "MIEJSCA", "poradniki": "PORADNIK"}
# Ten sam podział co na stronie, gdy artykuł nie ma jawnego "category".
TAG_CATEGORY = {"Kierunki": "miejsca", "Pogoda": "ciekawostki", "Trendy": "ciekawostki",
                "Natura": "ciekawostki", "Formalności": "poradniki"}

TEMPLATE = """<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{{font-family:PJ;font-weight:800;src:url(pj800.woff2)}}
@font-face{{font-family:PJ;font-weight:800;src:url(pj800l.woff2)}}
@font-face{{font-family:IN;font-weight:600;src:url(in600.woff2)}}
@font-face{{font-family:IN;font-weight:600;src:url(in600l.woff2)}}
@font-face{{font-family:Poppins;font-weight:700;src:url(pop700.woff2)}}
*{{margin:0;box-sizing:border-box}}
body{{width:1200px;height:630px;overflow:hidden;background:#1c1a16}}
.c{{position:relative;width:1200px;height:630px;background:{gradient}}}
.ph{{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center {focus}}}
.sh{{position:absolute;inset:0;background:linear-gradient(180deg,rgba(20,19,16,.05) 0%,rgba(20,19,16,.15) 35%,rgba(20,19,16,.78) 68%,rgba(20,19,16,.93) 100%)}}
.top{{position:absolute;top:44px;left:56px;right:56px;display:flex;justify-content:space-between;align-items:center}}
.pill{{font:600 19px IN;letter-spacing:.06em;color:#fff;background:{tagColor};padding:10px 18px;border-radius:999px;box-shadow:0 2px 10px rgba(0,0,0,.25)}}
.sec{{font:600 17px IN;letter-spacing:.16em;color:#fff;background:rgba(20,19,16,.55);padding:10px 16px;border-radius:999px;backdrop-filter:blur(6px)}}
.bot{{position:absolute;left:56px;right:56px;bottom:46px}}
h1{{font:800 {size}px/1.08 PJ;color:#fff;letter-spacing:-.02em;text-wrap:balance;max-width:1040px;text-shadow:0 2px 18px rgba(0,0,0,.35)}}
h1 em{{font-style:normal;color:#ffb570}}
.logo{{margin-top:14px;margin-left:-6px;filter:drop-shadow(0 2px 10px rgba(0,0,0,.35))}}
.logo svg{{display:block;height:88px;width:auto}}
</style></head><body><div class="c"><img class="ph" src="{image}" alt=""><div class="sh"></div>
<div class="top"><div class="pill">{tag}</div><div class="sec">{section}</div></div>
<div class="bot"><h1>{headline}</h1><div class="logo">{logo}</div></div>
</div></body></html>"""


def load_logo():
    svg = (ROOT / "logo.svg").read_text(encoding="utf-8")
    svg = re.sub(r"<\?xml[^>]*>", "", svg)
    svg = svg.replace('fill="#2A2A2A"', 'fill="#FFFFFF"')  # biały napis na ciemnym dole okładki
    return re.sub(r'viewBox="[^"]*"\s+width="[^"]*"\s+height="[^"]*"', 'viewBox="34 30 812 245"', svg, count=1)


def read_meta(path):
    text = Path(path).read_text(encoding="utf-8")
    m = re.search(r'<script type="application/json" id="(?:article|poradnik)-meta">(.*?)</script>', text, re.S)
    if not m:
        return None
    meta = json.loads(m.group(1))
    meta.setdefault("slug", Path(path).stem)
    if Path(path).parent.name == "poradniki":
        meta.setdefault("category", "poradniki")
    return meta


def headline_html(text):
    out, on = [], False
    for part in html.escape(text).split("*"):
        out.append(f"<em>{part}</em>" if on else part)
        on = not on
    return "".join(out)


def build_doc(meta, logo):
    head = (meta.get("coverTitle") or meta["title"]).strip()
    n = len(head.replace("*", ""))
    size = 72 if n <= 40 else 62 if n <= 60 else 54 if n <= 80 else 46
    category = meta.get("category") or TAG_CATEGORY.get(meta.get("tag", ""), "newsy")
    image = re.sub(r"([?&])w=\d+", r"\1w=1400", meta["image"])
    return TEMPLATE.format(
        gradient=meta.get("gradient", "#2a2722"), image=html.escape(image),
        focus=meta.get("coverFocus", "center"), tagColor=meta.get("tagColor", "#33455e"),
        tag=html.escape(meta.get("tag", "").upper()), section=SECTION_LABEL.get(category, "NEWS"),
        size=size, headline=headline_html(head), logo=logo)


def render(paths):
    from playwright.sync_api import sync_playwright
    OUT_DIR.mkdir(exist_ok=True)
    logo = load_logo()
    tmp = ASSETS / "_cover.html"
    done = 0
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={"width": 1200, "height": 630})
        for path in paths:
            meta = read_meta(path)
            if not meta or not meta.get("image"):
                print(f"  ! pominięto {path}: brak #article-meta albo zdjęcia")
                continue
            tmp.write_text(build_doc(meta, logo), encoding="utf-8")
            page.goto(tmp.as_uri(), wait_until="networkidle")
            page.evaluate("document.fonts.ready")
            ok = page.evaluate("(() => { const i = document.querySelector('.ph'); return i.complete && i.naturalWidth > 0 })()")
            if not ok:
                print(f"  ! {meta['slug']}: zdjęcie się nie wczytało, okładka tylko z gradientem")
            out = OUT_DIR / f"{meta['slug']}.jpg"
            page.screenshot(path=str(out), type="jpeg", quality=86)
            done += 1
            print(f"  ✓ og/{out.name}")
        browser.close()
    tmp.unlink(missing_ok=True)
    print(f"Gotowe: {done} okładek.")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="*")
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--missing", action="store_true")
    a = ap.parse_args()
    paths = [Path(f) for f in a.files]
    if a.all or a.missing:
        for d in ("artykuly", "poradniki"):
            if (ROOT / d).is_dir():
                paths += sorted((ROOT / d).glob("*.html"))
    if a.missing:
        paths = [p for p in paths if not (OUT_DIR / f"{p.stem}.jpg").exists()]
    if not paths:
        sys.exit("Podaj plik(i) albo --all / --missing.")
    render(paths)


if __name__ == "__main__":
    main()
