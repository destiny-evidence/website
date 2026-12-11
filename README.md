# DESTINY Evidence — Astro site

Static Astro port of the WordPress site at https://destiny-evidence.org/
(GeneratePress child theme, exact design match).

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Local dev server |
| `npm run build` | Static build to `dist/` |
| `npm run preview` | Preview the build |
| `npm run sync:airtable` | Pull people & publications from Airtable into `src/data/*.json` + `public/images/people/` (needs `.env`, see `.env.example`) |
| `npm run build:full` | Airtable sync + build |
| `npm run import:wordpress` | Re-import page content from the wget mirror in `../site-mirror/` |

## Structure

- `src/layouts/BaseLayout.astro` — document shell (fonts, meta) + Header + Footer
- `src/components/Header.astro` — sticky main menu with dropdowns, current-section
  highlighting, mobile slideout menu, search modal (UI only — no backend search yet)
- `src/components/Footer.astro` — "Join our network" band, Wellcome badge, social links, wave divider
- Reusable blocks: `PageHero`, `Prose`, `Section`, `PeopleGrid`, `PeopleTable`,
  `PublicationList`
- `src/styles/global.css` — ported GeneratePress design system:
  `--contrast-2: #223860` (navy), `--contrast-3: #66D18F` (green),
  `--accent-2: #0A8C7A` (teal links); Nunito headings, Noto Sans body
- `src/data/menu.json` — the main menu tree (edit to rename/reorder navigation)
- `src/pages/*.astro` — thin page wrappers; body content lives in
  `src/mirror/pages/*.html` (imported with `?raw`), which keeps the original
  WordPress block/GenerateBlocks markup plus each page's own `<style>` block
- `src/mirror/pages/` + `public/wp-content/uploads/` — regenerated via
  `npm run import:wordpress` from the mirror copy

## Airtable-driven content

People and publications come from Airtable, not the WordPress copy:

- **Steering committee & research team** on `/consortium/` → `<PeopleGrid tag="…">`
- **Advisory board table** on `/advisory-board/` → `<PeopleTable tag="…">`
- **Journal articles** on `/journal-articles/` → `<PublicationList />`

`scripts/import-wordpress.py` marks those regions with `{{SLOT:…}}` tokens and the
generated pages swap them for the components, so the rest of the page stays an
exact copy while those sections stay live-synced.

## Notes / follow-ups

- Search: the modal UI is ported but there is no search backend; wire it to
  Pagefind or a static search provider when needed.
- The newsletter "Subscribe" links point to `/newsletter/` (the imported form
  page); hook it up to your newsletter provider.
- Matomo analytics from the old site was intentionally dropped.
