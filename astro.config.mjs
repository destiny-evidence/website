import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import { unified } from '@astrojs/markdown-remark';
import remarkWpBlockClasses from './src/plugins/remark-wp-block-classes.mjs';

// 301 redirects from the legacy flat URLs to the nested routes introduced
// when src/pages/ was re-organised to mirror the menu hierarchy.
const r = (destination) => ({ status: 301, destination });

export default defineConfig({
  site: 'https://destiny-evidence.org',
  output: 'static',
  // Astro 7 defaults to the satteri markdown processor, which runs no remark
  // plugins; opt back into unified so MDX pages get the wp-block classes.
  markdown: {
    processor: unified({ remarkPlugins: [remarkWpBlockClasses] }),
  },
  integrations: [mdx()],
  redirects: {
    '/consortium/': r('/what-we-do/consortium/'),
    '/co-creation/': r('/what-we-do/co-creation/'),
    '/advisory-board/': r('/what-we-do/advisory-board/'),
    '/destiny-repository/': r('/tools/destiny-repository/'),
    '/agentic-map-builder/': r('/tools/agentic-map-builder/'),
    '/data-extraction-evaluation-toolkit/': r('/tools/data-extraction-evaluation-toolkit/'),
    '/open-data-system/': r('/tools/open-data-system/'),
    '/technical-roadmap/': r('/tools/technical-roadmap/'),
    '/climate-and-health-repository/': r('/evidence/climate-and-health-repository/'),
    '/cities/': r('/evidence/cities/'),
    '/mortality-morbidity/': r('/evidence/mortality-morbidity/'),
    '/food-systems/': r('/evidence/food-systems/'),
    '/urban-heat/': r('/evidence/urban-heat/'),
    '/nature-based-solutions/': r('/evidence/nature-based-solutions/'),
    '/responsible-ai-use/': r('/learning/responsible-ai-use/'),
    '/open-data-standards/': r('/learning/open-data-standards/'),
    '/storytelling/': r('/learning/storytelling/'),
    '/journal-articles/': r('/latest/journal-articles/'),
    '/living-evidence/': r('/latest/living-evidence/'),
    '/news/': r('/latest/news/'),
    '/events/': r('/latest/events/'),
    '/newsletter/': r('/latest/newsletter/'),
    '/events/destiny-hackathon-2026/': r('/latest/events/destiny-hackathon-2026/'),
    '/events/living-evidence-update-signal/': r('/latest/events/living-evidence-update-signal/'),
    '/events/mapping-climate-and-health-vulnerability-through-an-equity-lens/': r(
      '/latest/events/mapping-climate-and-health-vulnerability-through-an-equity-lens/'
    ),
    '/events/open-data-format-hackathon/': r('/latest/events/open-data-format-hackathon/'),
    '/events/test-the-dests-and-deet/': r('/latest/events/test-the-dests-and-deet/'),
    '/events/the-storytelling-hackathon-team/': r('/latest/events/the-storytelling-hackathon-team/'),
  },
});
