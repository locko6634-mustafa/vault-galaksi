// Okuma görünümü: markdown-it + DOMPurify. Not içeriği güvenilmez veridir; HTML yalnız
// DOMPurify'dan geçerek DOM'a girer, kalan her şey textContent ile yazılır.
//
// export function renderMarkdown(target, source, ctx, opts) → { destroy() }
//   opts: { path, onTaskToggle(line, checked), onNavigate(target, info), onTag(tag), depth }
//   line değerleri kaynağın 0 tabanlı satırıdır (frontmatter dahil).

import { MarkdownIt, DOMPurify } from '../../../vendor/md.js';
import {
  decodeContent, parseFrontmatter, extractFootnotes, parseWikilinkInner, sectionByHeading, blockById, normHeading,
} from '../editor/text.js';

const MAX_DEPTH = 3; // gömme / önizleme iç içe sınırı
const IMG_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i;
const MEDIA_EXT = /\.(mp3|wav|ogg|m4a|flac|webm|mp4|pdf)$/i;
const SAFE_SCHEME = /^(https?:|mailto:)/i;
const BAD_SCHEME = /^\s*(javascript|vbscript|data|file):/i;
const REMOTE = /^\s*(https?:)?\/\//i;

ensureCss();

function ensureCss() {
  if (typeof document === 'undefined' || document.querySelector('link[data-galaksi-css="reading"]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = new URL('../../../css/notes/reading.css', import.meta.url).href;
  l.dataset.galaksiCss = 'reading';
  document.head.appendChild(l);
}

// ---------------------------------------------------------------- markdown-it

let md = null;
function getMd() {
  if (md) return md;
  md = new MarkdownIt({ html: true, linkify: true, breaks: true, typographer: false });
  md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
  md.inline.ruler.before('link', 'wikilink', wikilinkRule);
  md.inline.ruler.before('link', 'footnote_ref', footnoteRefRule);
  md.inline.ruler.before('emphasis', 'mark', markRule);
  md.inline.ruler.push('hashtag', tagRule);
  md.core.ruler.push('galaksi_attrs', attrsRule);

  const r = md.renderer.rules;
  r.wikilink = renderWikilink;
  r.wikiembed = renderEmbed;
  r.footnote_ref = (t, i) => `<sup class="fn-ref"><a href="#" data-fn="${esc(t[i].meta.id)}">${t[i].meta.n}</a></sup>`;
  r.hashtag = (t, i) => `<a href="#" class="tag" data-tag="${esc(t[i].meta.tag)}">#${esc(t[i].meta.tag)}</a>`;
  const imgDefault = r.image;
  r.image = (tokens, idx, options, env, self) => {
    const t = tokens[idx];
    const src = t.attrGet('src') || '';
    if (!REMOTE.test(src) && !/^data:image\//i.test(src)) {
      // kasa içi yol: tarayıcı göreli yolu yüklemesin; sonradan fileUrl ile çözülür
      t.attrs = t.attrs.filter(([k]) => k !== 'src');
      t.attrSet('data-vault-src', src);
    }
    return imgDefault(tokens, idx, options, env, self);
  };
  return md;
}

function wikilinkRule(state, silent) {
  const src = state.src;
  let pos = state.pos;
  let embed = false;
  if (src.charCodeAt(pos) === 0x21) {
    if (src.charCodeAt(pos + 1) !== 0x5b || src.charCodeAt(pos + 2) !== 0x5b) return false;
    embed = true;
    pos++;
  } else if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5b) return false;
  const end = src.indexOf(']]', pos + 2);
  if (end < 0 || end + 2 > state.posMax) return false;
  const inner = src.slice(pos + 2, end).replace(/\\\|/g, '|');
  if (!inner.trim() || /[\[\]\n]/.test(inner)) return false;
  if (!silent) {
    const t = state.push(embed ? 'wikiembed' : 'wikilink', '', 0);
    t.meta = { ...parseWikilinkInner(inner), raw: inner };
  }
  state.pos = end + 2;
  return true;
}

function footnoteRefRule(state, silent) {
  const src = state.src;
  const pos = state.pos;
  if (src.charCodeAt(pos) !== 0x5b || src.charCodeAt(pos + 1) !== 0x5e) return false;
  const end = src.indexOf(']', pos + 2);
  if (end < 0 || end >= state.posMax) return false;
  const id = src.slice(pos + 2, end);
  const fn = state.env?.footnotes;
  if (!id || /\s/.test(id) || !fn?.defs.has(id)) return false;
  if (!silent) {
    let n = fn.order.indexOf(id);
    if (n < 0) n = fn.order.push(id) - 1;
    const t = state.push('footnote_ref', '', 0);
    t.meta = { id, n: n + 1 };
  }
  state.pos = end + 1;
  return true;
}

function markRule(state, silent) {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x3d || src.charCodeAt(start + 1) !== 0x3d) return false;
  const c = src.charCodeAt(start + 2);
  if (c === 0x20 || c === 0x3d || Number.isNaN(c)) return false;
  const end = src.indexOf('==', start + 2);
  if (end < 0 || end + 2 > state.posMax || src.charCodeAt(end - 1) === 0x20) return false;
  if (!silent) {
    const oldMax = state.posMax;
    state.push('mark_open', 'mark', 1);
    state.pos = start + 2;
    state.posMax = end;
    state.md.inline.tokenize(state);
    state.push('mark_close', 'mark', -1);
    state.posMax = oldMax;
  }
  state.pos = end + 2;
  return true;
}

const TAG_RE = /^#([\p{L}\p{N}_\/-]+)/u;
function tagRule(state, silent) {
  const src = state.src;
  const pos = state.pos;
  if (src.charCodeAt(pos) !== 0x23) return false;
  if (pos > 0 && !/[\s(\[,;]/.test(src[pos - 1])) return false;
  const m = TAG_RE.exec(src.slice(pos, Math.min(state.posMax, pos + 200)));
  if (!m || /^[\d/_-]+$/.test(m[1])) return false;
  if (!silent) state.push('hashtag', '', 0).meta = { tag: m[1] };
  state.pos += m[0].length;
  return true;
}

/** data-line (kaynak satırı), görev kutuları ve başlık kimlikleri. */
function attrsRule(state) {
  const off = state.env?.lineOffset ?? 0;
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.map && t.nesting >= 0 && t.type !== 'inline') t.attrSet('data-line', String(t.map[0] + off));
    if (t.type === 'heading_open' && tokens[i + 1]?.type === 'inline') {
      t.attrSet('data-heading', normHeading(tokens[i + 1].content));
    }
    if (t.type === 'inline' && tokens[i - 1]?.type === 'paragraph_open' && tokens[i - 2]?.type === 'list_item_open') {
      const first = t.children?.[0];
      const m = first?.type === 'text' ? /^\[([ xX\-/])\](?=\s|$)\s?/.exec(first.content) : null;
      if (!m) continue;
      first.content = first.content.slice(m[0].length);
      const li = tokens[i - 2];
      const line = (li.map?.[0] ?? 0) + off;
      const checked = m[1] !== ' ';
      li.attrJoin('class', 'task-item' + (checked ? ' is-done' : ''));
      li.attrSet('data-task', m[1]);
      const cb = new state.Token('html_inline', '', 0);
      cb.content = `<input type="checkbox" class="task-cb" data-task-line="${line}"${checked ? ' checked' : ''}>`;
      t.children.unshift(cb);
    }
  }
}

function renderWikilink(tokens, idx, _o, env) {
  const m = tokens[idx].meta;
  const path = m.target ? safeResolve(env.ctx, m.target, env.path) : env.path;
  let label = m.alias;
  if (!label) {
    const base = m.target ? m.target.split('/').pop() : '';
    const sub = m.heading || (m.blockId ? '^' + m.blockId : '');
    label = base && sub ? `${base} > ${sub}` : base || sub;
  }
  const cls = 'wl' + (path ? '' : ' is-unresolved');
  return `<a href="#" class="${cls}"${wlAttrs(m, path)}>${esc(label)}</a>`;
}

function renderEmbed(tokens, idx, _o, env) {
  const m = tokens[idx].meta;
  if (IMG_EXT.test(m.target)) {
    const size = /^(\d+)(?:x(\d+))?$/.exec(m.alias || '');
    return `<span class="embed-img" data-vault-src="${esc(m.target)}"${size ? ` data-w="${size[1]}"` : ''}${
      size?.[2] ? ` data-h="${size[2]}"` : ''
    } data-alt="${esc(size ? m.target : m.alias || m.target)}"></span>`;
  }
  if (MEDIA_EXT.test(m.target)) {
    return `<a href="#" class="wl embed-file"${wlAttrs(m, safeResolve(env.ctx, m.target, env.path))}>${esc(m.target.split('/').pop())}</a>`;
  }
  const path = m.target ? safeResolve(env.ctx, m.target, env.path) : env.path;
  return `<span class="embed-note${path ? '' : ' is-unresolved'}"${wlAttrs(m, path)}></span>`;
}

function wlAttrs(m, path) {
  return (
    ` data-wl-target="${esc(m.target)}"` +
    (m.heading ? ` data-wl-heading="${esc(m.heading)}"` : '') +
    (m.blockId ? ` data-wl-block="${esc(m.blockId)}"` : '') +
    (path ? ` data-wl-path="${esc(path)}"` : '')
  );
}

function safeResolve(ctx, target, from) {
  try {
    return ctx?.resolveLink?.(target, from) || null;
  } catch {
    return null;
  }
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// ---------------------------------------------------------------- arındırma

let purifyActive = false;
let hookInstalled = false;
function sanitize(html) {
  if (!hookInstalled) {
    hookInstalled = true;
    // Yalnız bu modülün çağrılarında: göreli <img src> yüklenmesin, kasa yolu olarak çözülsün.
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (!purifyActive) return;
      // Uzak kaynaklar (http/https ve şemasız //) hiçbir öğede yüklenmez: gizlilik ve hafiflik.
      for (const attr of ['src', 'poster', 'data', 'background', 'xlink:href', ...(node.tagName === 'A' ? [] : ['href'])]) {
        const v = node.getAttribute(attr);
        if (v != null && REMOTE.test(v)) {
          node.removeAttribute(attr);
          if (attr === 'src' || attr === 'poster') node.setAttribute('data-remote-src', v.trim());
        }
      }
      if (node.tagName === 'IMG') {
        const src = node.getAttribute('src');
        if (src != null && !/^data:image\//i.test(src)) {
          node.removeAttribute('src');
          if (!BAD_SCHEME.test(src)) node.setAttribute('data-vault-src', src);
        }
        node.setAttribute('loading', 'lazy');
      }
      if (node.tagName === 'A') {
        node.removeAttribute('target');
        const href = node.getAttribute('href');
        if (href && BAD_SCHEME.test(href)) node.removeAttribute('href');
      }
    });
  }
  purifyActive = true;
  try {
    return DOMPurify.sanitize(html, {
      RETURN_DOM_FRAGMENT: true,
      FORBID_TAGS: ['style', 'form', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'frame', 'frameset', 'textarea', 'select', 'button'],
      FORBID_ATTR: ['style', 'srcset', 'formaction', 'action', 'ping'],
      ALLOW_DATA_ATTR: true,
    });
  } finally {
    purifyActive = false;
  }
}

// ---------------------------------------------------------------- render

const states = new WeakMap(); // target → durum (olay dinleyicileri tek kez bağlanır)

/**
 * source'u target içine çizer. Aynı target için tekrar çağrılabilir (önceki içerik ve alt
 * gömmeler temizlenir). Dönüş: { destroy() } — dinleyicileri ve alt gömmeleri kaldırır.
 */
export function renderMarkdown(target, source, ctx, opts = {}) {
  let st = states.get(target);
  if (!st) {
    st = createState(target);
    states.set(target, st);
  }
  st.ctx = ctx;
  st.opts = opts;
  st.cleanupChildren();

  const depth = opts.depth ?? 0;
  const { text } = decodeContent(source);
  const fm = parseFrontmatter(text);
  const lines = text.split('\n');
  const lineOffset = fm ? fm.endLine + 1 : 0;
  const body = fm ? lines.slice(lineOffset).join('\n') : text;
  const { text: mdText, defs } = extractFootnotes(body);
  const env = { ctx, path: opts.path ?? null, lineOffset, footnotes: { defs, order: [] } };

  const m = getMd();
  let html = m.render(mdText, env);
  if (env.footnotes.order.length) {
    let list = '';
    for (let i = 0; i < env.footnotes.order.length; i++) {
      const id = env.footnotes.order[i];
      list += `<li data-fn-def="${esc(id)}">${m.renderInline(defs.get(id).text, env)} <a href="#" class="fn-back" data-fn-ref="${esc(id)}" aria-label="Metne dön">↩</a></li>`;
    }
    html += `<section class="footnotes"><hr><ol>${list}</ol></section>`;
  }

  const frag = sanitize(html);
  const nodes = [];
  if (fm && !opts.hideProperties) nodes.push(buildProperties(fm, ctx, opts.path));
  target.classList.add('md-reading');
  target.replaceChildren(...nodes, frag);

  enhanceCallouts(target);
  blockRemote(target);
  resolveImages(target, ctx, opts.path, st);
  setupEmbeds(target, st, depth);
  // görev kutuları: işleyici yoksa ya da gömme/önizlemedeysek devre dışı
  for (const cb of target.querySelectorAll('input.task-cb')) {
    if (!opts.onTaskToggle) cb.disabled = true;
  }
  for (const a of target.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (/^(https?:)?\/\//i.test(href)) a.classList.add('ext');
  }
  st.alive = true;
  return st.handle;
}

function createState(target) {
  const st = {
    target,
    ctx: null,
    opts: {},
    children: [],
    observer: null,
    alive: true,
    hoverTimer: 0,
    cleanupChildren() {
      for (const h of st.children.splice(0)) h.destroy();
      st.observer?.disconnect();
      st.observer = null;
      st.gen = (st.gen ?? 0) + 1; // bekleyen eşzamansız işler eski çizime yazmasın
    },
    handle: null,
  };
  const onClick = (e) => handleClick(e, st);
  const onChange = (e) => {
    const cb = e.target.closest?.('input.task-cb');
    // gömülü içerikteki kutular bu belgenin satırı değildir
    if (!cb || cb.closest('.md-reading') !== target) return;
    const line = Number(cb.dataset.taskLine);
    cb.closest('li')?.classList.toggle('is-done', cb.checked);
    st.opts.onTaskToggle?.(line, cb.checked);
  };
  const onOver = (e) => handleHover(e, st);
  const onOut = (e) => {
    const a = e.target.closest?.('a.wl');
    if (a && !a.contains(e.relatedTarget)) {
      clearTimeout(st.hoverTimer);
      popover.scheduleHide();
    }
  };
  target.addEventListener('click', onClick);
  target.addEventListener('change', onChange);
  target.addEventListener('mouseover', onOver);
  target.addEventListener('mouseout', onOut);
  st.handle = {
    root: target,
    destroy() {
      if (!st.alive && !states.has(target)) return;
      st.alive = false;
      clearTimeout(st.hoverTimer);
      st.cleanupChildren();
      target.removeEventListener('click', onClick);
      target.removeEventListener('change', onChange);
      target.removeEventListener('mouseover', onOver);
      target.removeEventListener('mouseout', onOut);
      if (popover.owner === st) popover.hide(true);
      states.delete(target);
    },
  };
  return st;
}

// ---------------------------------------------------------------- tıklama

function handleClick(e, st) {
  const el = e.target;
  if (!(el instanceof Element)) return;
  // en yakın render kökü bu değilse (iç içe gömme) olayı o işlesin
  const ownerRoot = el.closest('.md-reading');
  if (ownerRoot !== st.target) return;

  const fnRef = el.closest('a[data-fn]');
  if (fnRef) {
    e.preventDefault();
    st.target.querySelector(`li[data-fn-def="${cssEsc(fnRef.dataset.fn)}"]`)?.scrollIntoView({ block: 'nearest' });
    return;
  }
  const fnBack = el.closest('a[data-fn-ref]');
  if (fnBack) {
    e.preventDefault();
    st.target.querySelector(`a[data-fn="${cssEsc(fnBack.dataset.fnRef)}"]`)?.scrollIntoView({ block: 'center' });
    return;
  }
  const tag = el.closest('a.tag');
  if (tag) {
    e.preventDefault();
    const t = tag.dataset.tag;
    if (st.opts.onTag) st.opts.onTag(t);
    else st.ctx?.searchTag?.(t);
    return;
  }
  const wl = el.closest('a.wl, .embed-title');
  if (wl) {
    e.preventDefault();
    navigate(st, {
      target: wl.dataset.wlTarget ?? '',
      heading: wl.dataset.wlHeading || null,
      blockId: wl.dataset.wlBlock || null,
      path: wl.dataset.wlPath || null,
      newTab: e.ctrlKey || e.metaKey || e.button === 1,
    });
    return;
  }
  const a = el.closest('a');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href');
  if (!href || href === '#' || BAD_SCHEME.test(href)) return;
  if (href.startsWith('#')) {
    const h = normHeading(decodeURIComponent(href.slice(1)).replace(/-/g, ' '));
    navigate(st, { target: '', heading: h, path: st.opts.path, newTab: false });
    return;
  }
  if (SAFE_SCHEME.test(href)) {
    window.galaksi?.openExternal?.(href);
    return;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return; // bilinmeyen şema: hiçbir şey yapma
  // kasa içi göreli markdown bağlantısı
  let target;
  try {
    target = decodeURIComponent(href);
  } catch {
    target = href;
  }
  const [file, heading] = target.split('#');
  const resolved = safeResolve(st.ctx, file.replace(/\.md$/i, ''), st.opts.path) || safeResolve(st.ctx, file, st.opts.path);
  navigate(st, { target: file, heading: heading || null, path: resolved, newTab: e.ctrlKey || e.metaKey });
}

function navigate(st, info) {
  popover.hide(true);
  if (st.opts.onNavigate) {
    st.opts.onNavigate(info.target, info);
    return;
  }
  const ctx = st.ctx;
  if (!info.target && info.heading) {
    const h = st.target.querySelector(`[data-heading="${cssEsc(normHeading(info.heading))}"]`);
    h?.scrollIntoView({ block: 'start' });
    return;
  }
  ctx?.openNote?.(info.path || info.target, {
    newTab: info.newTab,
    heading: info.heading || undefined,
    createIfMissing: !info.path,
  });
}

function cssEsc(s) {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, '\\$&');
}

// ---------------------------------------------------------------- özellikler kutusu

function buildProperties(fm, ctx, fromPath) {
  const box = document.createElement('details');
  box.className = 'md-props';
  box.open = true;
  const sum = document.createElement('summary');
  sum.textContent = 'Özellikler';
  box.appendChild(sum);
  if (!fm.data || typeof fm.data !== 'object') {
    const pre = document.createElement('pre');
    pre.className = 'md-props-raw';
    pre.textContent = fm.raw;
    box.appendChild(pre);
    return box;
  }
  const keys = Object.keys(fm.data);
  if (!keys.length) {
    const p = document.createElement('div');
    p.className = 'md-props-empty';
    p.textContent = 'Özellik yok';
    box.appendChild(p);
    return box;
  }
  const dl = document.createElement('dl');
  for (const k of keys) {
    const dt = document.createElement('dt');
    dt.textContent = k;
    const dd = document.createElement('dd');
    appendValue(dd, fm.data[k], k, ctx, fromPath);
    dl.append(dt, dd);
  }
  box.appendChild(dl);
  return box;
}

function appendValue(dd, v, key, ctx, fromPath) {
  if (Array.isArray(v)) {
    if (!v.length) dd.classList.add('is-empty');
    for (const x of v) {
      const chip = document.createElement('span');
      chip.className = 'md-chip';
      appendValue(chip, x, key, ctx, fromPath);
      dd.appendChild(chip);
    }
    return;
  }
  if (v === null || v === undefined || v === '') {
    dd.classList.add('is-empty');
    dd.textContent = '—';
    return;
  }
  if (typeof v === 'object') {
    const code = document.createElement('code');
    code.textContent = JSON.stringify(v);
    dd.appendChild(code);
    return;
  }
  if (typeof v === 'boolean') {
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = v;
    cb.disabled = true;
    dd.appendChild(cb);
    return;
  }
  const s = String(v);
  const wl = /^\[\[([^\]]+)\]\]$/.exec(s.trim());
  if (wl) {
    const m = parseWikilinkInner(wl[1]);
    const path = safeResolve(ctx, m.target, fromPath);
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'wl' + (path ? '' : ' is-unresolved');
    a.dataset.wlTarget = m.target;
    if (m.heading) a.dataset.wlHeading = m.heading;
    if (path) a.dataset.wlPath = path;
    a.textContent = m.alias || m.target;
    dd.appendChild(a);
    return;
  }
  if (/^(tags?|etiketler?)$/i.test(key)) {
    const a = document.createElement('a');
    a.href = '#';
    a.className = 'tag';
    a.dataset.tag = s.replace(/^#/, '');
    a.textContent = '#' + a.dataset.tag;
    dd.appendChild(a);
    return;
  }
  if (/^https?:\/\/\S+$/.test(s)) {
    const a = document.createElement('a');
    a.href = s;
    a.className = 'ext';
    a.textContent = s;
    dd.appendChild(a);
    return;
  }
  dd.appendChild(document.createTextNode(s));
}

// ---------------------------------------------------------------- callout

const CALLOUT_RE = /^\s*\[!([\w-]+)\]([+-]?)[ \t]*/;
const CALLOUT_ALIAS = {
  summary: 'abstract', tldr: 'abstract', hint: 'tip', important: 'tip', check: 'success', done: 'success',
  help: 'question', faq: 'question', caution: 'warning', attention: 'warning', fail: 'failure', missing: 'failure',
  error: 'danger', cite: 'quote',
};

function enhanceCallouts(root) {
  for (const bq of root.querySelectorAll('blockquote')) {
    if (bq.closest('.callout') === bq) continue;
    const p = bq.firstElementChild;
    if (!p || p.tagName !== 'P') continue;
    const first = p.firstChild;
    if (!first || first.nodeType !== 3) continue;
    const m = CALLOUT_RE.exec(first.nodeValue);
    if (!m) continue;
    const rawType = m[1].toLowerCase();
    const type = CALLOUT_ALIAS[rawType] || rawType;
    first.nodeValue = first.nodeValue.slice(m[0].length);
    // başlık: ilk <br>'e (ya da satır sonuna) kadar
    const title = document.createElement('span');
    title.className = 'callout-title-text';
    while (p.firstChild) {
      const n = p.firstChild;
      if (n.nodeName === 'BR') {
        n.remove();
        break;
      }
      if (n.nodeType === 3 && n.nodeValue.includes('\n')) {
        const i = n.nodeValue.indexOf('\n');
        title.appendChild(document.createTextNode(n.nodeValue.slice(0, i)));
        n.nodeValue = n.nodeValue.slice(i + 1);
        break;
      }
      title.appendChild(n);
    }
    if (!title.textContent.trim()) title.textContent = rawType.charAt(0).toLocaleUpperCase('tr') + rawType.slice(1);
    if (!p.textContent.trim() && !p.querySelector('img, input, .embed-img, .embed-note')) p.remove();

    const foldable = m[2] === '+' || m[2] === '-';
    const box = document.createElement(foldable ? 'details' : 'div');
    box.className = 'callout';
    box.dataset.callout = type;
    if (bq.dataset.line) box.dataset.line = bq.dataset.line;
    if (foldable && m[2] === '+') box.open = true;
    const head = document.createElement(foldable ? 'summary' : 'div');
    head.className = 'callout-title';
    const icon = document.createElement('span');
    icon.className = 'callout-icon';
    icon.setAttribute('aria-hidden', 'true');
    head.append(icon, title);
    const content = document.createElement('div');
    content.className = 'callout-content';
    while (bq.firstChild) content.appendChild(bq.firstChild);
    box.append(head);
    if (content.childNodes.length) box.append(content);
    bq.replaceWith(box);
  }
}

// ---------------------------------------------------------------- görseller

/** Uzak görsel/medya yerine "Uzak görsel engellendi (alan adı)" yer tutucusu. */
function blockRemote(root) {
  for (const el of root.querySelectorAll('[data-remote-src]')) {
    let host = '';
    try {
      host = new URL(el.dataset.remoteSrc, 'https://x.invalid').hostname;
    } catch { /* boş */ }
    const span = document.createElement('span');
    span.className = 'remote-blocked';
    span.title = el.dataset.remoteSrc;
    span.textContent = `Uzak görsel engellendi${host ? ` (${host})` : ''}`;
    el.replaceWith(span);
  }
}

function resolveImages(root, ctx, fromPath, st) {
  const gen = st.gen;
  for (const el of root.querySelectorAll('[data-vault-src]')) {
    if (el.closest('.md-reading') !== root) continue;
    const raw = el.dataset.vaultSrc;
    el.removeAttribute('data-vault-src');
    loadImage(el, raw, ctx, fromPath, () => st.gen === gen && st.alive);
  }
}

async function loadImage(el, raw, ctx, fromPath, stillValid) {
  let img = el.tagName === 'IMG' ? el : null;
  if (!img) {
    img = document.createElement('img');
    img.alt = el.dataset.alt || '';
    if (el.dataset.w) img.width = Number(el.dataset.w);
    if (el.dataset.h) img.height = Number(el.dataset.h);
    img.loading = 'lazy';
    el.appendChild(img);
  }
  let target = raw;
  try {
    target = decodeURIComponent(raw);
  } catch { /* olduğu gibi */ }
  const path = resolveFile(ctx, target, fromPath);
  try {
    const url = path ? await ctx?.vault?.fileUrl?.(path) : null;
    if (!stillValid()) return;
    const u = typeof url === 'string' ? url : url?.url;
    if (!u || BAD_SCHEME.test(u) && !/^data:image\//i.test(u)) throw new Error('çözülemedi');
    img.src = u;
  } catch {
    if (!stillValid()) return;
    const span = document.createElement('span');
    span.className = 'embed-missing';
    span.textContent = `Bulunamadı: ${target}`;
    img.replaceWith(span);
  }
}

function resolveFile(ctx, target, fromPath) {
  const t = target.replace(/^\.\//, '');
  const viaCtx = ctx?.resolveFile?.(t, fromPath) ?? safeResolve(ctx, t, fromPath);
  if (viaCtx) return viaCtx;
  if (t.startsWith('/')) return t.slice(1);
  if (fromPath && !t.includes('/')) {
    // önce notun klasörü (Obsidian'ın "geçerli klasör" ek konumu); kasa kökü KABUK'un fileUrl'inde
    const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1) : '';
    return dir + t;
  }
  if (fromPath && (t.startsWith('../') || t.includes('/'))) {
    const parts = (fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '').split('/').filter(Boolean);
    for (const seg of t.split('/')) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    }
    return parts.join('/');
  }
  return t;
}

// ---------------------------------------------------------------- not gömme (tembel)

function setupEmbeds(root, st, depth) {
  const embeds = [...root.querySelectorAll('.embed-note')].filter((e) => e.closest('.md-reading') === root);
  if (!embeds.length) return;
  for (const el of embeds) {
    const title = document.createElement('a');
    title.href = '#';
    title.className = 'embed-title wl' + (el.dataset.wlPath ? '' : ' is-unresolved');
    for (const k of ['wlTarget', 'wlHeading', 'wlBlock', 'wlPath']) if (el.dataset[k]) title.dataset[k] = el.dataset[k];
    title.textContent = (el.dataset.wlTarget || st.opts.path || '').split('/').pop() + (el.dataset.wlHeading ? ' > ' + el.dataset.wlHeading : '');
    const bodyEl = document.createElement('div');
    bodyEl.className = 'embed-body';
    el.append(title, bodyEl);
    if (!el.dataset.wlPath) {
      bodyEl.textContent = 'Not bulunamadı.';
      bodyEl.classList.add('embed-missing');
    } else if (depth + 1 > MAX_DEPTH) {
      bodyEl.textContent = 'Gömme derinlik sınırı.';
      bodyEl.classList.add('embed-missing');
    }
  }
  let pending = embeds.filter((e) => e.dataset.wlPath && depth + 1 <= MAX_DEPTH);
  if (!pending.length) return;
  const load = (el) => loadEmbed(el, st, depth);
  if (typeof IntersectionObserver === 'undefined') {
    pending.forEach(load);
    return;
  }
  // Şu an görünür alanda (±300 px) olanlar hemen yüklenir: IntersectionObserver ilk geri çağrısı
  // bir çizim karesi bekler; pencere çizilmiyorken (gizli/örtülü) görünür gömmeler boş kalmasın.
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  pending = pending.filter((el) => {
    const r = el.getBoundingClientRect();
    const visible = (r.width > 0 || r.height > 0) && r.top < vh + 300 && r.bottom > -300;
    if (visible) load(el);
    return !visible;
  });
  if (!pending.length) return;
  st.observer = new IntersectionObserver(
    (entries) => {
      for (const en of entries) {
        if (!en.isIntersecting) continue;
        st.observer?.unobserve(en.target);
        load(en.target);
      }
    },
    { rootMargin: '300px 0px' },
  );
  pending.forEach((el) => st.observer.observe(el));
}

async function loadEmbed(el, st, depth) {
  if (el.dataset.embedLoaded) return;
  el.dataset.embedLoaded = '1';
  const gen = st.gen;
  const path = el.dataset.wlPath;
  const bodyEl = el.querySelector(':scope > .embed-body');
  const chain = st.opts.chain ?? (st.opts.path ? [st.opts.path] : []);
  if (chain.includes(path) && !el.dataset.wlHeading && !el.dataset.wlBlock) {
    bodyEl.textContent = 'Döngüsel gömme gösterilmiyor.';
    bodyEl.classList.add('embed-missing');
    return;
  }
  bodyEl.textContent = 'Yükleniyor…';
  bodyEl.classList.add('is-loading');
  let res;
  try {
    res = await st.ctx.vault.read(path);
  } catch (err) {
    res = { ok: false, message: String(err) };
  }
  if (st.gen !== gen || !st.alive) return;
  bodyEl.classList.remove('is-loading');
  if (!res?.ok) {
    bodyEl.textContent = 'Okunamadı: ' + (res?.message || path);
    bodyEl.classList.add('embed-missing');
    return;
  }
  let content = decodeContent(res.content).text;
  if (el.dataset.wlHeading) {
    const sec = sectionByHeading(content, el.dataset.wlHeading);
    content = sec ? sec.text : null;
  } else if (el.dataset.wlBlock) {
    const b = blockById(content, el.dataset.wlBlock);
    content = b ? b.text : null;
  }
  if (content == null) {
    bodyEl.textContent = 'Bölüm bulunamadı.';
    bodyEl.classList.add('embed-missing');
    return;
  }
  bodyEl.textContent = '';
  const handle = renderMarkdown(bodyEl, content, st.ctx, {
    path,
    depth: depth + 1,
    chain: [...chain, path],
    onTag: st.opts.onTag,
    hideProperties: true,
  });
  st.children.push(handle);
}

// ---------------------------------------------------------------- önizleme balonu

const popover = {
  el: null,
  owner: null,
  link: null,
  handle: null,
  hideTimer: 0,
  onKey: null,
  async show(st, a) {
    const path = a.dataset.wlPath;
    if (!path) return;
    if (this.link === a && this.el) return;
    this.hide(true);
    const el = document.createElement('div');
    el.className = 'md-popover';
    el.setAttribute('role', 'tooltip');
    const inner = document.createElement('div');
    inner.className = 'md-popover-inner';
    inner.textContent = 'Yükleniyor…';
    el.appendChild(inner);
    el.addEventListener('mouseenter', () => clearTimeout(this.hideTimer));
    el.addEventListener('mouseleave', () => this.scheduleHide());
    document.body.appendChild(el);
    this.el = el;
    this.owner = st;
    this.link = a;
    this.onKey = (e) => e.key === 'Escape' && this.hide(true);
    document.addEventListener('keydown', this.onKey, true);
    this.place(a);
    let res;
    try {
      res = await st.ctx.vault.read(path);
    } catch (err) {
      res = { ok: false, message: String(err) };
    }
    if (this.el !== el) return;
    if (!res?.ok) {
      inner.textContent = 'Okunamadı.';
      return;
    }
    let content = decodeContent(res.content).text;
    const h = a.dataset.wlHeading;
    if (h) content = sectionByHeading(content, h)?.text ?? content;
    inner.textContent = '';
    this.handle = renderMarkdown(inner, content, st.ctx, {
      path,
      depth: (st.opts.depth ?? 0) + 1,
      chain: [...(st.opts.chain ?? []), st.opts.path, path].filter(Boolean),
      onNavigate: (t, info) => navigate(st, info),
      onTag: st.opts.onTag,
      hideProperties: true,
    });
    this.place(a);
  },
  place(a) {
    if (!this.el) return;
    const r = a.getBoundingClientRect();
    const w = Math.min(460, window.innerWidth - 24);
    const left = Math.max(12, Math.min(r.left, window.innerWidth - w - 12));
    const below = window.innerHeight - r.bottom;
    this.el.style.width = w + 'px';
    this.el.style.left = left + 'px';
    if (below > 260 || below > r.top) {
      this.el.style.top = r.bottom + 6 + 'px';
      this.el.style.bottom = '';
      this.el.style.maxHeight = Math.max(160, below - 18) + 'px';
    } else {
      this.el.style.top = '';
      this.el.style.bottom = window.innerHeight - r.top + 6 + 'px';
      this.el.style.maxHeight = Math.max(160, r.top - 18) + 'px';
    }
  },
  scheduleHide() {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.hide(true), 250);
  },
  hide() {
    clearTimeout(this.hideTimer);
    this.handle?.destroy();
    this.handle = null;
    if (this.onKey) document.removeEventListener('keydown', this.onKey, true);
    this.onKey = null;
    this.el?.remove();
    this.el = null;
    this.owner = null;
    this.link = null;
  },
};

function handleHover(e, st) {
  const a = e.target.closest?.('a.wl');
  if (!a || a.closest('.md-reading') !== st.target || !a.dataset.wlPath) return;
  if ((st.opts.depth ?? 0) >= MAX_DEPTH - 1) return;
  if (a.contains(e.relatedTarget)) return;
  clearTimeout(st.hoverTimer);
  clearTimeout(popover.hideTimer);
  st.hoverTimer = setTimeout(() => {
    if (st.alive && a.isConnected) popover.show(st, a);
  }, 450);
}
