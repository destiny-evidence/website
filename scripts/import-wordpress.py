#!/usr/bin/env python3
"""Import mirrored WordPress pages into Astro pages.

Reads the wget mirror of destiny-evidence.org, extracts the body content of
every page (hero + article), rewrites internal links and image paths for the
Astro project, carries the page's GenerateBlocks CSS along, and writes
  src/content/pages/<slug>.html   – converted markup
  src/pages/<slug>.astro          – thin page wrapper using BaseLayout

Usage: python3 scripts/import-wordpress.py <mirror-root> [--only slug,slug]
"""
import html
import re
import sys
from pathlib import Path

PROJECT = Path(__file__).resolve().parent.parent
MIRROR = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("../site-mirror/destiny-evidence.org")
ONLY = None
if "--only" in sys.argv:
    ONLY = set(sys.argv[sys.argv.index("--only") + 1].split(","))

CONTENT_DIR = PROJECT / "src/mirror/pages"
PAGES_DIR = PROJECT / "src/pages"
CONTENT_DIR.mkdir(parents=True, exist_ok=True)
PAGES_DIR.mkdir(parents=True, exist_ok=True)

SKIP_DIRS = {"wp-json", "wp-content", "wp-includes", "wp-admin", "feed", "category", "tag", "comments"}

# ---------------------------------------------------------------- page map
def find_pages():
    """Return {slug: (html_path, page_id)} for every clean-slug page."""
    pages = {}
    for f in sorted(MIRROR.rglob("index.html")):
        rel = f.relative_to(MIRROR).as_posix()
        parts = rel.split("/")[:-1]
        if any(p in SKIP_DIRS or p.isdigit() for p in parts):
            continue
        slug = "/".join(parts)  # '' for home
        src = f.read_text(encoding="utf-8", errors="replace")
        m = re.search(r"(?:page-id|postid)-(\d+)", src)
        pages[slug] = (f, m.group(1) if m else None)
    return pages

PAGES = find_pages()
ID_TO_SLUG = {pid: slug for slug, (_, pid) in PAGES.items() if pid}
# duplicate page ids (renamed slugs) keep the first seen; prefer the shorter slug
for slug, (_, pid) in sorted(PAGES.items(), key=lambda kv: -len(kv[0])):  # last write wins -> shortest slug
    if pid:
        ID_TO_SLUG[pid] = slug

STYLE_ALLOW = re.compile(
    r"generateblocks|core-block-supports|wp-block-custom-css|page-hero|wp-container|wp-elements|wp-duotone"
)
STYLE_DENY = re.compile(r"emoji|block-library|block-heading|block-image|block-paragraph|block-columns|block-group|block-spacer|block-separator|block-buttons|block-list|block-quote|block-table|classic-theme|global-styles|img-auto-sizes|generate-style|generate-navigation|generate-offside")

TITLE_SUFFIX = re.compile(r"\s*[–—-]\s*DESTINY Evidence\s*$")

def clean_title(s):
    m = re.search(r"<title>(.*?)</title>", s, re.S)
    return TITLE_SUFFIX.sub("", html.unescape(m.group(1)).strip()) if m else ""

def meta_description(s):
    m = re.search(r'<meta name="description" content="([^"]*)"', s)
    return html.unescape(m.group(1)) if m else None

def extract_styles(s, slug=""):
    out = []
    for m in re.finditer(r"<style([^>]*)>(.*?)</style>", s, re.S):
        attrs, body = m.group(1), m.group(2).strip()
        if not body:
            continue
        if STYLE_DENY.search(attrs):
            continue
        if STYLE_ALLOW.search(attrs) or "gb-" in body or "wp-container" in body:
            body = rewrite_urls(body, slug)
            out.append(f"<style>{body}\n/*# source=page */</style>")
    return "\n".join(out)

import posixpath

def resolve_rel(slug, href):
    rel = posixpath.normpath(posixpath.join(slug, href)) if slug else posixpath.normpath(href)
    if rel.startswith('.'):
        rel = rel.lstrip('./')
    return '/' + rel.strip('/') + '/' if rel.strip('.') else '/'

def rewrite_urls(text, slug=''):
    # asset paths -> root-relative
    text = re.sub(r"url\((['\"]?)\.\.?/(?:[^'\")]*?/)?wp-content/", r"url(\1/wp-content/", text)
    text = re.sub(r"url\((['\"]?)https?://(?:www\.)?destiny-evidence\.org/", r"url(\1/", text)
    text = re.sub(r"""url\((['\"]?)wp-content/""", r"url(\1/wp-content/", text)
    text = re.sub(r'(?:src|href)="(?:\.\./|\./)+wp-content/', lambda m: m.group(0).split('"')[0] + '"/wp-content/', text)
    text = re.sub(r'(?:src|href)="https?://(?:www\.)?destiny-evidence\.org/', lambda m: m.group(0).split('"')[0] + '"/', text)
    text = re.sub(r'(?:src|href)="wp-content/', lambda m: m.group(0).split('"')[0] + '"/wp-content/', text)
    # page links: index.html@p=NNN.html (with optional ../ prefix) -> /slug/
    def p_link(m):
        pid = m.group(1)
        slug = ID_TO_SLUG.get(pid)
        return f'href="/{slug.strip("/")}/"' if slug else m.group(0)
    text = re.sub(r'href="(?:[^"]*/)?index\.html(?:@|%3F|\?)p=(\d+)\.html"', p_link, text)
    def fix_rel(m):
        raw = m.group(1)
        if 'index.html' in raw:
            raw = raw[: raw.find('index.html')] or './'
        if raw.startswith('..') or '/' in raw or raw.endswith('/'):
            return f'href="{resolve_rel(slug, raw)}"'
        return m.group(0)
    text = re.sub(r'href="(?!https?:|/|#|mailto:|tel:)([^"]*)"', fix_rel, text)
    # WP-only archives we do not mirror -> nearest equivalent
    text = re.sub(r'href="/(?:category/[^"]*|tag/[^"]*|20\d\d/[^"]*)"', 'href="/news/"', text)
    # drop the non-functional WP search widget form
    text = re.sub(r'<form[^>]*wp-block-search.*?</form>', '', text, flags=re.S)
    return text


# Pages whose synced sections are replaced by data-driven components
# slug -> { container-class regex : SLOT token }
TABLE_SLOTS = {"affiliation-table"}
SLOT_MAP = {
    "consortium": {r"gb-query-77f82d07": "PEOPLE_STEERING", r"gb-query-de4029fb": "PEOPLE_TEAM"},
    "advisory-board": {r"affiliation-table": "ADVISORY_TABLE"},
    "journal-articles": {r"wp-container-core-columns-is-layout-8f7618c7|wp-container-core-columns-is-layout-8f761849": "PUBLICATIONS"},
}
# SLOT token -> Astro JSX to render instead
SLOT_JSX = {
    "PEOPLE_STEERING": ("PeopleGrid", {"tag": "Steering committee"}),
    "PEOPLE_TEAM": ("PeopleGrid", {"tag": "Project team"}),
    "ADVISORY_TABLE": ("PeopleTable", {"tag": "Advisory board"}),
    "PUBLICATIONS": ("PublicationList", {}),
}

def replace_div_class(body: str, class_re: str, token: str, tag: str = "div"):
    """Replace the first element with class matching class_re (balanced) with the slot token."""
    m = re.search(r"<" + tag + r"[^>]*class=\"[^\"]*" + class_re + r"[^\"]*\"[^>]*>", body)
    if not m:
        print(f"  WARN slot container not found: {class_re}")
        return body, False
    depth = 0
    pos = m.start()
    for tm in re.finditer(r"<" + tag + r"\b|</" + tag + ">", body[pos:]):
        if tm.group(0) == "</" + tag + ">":
            depth -= 1
            if depth == 0:
                end = pos + tm.end()
                return body[: m.start()] + "{{SLOT:" + token + "}}" + body[end:], True
        else:
            depth += 1
    return body, False

def extract_body(s, slug=""):
    footer_pos = s.find('<div class="site-footer')
    if footer_pos == -1:
        footer_pos = s.find("site-footer")
    # content starts after the last </nav> before the footer (skips slideout nav, which is after it)
    nav_end = s.rfind('</nav>', 0, footer_pos if footer_pos != -1 else len(s))
    start = nav_end + len('</nav>') if nav_end != -1 else s.find("</head>") + len("</head>")
    end = s.find('<div class="site-footer')
    if end == -1:
        end = s.find("site-footer")
    body = s[start:end]
    body = re.sub(r'<main\b[^>]*>', '<div class="site-main-inner">', body)
    body = re.sub(r'</main>', '</div>', body)
    body = re.sub(r"<!--.*?-->", "", body, flags=re.S)
    body = re.sub(r"<script\b.*?</script>", "", body, flags=re.S)
    body = re.sub(r'<style\b.*?</style>', "", body, flags=re.S)
    # drop srcset/sizes/fetchpriority/decoding noise
    body = re.sub(r'\s(?:srcset|sizes|fetchpriority|decoding|loading)="[^"]*"', "", body)
    body = rewrite_urls(body, slug)
    body = re.sub(r"\n{3,}", "\n\n", body).strip()
    return body

TEMPLATE = """---
import BaseLayout from '../layouts/BaseLayout.astro';
import body from '/src/mirror/pages/{slug}.html?raw';
---

<BaseLayout title={{title}}{desc_line}>
  <Fragment set:html={body} />
</BaseLayout>
"""

def write_page(slug, html_path):
    src = html_path.read_text(encoding="utf-8", errors="replace")
    title = clean_title(src) or slug or "DESTINY Evidence"
    desc = meta_description(src)
    body = extract_body(src)
    styles = extract_styles(src)
    slots_present = []
    for cls_re, token in SLOT_MAP.get(slug, {}).items():
        tag = "table" if cls_re in TABLE_SLOTS else "div"
        body, ok = replace_div_class(body, cls_re, token, tag)
        if ok:
            slots_present.append(token)
    out_html = body + ("\n" + styles if styles else "")
    (CONTENT_DIR / f"{(slug or 'index').replace('/', '__')}.html").write_text(out_html, encoding="utf-8")
    desc_line = f"\n  description={desc!r}" if desc else ""
    if slots_present:
        imports = "import PeopleGrid from '/src/components/PeopleGrid.astro';\nimport PeopleTable from '/src/components/PeopleTable.astro';\nimport PublicationList from '/src/components/PublicationList.astro';\n"
        imports = imports  # noqa
        cases = "\n".join(f"    {t!r}: [{SLOT_JSX[t][0]}, {SLOT_JSX[t][1]}]," for t in slots_present)
        astro = (
            "---\n"
            "import BaseLayout from '/src/layouts/BaseLayout.astro';\n" + imports +
            f"import rawBody from '/src/mirror/pages/{(slug or 'index').replace('/', '__')}.html?raw';\nconst body = typeof rawBody === 'string' ? rawBody : (rawBody as {{ default: string }}).default;\n"
            f"const title = {title!r};\n"
            "const SLOTS: Record<string, [any, Record<string, string>]> = {\n" + cases + "\n};\n"
            "const segments = body.split(/{{SLOT:([A-Z_]+)}}/);\n"
            "---\n\n"
            f"<BaseLayout title={{title}}{desc_line}>\n"
            "  {segments.map((seg, i) => {\n"
            "    if (i % 2) {\n"
            "      const entry = SLOTS[seg];\n"
            "      if (!entry) return null;\n"
            "      const [Comp, props] = entry;\n"
            "      return <Comp {...props} />;\n"
            "    }\n"
            "    return <Fragment set:html={seg} />;\n"
            "  })}\n"
            "</BaseLayout>\n"
        )
    else:
        astro = (
            "---\n"
            "import BaseLayout from '/src/layouts/BaseLayout.astro';\n"
            f"import rawBody from '/src/mirror/pages/{(slug or 'index').replace('/', '__')}.html?raw';\nconst body = typeof rawBody === 'string' ? rawBody : (rawBody as {{ default: string }}).default;\n"
            f"const title = {title!r};\n"
            "---\n\n"
            f"<BaseLayout title={{title}}{desc_line}>\n"
            "  <Fragment set:html={body} />\n"
            "</BaseLayout>\n"
        )
    target = PAGES_DIR / (f"{slug}/index.astro" if slug else "index.astro")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(astro, encoding="utf-8")
    return title

count = 0
for slug, (path, pid) in sorted(PAGES.items()):
    if ONLY is not None and (slug or "index") not in ONLY:
        continue
    try:
        t = write_page(slug, path)
        count += 1
        print(f"ok  {slug or '(home)':<60} {t[:50]}")
    except Exception as e:
        print(f"FAIL {slug or '(home)'}: {e}")
print(f"{count} pages imported")
