/**
 * Airtable sync script.
 * Fetches team members from Airtable, writes src/data/people.json.
 * Usage: node scripts/sync-airtable.mjs [--from-file <people-records.json>]
 *
 * People table fields (as returned by the Airtable API):
 *   - "Name"                 person name
 *   - "Air Sync Title Field" tag string in the form
 *                            "Maria Pontes | Role_SC | Lead_A, Lead_B | Team_X, Team_Y"
 *                            — first segment is the title, the rest are comma-separated
 *                            tokens; Role_SC = steering committee, Team_* = project team,
 *                            Lead_* = lead role.
 *   - "Photo"                attachments, each with several renditions
 *                            (thumbnails.small / .large / .full and the original url);
 *                            the smallest rendition still large enough for
 *                            IMG_MAX_SIZE is downloaded, downscaled to max
 *                            IMG_MAX_SIZE x IMG_MAX_SIZE px (default 150), and stored.
 *   - "Order"                sort key for the people grid — a zero-padded STRING
 *                            (e.g. "0010"); must stay a string, the zero prefix matters.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import dotenv from 'dotenv';

dotenv.config();

const {
  AIRTABLE_API_KEY,
  AIRTABLE_BASE_ID,
  AIRTABLE_PEOPLE_TABLE = 'People',
  AIRTABLE_PUBLICATIONS_TABLE = 'Publications',
  AIRTABLE_PEOPLE_NAME_FIELD = 'Name',
  AIRTABLE_PEOPLE_TITLE_FIELD = 'Air Sync Title Field',
  AIRTABLE_PEOPLE_PHOTO_FIELD = 'Photo',
  AIRTABLE_PEOPLE_ORDER_FIELD = 'Order',
  AIRTABLE_PEOPLE_ORGANIZATION_FIELD = 'Organisation',
  AIRTABLE_PUB_TITLE_FIELD = 'Title',
  AIRTABLE_PUB_AUTHORS_FIELD = 'Authors',
  AIRTABLE_PUB_YEAR_FIELD = 'Year',
  AIRTABLE_PUB_VENUE_FIELD = 'Venue',
  AIRTABLE_PUB_DOI_URL_FIELD = 'URL',
  AIRTABLE_PUB_TYPE_FIELD = 'Type',
  AIRTABLE_PUB_TAGS_FIELD = 'Tags',
} = process.env;

// Optional: cap for the locally stored images (square, in px). Defaults to 150.
const IMG_MAX_SIZE = Number(process.env.IMG_MAX_SIZE) || 150;

function requireAirtableConfig() {
  if (!AIRTABLE_API_KEY || !AIRTABLE_BASE_ID) {
    console.error('Missing AIRTABLE_API_KEY or AIRTABLE_BASE_ID in .env');
    process.exit(1);
  }
}

const ROOT = process.cwd();
const PEOPLE_OUT = path.join(ROOT, 'src/data/people.json');
const PEOPLE_OUT_RAW = path.join(ROOT, 'src/data/people_raw.json');
const PUBS_OUT = path.join(ROOT, 'src/data/publications.json');
const IMAGES_DIR = path.join(ROOT, 'public/images/people');

function slugify(value = '') {
  return value
    .toString()
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '-');
}

function normalizeTags(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((t) => String(t).trim()).filter(Boolean);
  }
  return String(raw)
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
}

function humanize(token) {
  const text = token.replace(/_/g, ' ').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Parse the "Air Sync Title Field" string into { tags, role }.
 * Format: "<title> | Role_SC | Lead_A, Lead_B | Team_X, Team_Y" (segments optional).
 * Role_SC maps to "Steering committee"; any token also implies "Project team";
 * Team_* tokens additionally become their own filter tags; Lead_* tokens fill the role.
 */
function parseTitleField(raw) {
  const tags = new Set();
  const leads = [];

  if (typeof raw === 'string' && raw.trim()) {
    const tokens = raw
      .split('|')
      .slice(1) // first segment is the person title, not a tag
      .flatMap((segment) => segment.split(','))
      .map((token) => token.trim())
      .filter(Boolean);

    for (const token of tokens) {
      if (token === 'Role_SC') {
        tags.add('Steering committee');
        tags.add('Project team');
      } else if (token.startsWith('Team_')) {
        tags.add('Project team');
        tags.add(humanize(token.slice('Team_'.length)));
      } else if (token.startsWith('Lead_')) {
        tags.add('Project team');
        leads.push(`Lead for ${humanize(token.slice('Lead_'.length))}`);
      }
    }
  }

  return { tags: [...tags], role: leads.join(', ') };
}

/** Small thumbnail for the person card; other renditions are ignored. */
function thumbnailUrl(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const first = attachments[0];
  return first.thumbnails?.small?.url || first.thumbnails?.large?.url || first.url || null;
}

// Approximate longest-side sizes (in px) of Airtable's predefined renditions.
const RENDITION_LIMITS = [
  ['small', 80],
  ['large', 500],
  ['full', 1000],
];

/**
 * Pick the smallest rendition still large enough to fill the IMG_MAX_SIZE box,
 * so we never download the full-scale original when a thumbnail suffices.
 * If every rendition is smaller than the cap, the largest available is used.
 */
function bestImageUrl(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const first = attachments[0];

  const candidates = RENDITION_LIMITS.map(([name, limit]) => ({
    url: first.thumbnails?.[name]?.url,
    limit,
  })).filter((c) => c.url);

  if (first.url) {
    const originalMax = first.width && first.height ? Math.max(first.width, first.height) : Infinity;
    candidates.push({ url: first.url, limit: originalMax });
  }
  if (candidates.length === 0) return null;

  const sufficient = candidates.filter((c) => c.limit >= IMG_MAX_SIZE);
  if (sufficient.length > 0) {
    return sufficient.reduce((a, b) => (a.limit <= b.limit ? a : b)).url;
  }
  return candidates.reduce((a, b) => (a.limit >= b.limit ? a : b)).url;
}

async function fetchAllRecords(tableName) {
  requireAirtableConfig();
  const records = [];
  let offset = '';

  do {
    const url = new URL(
      `https://api.airtable.com/v0/${AIRTABLE_BASE_ID}/${encodeURIComponent(tableName)}`
    );
    url.searchParams.set('pageSize', '100');
    if (offset) url.searchParams.set('offset', offset);

    const res = await fetch(url.toString(), {
      headers: {
        Authorization: `Bearer ${AIRTABLE_API_KEY}`,
      },
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Airtable error (${tableName} - ${res.status}): ${body}`);
    }

    const data = await res.json();
    records.push(...(data.records || []));
    offset = data.offset || '';
  } while (offset);

  return records;
}

function extensionFromUrlOrMime(url = '', mime = '') {
  const cleanUrl = url.split('?')[0].toLowerCase();
  const extMatch = cleanUrl.match(/\.(jpe?g|png|webp|gif|avif)$/);
  if (extMatch) {
    return extMatch[1] === 'jpeg' ? 'jpg' : extMatch[1];
  }
  if (mime.includes('png')) return 'png';
  if (mime.includes('webp')) return 'webp';
  if (mime.includes('gif')) return 'gif';
  return 'jpg';
}

async function downloadPersonImage(attachments, personSlug) {
  const first = Array.isArray(attachments) ? attachments[0] : null;
  const sourceUrl = bestImageUrl(attachments);
  if (!sourceUrl) return null;

  const imgRes = await fetch(sourceUrl);
  if (!imgRes.ok) {
    console.warn(`Warning: Could not download image for ${personSlug} (${imgRes.status})`);
    return null;
  }

  // Smallest rendition that still covers IMG_MAX_SIZE; trust the served content type.
  const mime = imgRes.headers.get('content-type') || first?.type || '';
  const ext = extensionFromUrlOrMime(sourceUrl, mime);
  const filename = `${personSlug}.${ext}`;
  const destPath = path.join(IMAGES_DIR, filename);

  // Store only a downscaled copy (max IMG_MAX_SIZE on both sides, sharp keeps format).
  const buffer = Buffer.from(await imgRes.arrayBuffer());
  const resized = await sharp(buffer)
    .resize({ width: IMG_MAX_SIZE, height: IMG_MAX_SIZE, fit: 'inside', withoutEnlargement: true })
    .toBuffer();
  await fs.writeFile(destPath, resized);
  return `/images/people/${filename}`;
}

async function syncPeople({ fromFile } = {}) {
  await fs.mkdir(IMAGES_DIR, { recursive: true });

  let rawRecords;
  if (fromFile) {
    rawRecords = JSON.parse(await fs.readFile(fromFile, 'utf8'));
    console.log(`Loaded ${rawRecords.length} people records from ${fromFile}`);
  } else {
    rawRecords = await fetchAllRecords(AIRTABLE_PEOPLE_TABLE);
  await fs.writeFile(PEOPLE_OUT_RAW, JSON.stringify(rawRecords, null, 2) + '\n', 'utf8');
  }

  const usedSlugs = new Set();
  const people = [];
  for (const rec of rawRecords) {
    const f = rec.fields || {};
    const name = String(f[AIRTABLE_PEOPLE_NAME_FIELD] || '').trim();
    if (!name) continue;

    let slug = slugify(name) || rec.id.toLowerCase();
    if (usedSlugs.has(slug)) slug = `${slug}-${rec.id.toLowerCase()}`;
    usedSlugs.add(slug);

    const { tags, role } = parseTitleField(f[AIRTABLE_PEOPLE_TITLE_FIELD]);

    // "Order" is a zero-padded string sort key ("0010") — keep it a string;
    // missing/blank orders sort last.
    const orderRaw = f[AIRTABLE_PEOPLE_ORDER_FIELD];
    const order = orderRaw == null || orderRaw === '' ? '9999' : String(orderRaw).trim();

    let image = thumbnailUrl(f[AIRTABLE_PEOPLE_PHOTO_FIELD]);
    if (image && !fromFile) {
      image = await downloadPersonImage(f[AIRTABLE_PEOPLE_PHOTO_FIELD], slug);
    }
    const organization = String(f[AIRTABLE_PEOPLE_ORGANIZATION_FIELD] || '').trim();

    people.push({
      id: rec.id,
      slug,
      name,
      role,
      organization,
      tags,
      image,
      order,
    });
  }

  // Zero-padded string compare keeps "0010" before "0100".
  people.sort((a, b) => a.order.localeCompare(b.order) || a.name.localeCompare(b.name));
  await fs.writeFile(PEOPLE_OUT, JSON.stringify(people, null, 2) + '\n', 'utf8');
  console.log(`Synced ${people.length} people -> src/data/people.json`);
}

async function syncPublications() {
  const rawRecords = await fetchAllRecords(AIRTABLE_PUBLICATIONS_TABLE);

  const publications = rawRecords
    .map((rec) => {
      const f = rec.fields || {};
      const title = String(f[AIRTABLE_PUB_TITLE_FIELD] || '').trim();
      if (!title) return null;

      return {
        id: rec.id,
        title,
        authors: String(f[AIRTABLE_PUB_AUTHORS_FIELD] || '').trim(),
        year: f[AIRTABLE_PUB_YEAR_FIELD] ? String(f[AIRTABLE_PUB_YEAR_FIELD]).trim() : '',
        venue: String(f[AIRTABLE_PUB_VENUE_FIELD] || '').trim(),
        url: String(f[AIRTABLE_PUB_DOI_URL_FIELD] || '').trim(),
        type: String(f[AIRTABLE_PUB_TYPE_FIELD] || 'Article').trim(),
        tags: normalizeTags(f[AIRTABLE_PUB_TAGS_FIELD]),
      };
    })
    .filter(Boolean)
    .sort((a, b) => (b.year || '').localeCompare(a.year || '') || a.title.localeCompare(b.title));

  await fs.writeFile(PUBS_OUT, JSON.stringify(publications, null, 2) + '\n', 'utf8');
  console.log(`Synced ${publications.length} publications -> src/data/publications.json`);
}

async function main() {
  const args = process.argv.slice(2);
  const fromIndex = args.indexOf('--from-file');
  const fromFile = fromIndex !== -1 ? args[fromIndex + 1] : undefined;

  await syncPeople({ fromFile });
  // await syncPublications();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
