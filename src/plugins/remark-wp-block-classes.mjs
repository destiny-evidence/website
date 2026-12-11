/**
 * Remark plugin that assigns the WordPress block classes the migrated
 * stylesheets expect to the elements Markdown generates, so every .mdx page
 * rendered through BaseLayout/Prose matches the original site's markup:
 *
 *   p        -> .wp-block-paragraph
 *   h2, h3   -> .wp-block-heading (content wrapped in <strong>, as exported)
 *   ul       -> .wp-block-list
 *   ol       -> .wp-block-list
 */

const BLOCK_CLASSES = {
  paragraph: 'wp-block-paragraph',
  heading: 'wp-block-heading',
  list: 'wp-block-list',
};

export default function remarkWpBlockClasses() {
  return (tree) => {
    walk(tree);
  };
}

function walk(node) {
  if (!node.children) return;
  for (const child of node.children) {
    const className = BLOCK_CLASSES[child.type];
    // Leave single-line list content alone: WordPress renders <li>text</li>,
    // and a classed <p> inside the item would add unwanted margins.
    if (className && !(child.type === 'paragraph' && node.type === 'listItem')) {
      child.data ??= {};
      child.data.hProperties = { ...child.data.hProperties, class: className };
    }
    // Headings in the original WordPress markup wrap their text in <strong>.
    if (child.type === 'heading' && child.depth >= 2) {
      child.children = [{ type: 'strong', children: child.children }];
    }
    walk(child);
  }
}
