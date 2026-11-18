// Saf metin yardımcıları (DOM'dan bağımsız; node --test ile sınanır).
// Editör ve okuma görünümü ortak kullanır.

// ---------------------------------------------------------------- satır sonu / BOM

const BOM = '﻿';

/**
 * Disk içeriğinin biçimini algılar ve editöre verilecek iç metni üretir.
 * - bom: dosya U+FEFF ile başlıyorsa true (iç metinden çıkarılır, kayıtta geri eklenir)
 * - eol: 'lf' | 'crlf' | 'mixed'. Yalnız CRLF içeren dosyada iç metin LF'ye çevrilir ve
 *   kayıtta yeniden CRLF yapılır. Karışık (ya da yalnız CR içeren) dosyada metin olduğu gibi
 *   bırakılır; editör bu durumda yalnız "\n"'i satır ayırıcı sayar, "\r" karakterleri korunur.
 */
export function decodeContent(raw) {
  const s = String(raw ?? '');
  const bom = s.startsWith(BOM);
  let body = bom ? s.slice(1) : s;
  const crlf = countMatches(body, /\r\n/g);
  const cr = countMatches(body, /\r/g); // CRLF'deki \r dahil
  const lf = countMatches(body, /\n/g); // CRLF'deki \n dahil
  let eol = 'lf';
  if (cr === 0) eol = 'lf';
  else if (crlf === cr && crlf === lf) eol = 'crlf';
  else eol = 'mixed';
  if (eol === 'crlf') body = body.replace(/\r\n/g, '\n');
  return { text: body, format: { bom, eol } };
}

/** decodeContent'in tersi: iç metni diskteki biçime çevirir. */
export function encodeContent(text, format) {
  let s = String(text ?? '');
  if (format?.eol === 'crlf') s = s.replace(/\r?\n/g, '\r\n');
  if (format?.bom) s = BOM + s;
  return s;
}

function countMatches(s, re) {
  let n = 0;
  re.lastIndex = 0;
  while (re.exec(s)) n++;
  return n;
}

// ---------------------------------------------------------------- frontmatter

const FM_OPEN = /^---[ \t]*$/;
const FM_CLOSE = /^(?:---|\.\.\.)[ \t]*$/;

/**
 * Dosya başındaki `---` … `---` bloğunu bulur.
 * Dönüş: null ya da { raw, startLine:0, endLine (kapanış satırı, 0 tabanlı), bodyStart (karakter),
 *   data (ayrıştırılabildiyse nesne), kind: 'json'|'yaml'|'empty'|'invalid' }
 */
export function parseFrontmatter(text) {
  const s = String(text ?? '');
  if (!s.startsWith('---')) return null;
  const lines = s.split('\n');
  if (!FM_OPEN.test(stripCR(lines[0]))) return null;
  let pos = lines[0].length + 1;
  for (let i = 1; i < lines.length; i++) {
    const l = stripCR(lines[i]);
    if (FM_CLOSE.test(l)) {
      const raw = lines.slice(1, i).map(stripCR).join('\n');
      const bodyStart = Math.min(s.length, pos + lines[i].length + 1);
      return { raw, startLine: 0, endLine: i, endOffset: pos + lines[i].length, bodyStart, ...parseProps(raw) };
    }
    pos += lines[i].length + 1;
  }
  return null;
}

function stripCR(l) {
  return l.endsWith('\r') ? l.slice(0, -1) : l;
}

/** Frontmatter gövdesini çözümler: önce JSON, olmazsa YAML benzeri basit sözdizimi. */
export function parseProps(raw) {
  const t = raw.trim();
  if (!t) return { kind: 'empty', data: {} };
  if (t.startsWith('{')) {
    try {
      const data = JSON.parse(t);
      if (data && typeof data === 'object' && !Array.isArray(data)) return { kind: 'json', data };
    } catch { /* YAML'a düş */ }
  }
  const data = parseSimpleYaml(raw);
  return data ? { kind: 'yaml', data } : { kind: 'invalid', data: null };
}

/** Yalnız düz anahtar: değer, satır içi [a, b] listeler ve `- x` liste öğeleri. */
export function parseSimpleYaml(raw) {
  const out = {};
  let lastKey = null;
  let ok = false;
  for (const line0 of raw.split('\n')) {
    const line = stripCR(line0);
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const item = /^\s+-\s*(.*)$/.exec(line) || (lastKey && /^-\s+(.*)$/.exec(line));
    if (item && lastKey) {
      if (!Array.isArray(out[lastKey])) out[lastKey] = out[lastKey] == null || out[lastKey] === '' ? [] : [out[lastKey]];
      out[lastKey].push(yamlScalar(item[1]));
      continue;
    }
    const kv = /^([^:\s][^:]*?)\s*:(?:\s+(.*)|\s*)$/.exec(line);
    if (kv) {
      ok = true;
      lastKey = kv[1].trim().replace(/^["']|["']$/g, '');
      const v = (kv[2] ?? '').trim();
      if (v.startsWith('[') && v.endsWith(']')) {
        out[lastKey] = v.slice(1, -1).split(',').map((x) => yamlScalar(x.trim())).filter((x) => x !== '');
      } else out[lastKey] = v === '' ? null : yamlScalar(v);
      continue;
    }
    if (lastKey && /^\s+\S/.test(line) && typeof out[lastKey] === 'string') {
      out[lastKey] += ' ' + line.trim();
      continue;
    }
    return null; // tanınmayan satır
  }
  return ok ? out : null;
}

function yamlScalar(v) {
  if (/^".*"$/.test(v) || /^'.*'$/.test(v)) return v.slice(1, -1);
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v === 'null' || v === '~') return null;
  if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return v;
}

// ---------------------------------------------------------------- görev kutusu

const TASK_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX\-/])\](?=\s|$)/;
const LIST_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)/;

/** line (0 tabanlı) satırındaki görev kutusunu checked durumuna getirir. Görev değilse metni değiştirmez. */
export function setTaskAtLine(text, line, checked) {
  const lines = text.split('\n');
  if (line < 0 || line >= lines.length) return text;
  const m = TASK_RE.exec(lines[line]);
  if (!m) return text;
  const mark = checked ? 'x' : ' ';
  lines[line] = m[1] + '[' + mark + ']' + lines[line].slice(m[0].length);
  return lines.join('\n');
}

/**
 * Ctrl+Enter davranışı: tek satır için yeni metni döndürür.
 * görev → işaretle/kaldır; liste öğesi → görev yap; düz satır → "- [ ] " ekle.
 */
export function cycleTaskLine(lineText) {
  const t = TASK_RE.exec(lineText);
  if (t) {
    const checked = t[2] !== ' ';
    return t[1] + '[' + (checked ? ' ' : 'x') + ']' + lineText.slice(t[0].length);
  }
  const l = LIST_RE.exec(lineText);
  if (l) return l[1] + '[ ] ' + lineText.slice(l[0].length);
  const ind = /^\s*/.exec(lineText)[0];
  return ind + '- [ ] ' + lineText.slice(ind.length);
}

export function isTaskLine(lineText) {
  return TASK_RE.test(lineText);
}

// ---------------------------------------------------------------- wikilink

/** "hedef#başlık|takma" → { target, heading, alias, blockId } */
export function parseWikilinkInner(inner) {
  let s = String(inner);
  let alias = null;
  const bar = s.indexOf('|');
  if (bar >= 0) {
    alias = s.slice(bar + 1);
    s = s.slice(0, bar);
  }
  let heading = null;
  let blockId = null;
  const hash = s.indexOf('#');
  if (hash >= 0) {
    const h = s.slice(hash + 1);
    s = s.slice(0, hash);
    if (h.startsWith('^')) blockId = h.slice(1);
    else heading = h.split('#').filter(Boolean).pop() ?? h;
  }
  return { target: s.trim(), heading: heading?.trim() || null, alias: alias?.trim() || null, blockId };
}

/** Metindeki tüm [[…]] ve ![[…]] bağlantıları. */
export function findWikilinks(text) {
  const out = [];
  const re = /(!?)\[\[([^\[\]\n]+?)\]\]/g;
  let m;
  while ((m = re.exec(text))) {
    out.push({ from: m.index, to: m.index + m[0].length, embed: m[1] === '!', ...parseWikilinkInner(m[2]) });
  }
  return out;
}

/** Satırdaki col konumunu kapsayan wikilink (ya da markdown bağlantısı). */
export function linkAt(lineText, col) {
  for (const w of findWikilinks(lineText)) {
    if (col >= w.from && col <= w.to) return { kind: 'wiki', ...w };
  }
  const re = /\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m;
  while ((m = re.exec(lineText))) {
    if (col >= m.index && col <= m.index + m[0].length) return { kind: 'md', from: m.index, to: m.index + m[0].length, text: m[1], url: m[2] };
  }
  const u = /https?:\/\/[^\s<>()\]]+/g;
  while ((m = u.exec(lineText))) {
    if (col >= m.index && col <= m.index + m[0].length) return { kind: 'url', from: m.index, to: m.index + m[0].length, url: m[0] };
  }
  return null;
}

// ---------------------------------------------------------------- ana hat

/** Başlıklar: ATX (# …) ve setext; çitli kod ve frontmatter atlanır. line 0 tabanlı. */
export function extractOutline(text) {
  const out = [];
  const lines = String(text).split('\n');
  let i = 0;
  const fm = parseFrontmatter(text);
  if (fm) i = fm.endLine + 1;
  let fence = null;
  for (; i < lines.length; i++) {
    const l = stripCR(lines[i]);
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^\s{0,3}[`~]+\s*$/.test(l)) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const m = /^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(l);
    if (m) {
      out.push({ level: m[1].length, text: cleanHeading(m[2] ?? ''), line: i });
      continue;
    }
    if (i + 1 < lines.length && l.trim() && !/^\s{4}/.test(l) && !LIST_RE.test(l) && !/^\s*>/.test(l)) {
      const n = stripCR(lines[i + 1]);
      if (/^\s{0,3}=+\s*$/.test(n)) {
        out.push({ level: 1, text: cleanHeading(l.trim()), line: i });
        i++;
      } else if (/^\s{0,3}-+\s*$/.test(n) && n.trim().length >= 2) {
        out.push({ level: 2, text: cleanHeading(l.trim()), line: i });
        i++;
      }
    }
  }
  return out;
}

function cleanHeading(s) {
  return s
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|==|~~|`)/g, '')
    .trim();
}

/** Başlık metnine göre o başlığın bölümünü (başlık satırı dahil) döndürür. */
export function sectionByHeading(text, heading) {
  const lines = String(text).split('\n');
  const outline = extractOutline(text);
  const want = normHeading(heading);
  const idx = outline.findIndex((h) => normHeading(h.text) === want);
  if (idx < 0) return null;
  const h = outline[idx];
  let end = lines.length;
  for (let j = idx + 1; j < outline.length; j++) {
    if (outline[j].level <= h.level) {
      end = outline[j].line;
      break;
    }
  }
  return { text: lines.slice(h.line, end).join('\n'), line: h.line };
}

/** ^blok-kimliği ile biten paragrafı döndürür. */
export function blockById(text, id) {
  const lines = String(text).split('\n');
  const re = new RegExp('\\s\\^' + id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$');
  const i = lines.findIndex((l) => re.test(stripCR(l)));
  if (i < 0) return null;
  let s = i;
  while (s > 0 && stripCR(lines[s - 1]).trim() && !/^\s*([-*+]|\d+[.)])\s/.test(lines[s])) s--;
  return { text: lines.slice(s, i + 1).join('\n').replace(re, ''), line: s };
}

export function normHeading(s) {
  return foldTr(String(s ?? '').trim()).replace(/\s+/g, ' ');
}

// ---------------------------------------------------------------- sayım

/** Obsidian'a yakın sözcük sayımı: frontmatter hariç; harf/rakam dizileri; CJK karakterleri tek tek. */
export function countWords(text) {
  let s = String(text ?? '');
  const fm = parseFrontmatter(s);
  if (fm) s = s.slice(fm.bodyStart);
  const m = s.match(/[\p{L}\p{N}\p{M}'’_-]+|[぀-ヿ㐀-鿿가-힯]/gu);
  if (!m) return 0;
  let n = 0;
  for (const w of m) if (/[\p{L}\p{N}]/u.test(w)) n++;
  return n;
}

export function countChars(text) {
  let s = String(text ?? '');
  const fm = parseFrontmatter(s);
  if (fm) s = s.slice(fm.bodyStart);
  return s.replace(/\r?\n/g, '').length;
}

// ---------------------------------------------------------------- bulanık eşleme (Türkçe)

const TR_FOLD = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c', â: 'a', î: 'i', û: 'u' };

/** Türkçe küçük harfe çevirip aksanları katlar: "Şişli İçi" → "sisli ici". */
export function foldTr(s) {
  return String(s ?? '')
    .toLocaleLowerCase('tr')
    .replace(/[ıİşŞğĞüÜöÖçÇâîû]/g, (c) => TR_FOLD[c])
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/**
 * Alt dizi eşlemesi puanı; eşleşmezse -1. Büyük daha iyi.
 * Ardışıklık, sözcük başı ve önek ödüllendirilir; uzun aday hafif cezalandırılır.
 */
export function fuzzyScore(query, candidate) {
  const q = foldTr(query).replace(/\s+/g, '');
  const c = foldTr(candidate);
  if (!q) return 0;
  let score = 0;
  let ci = 0;
  let prev = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    let found = -1;
    // açgözlü: ilk görülen eşleşme
    for (let k = ci; k < c.length; k++) {
      if (c[k] === ch) {
        found = k;
        break;
      }
    }
    if (found < 0) return -1;
    const atWord = found === 0 || /[\s/_\-.()[\]]/.test(c[found - 1]);
    score += 1;
    if (found === prev + 1) score += 4;
    if (atWord) score += 3;
    if (found === 0) score += 5;
    prev = found;
    ci = found + 1;
  }
  if (c.startsWith(q)) score += 10;
  if (c.includes(q)) score += 6;
  score -= c.length * 0.02;
  return score;
}

/** items: dizeler ya da nesneler; key(item) → aranan metin(ler). Puana göre sıralı döndürür. */
export function fuzzyFilter(query, items, key = (x) => x, limit = 50) {
  const res = [];
  for (const it of items) {
    const keys = [].concat(key(it)).filter(Boolean);
    let best = -1;
    for (const k of keys) best = Math.max(best, fuzzyScore(query, k));
    if (best >= 0) res.push({ item: it, score: best });
  }
  res.sort((a, b) => b.score - a.score);
  return res.slice(0, limit);
}

// ---------------------------------------------------------------- dipnot ön işlemesi

/**
 * `[^id]: metin` tanımlarını kaynaktan çıkarır (satır sayısı korunur, satırlar boşaltılır).
 * Girintili devam satırları tanıma eklenir. Çitli kod içi atlanır.
 */
export function extractFootnotes(text) {
  const lines = String(text).split('\n');
  const defs = new Map();
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const f = /^\s{0,3}(`{3,}|~{3,})/.exec(l);
    if (fence) {
      if (f && f[1][0] === fence[0]) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      continue;
    }
    const m = /^\[\^([^\]\s]+)\]:\s?(.*)$/.exec(l);
    if (!m) continue;
    const body = [m[2]];
    lines[i] = '';
    while (i + 1 < lines.length && /^(?: {2,}|\t)\S/.test(lines[i + 1])) {
      body.push(lines[i + 1].trim());
      lines[++i] = '';
    }
    if (!defs.has(m[1])) defs.set(m[1], { text: body.join('\n'), line: i });
  }
  return { text: lines.join('\n'), defs };
}

// ---------------------------------------------------------------- girinti algılama

/** Belgede baskın liste girintisi: "\t" ya da n boşluk. */
export function detectIndentUnit(text) {
  const lines = String(text).split('\n', 4000);
  let tabs = 0;
  const spaces = new Map();
  for (const l of lines) {
    const m = /^([ \t]+)(?:[-*+]|\d+[.)])\s/.exec(l);
    if (!m) continue;
    if (m[1].includes('\t')) tabs++;
    else spaces.set(m[1].length, (spaces.get(m[1].length) ?? 0) + 1);
  }
  if (!spaces.size || tabs >= [...spaces.values()].reduce((a, b) => a + b, 0)) return '\t';
  const min = Math.min(...spaces.keys());
  return ' '.repeat(min >= 2 && min <= 4 ? min : 4);
}

// ---------------------------------------------------------------- en küçük fark

/** a → b için tek değişiklik aralığı (ortak önek/sonek dışı). Değişiklik yoksa null. */
export function diffRange(a, b) {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let s = 0;
  while (s < max && a.charCodeAt(s) === b.charCodeAt(s)) s++;
  let ea = a.length;
  let eb = b.length;
  while (ea > s && eb > s && a.charCodeAt(ea - 1) === b.charCodeAt(eb - 1)) {
    ea--;
    eb--;
  }
  return { from: s, to: ea, insert: b.slice(s, eb) };
}
