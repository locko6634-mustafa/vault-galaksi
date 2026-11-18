// Markdown notundan dizin bilgisi çıkarır: özellikler, başlık, takma adlar, etiketler, bağlantılar, başlıklar.
import { noteName } from './util.js';

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;
const MDLINK = /(!?)\[([^\]\n]*)\]\(<?([^)\s>]+?)>?(?:\s+"[^"]*")?\)/g;
const TAG = /(^|[\s(,;])#([\p{L}\p{N}_\-/]+)/gu;
const INLINE_CODE = /`[^`\n]*`/g;
const LINE_TEXT_MAX = 240;

const unquote = (s) => {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  return t;
};

/** YAML alt kümesi: `anahtar: değer`, `anahtar: [a, b]`, `anahtar:` + `  - öğe`. JSON da kabul edilir. */
export function parseFrontmatter(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') return obj;
    } catch {
      /* YAML olarak dene */
    }
  }
  const out = {};
  let listKey = null;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = /^\s+-\s*(.*)$/.exec(line) || (listKey && /^-\s+(.*)$/.exec(line));
    if (item && listKey) {
      if (!Array.isArray(out[listKey])) out[listKey] = [];
      const v = unquote(item[1]);
      if (v) out[listKey].push(v);
      continue;
    }
    const m = /^([^\s:#][^:]*?):(?:\s+(.*)|\s*)$/.exec(line);
    if (!m) {
      if (/^\S/.test(line)) listKey = null;
      continue;
    }
    const key = m[1].trim();
    const val = (m[2] || '').trim();
    if (!val) {
      out[key] = '';
      listKey = key;
      continue;
    }
    listKey = null;
    if (val.startsWith('[') && val.endsWith(']')) {
      out[key] = val.slice(1, -1).split(',').map(unquote).filter(Boolean);
    } else {
      out[key] = unquote(val);
    }
  }
  return out;
}

const toList = (v) => {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  if (typeof v === 'string' && v.trim()) return v.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
  return [];
};

/** Bağlantı hedefini parçalar: "not#başlık|görünen" → { target, heading, display } */
export function splitLinkTarget(inner) {
  const pipe = inner.indexOf('|');
  const left = pipe === -1 ? inner : inner.slice(0, pipe);
  const display = pipe === -1 ? '' : inner.slice(pipe + 1).trim();
  const hash = left.indexOf('#');
  const target = (hash === -1 ? left : left.slice(0, hash)).trim();
  const heading = hash === -1 ? '' : left.slice(hash + 1).replace(/^\^/, '').trim();
  return { target, heading, display };
}

/**
 * @param {string} path
 * @param {string} content
 */
export function parseNote(path, content) {
  const lines = String(content || '').split('\n');
  let frontmatter = null;
  let start = 0;
  if (lines[0] && lines[0].replace(/\r$/, '').trim() === '---') {
    const limit = Math.min(lines.length, 400);
    for (let i = 1; i < limit; i += 1) {
      const t = lines[i].replace(/\r$/, '').trim();
      if (t === '---' || t === '...') {
        frontmatter = parseFrontmatter(lines.slice(1, i).join('\n'));
        start = i + 1;
        break;
      }
    }
  }

  const fm = frontmatter || {};
  const tags = new Set(toList(fm.tags ?? fm.tag).map((t) => t.replace(/^#/, '')));
  const rawAliases = fm.aliases ?? fm.alias;
  const aliases = Array.isArray(rawAliases)
    ? rawAliases.map((a) => String(a).trim()).filter(Boolean)
    : typeof rawAliases === 'string'
      ? rawAliases.split(',').map((s) => s.trim()).filter(Boolean)
      : [];
  const links = [];
  const headings = [];
  let h1 = '';
  let fence = null;

  for (let i = start; i < lines.length; i += 1) {
    const raw = lines[i].replace(/\r$/, '');
    const fm2 = FENCE.exec(raw);
    if (fence) {
      if (fm2 && fm2[1][0] === fence[0] && fm2[1].length >= fence.length) fence = null;
      continue;
    }
    if (fm2) {
      fence = fm2[1];
      continue;
    }
    const hm = HEADING.exec(raw);
    if (hm) {
      const text = hm[2].trim();
      headings.push({ level: hm[1].length, text, line: i + 1 });
      if (!h1 && hm[1].length === 1) h1 = text;
    }
    if (!raw.includes('[') && !raw.includes('#')) continue;
    const line = raw.replace(INLINE_CODE, (s) => ' '.repeat(s.length));
    const text = raw.trim().slice(0, LINE_TEXT_MAX);

    WIKILINK.lastIndex = 0;
    let m;
    while ((m = WIKILINK.exec(line))) {
      const parts = splitLinkTarget(m[2]);
      if (!parts.target) continue;
      links.push({ ...parts, embed: m[1] === '!', line: i + 1, col: m.index, text });
    }
    if (line.includes('](')) {
      MDLINK.lastIndex = 0;
      while ((m = MDLINK.exec(line))) {
        const href = m[3];
        if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) continue;
        let decoded = href;
        try {
          decoded = decodeURI(href);
        } catch {
          /* olduğu gibi */
        }
        const hash = decoded.indexOf('#');
        links.push({
          target: hash === -1 ? decoded : decoded.slice(0, hash),
          heading: hash === -1 ? '' : decoded.slice(hash + 1),
          display: m[2],
          embed: m[1] === '!',
          markdown: true,
          line: i + 1,
          col: m.index,
          text,
        });
      }
    }
    if (line.includes('#') && !hm) {
      TAG.lastIndex = 0;
      while ((m = TAG.exec(line))) {
        const tag = m[2].replace(/[/-]+$/, '');
        if (tag && /[^\d/]/u.test(tag)) tags.add(tag);
      }
    }
  }

  const fmTitle = typeof fm.title === 'string' ? fm.title.trim() : '';
  return {
    path,
    name: noteName(path),
    title: fmTitle || h1 || noteName(path),
    aliases,
    tags: [...tags],
    links,
    headings,
    frontmatter,
  };
}
