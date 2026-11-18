// CodeMirror 6 yapılandırması: markdown sözdizimi uzantıları (frontmatter, wikilink, ==vurgu==,
// #etiket), renklendirme, satır süslemeleri, tamamlama kaynakları ve düzenleme komutları.

import {
  state as S, view as V, commands as C, language as L, search as SR, autocomplete as AC, markdown as MD, highlight as H,
} from '../../../vendor/cm.js';
import { cycleTaskLine, extractOutline, fuzzyFilter, fuzzyScore, decodeContent } from './text.js';

export { S, V, C, L, SR, AC, MD, H };

const t = H.tags;
export const T = {
  wiki: H.Tag.define(),
  wikiMark: H.Tag.define(),
  mark: H.Tag.define(),
  tag: H.Tag.define(),
  listMark: H.Tag.define(),
  quoteMark: H.Tag.define(),
  frontmatter: H.Tag.define(),
};

// ---------------------------------------------------------------- lezer markdown uzantıları

const FM_LINE = /^(?:---|\.\.\.)[ \t]*$/;

const frontmatterExt = {
  defineNodes: [{ name: 'Frontmatter', block: true }],
  parseBlock: [
    {
      name: 'Frontmatter',
      before: 'HorizontalRule',
      parse(cx, line) {
        if (cx.lineStart !== 0 || !/^---[ \t]*$/.test(line.text)) return false;
        // kapanış yoksa frontmatter değildir (Obsidian kuralı); girdinin başını tara
        const input = cx.input;
        if (input && typeof input.read === 'function') {
          const head = input.read(0, Math.min(input.length, 256 * 1024));
          if (!/\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.test(head)) return false;
        }
        const from = cx.lineStart;
        let to = from + line.text.length;
        while (cx.nextLine()) {
          to = cx.lineStart + line.text.length;
          if (FM_LINE.test(line.text)) {
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt('Frontmatter', from, to));
        return true;
      },
    },
  ],
  props: [
    H.styleTags({ Frontmatter: T.frontmatter }),
    L.foldNodeProp.add({
      Frontmatter: (node, state) => {
        const first = state.doc.lineAt(node.from);
        const last = state.doc.lineAt(node.to);
        if (last.number - first.number < 2) return null;
        return { from: first.to, to: state.doc.line(last.number - 1).to };
      },
    }),
  ],
};

const wikiExt = {
  defineNodes: [
    { name: 'WikiLink', style: T.wiki },
    { name: 'WikiLinkMark', style: T.wikiMark },
  ],
  parseInline: [
    {
      name: 'WikiLink',
      before: 'Link',
      parse(cx, next, pos) {
        const start = pos;
        if (next === 33) {
          if (cx.char(pos + 1) !== 91 || cx.char(pos + 2) !== 91) return -1;
          pos++;
        } else if (next !== 91 || cx.char(pos + 1) !== 91) return -1;
        const text = cx.slice(pos + 2, Math.min(cx.end, pos + 2 + 600));
        const close = text.indexOf(']]');
        if (close <= 0) return -1;
        if (/[\[\]\n]/.test(text.slice(0, close))) return -1;
        const end = pos + 2 + close + 2;
        return cx.addElement(
          cx.elt('WikiLink', start, end, [cx.elt('WikiLinkMark', start, pos + 2), cx.elt('WikiLinkMark', end - 2, end)]),
        );
      },
    },
  ],
};

const markExt = {
  defineNodes: [
    { name: 'Highlight', style: T.mark },
    { name: 'HighlightMark', style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: 'Highlight',
      before: 'Emphasis',
      parse(cx, next, pos) {
        if (next !== 61 || cx.char(pos + 1) !== 61) return -1;
        const c = cx.char(pos + 2);
        if (c === 32 || c === 61 || c < 0) return -1;
        const rest = cx.slice(pos + 2, Math.min(cx.end, pos + 2 + 2000));
        const close = rest.indexOf('==');
        if (close <= 0 || rest.charCodeAt(close - 1) === 32) return -1;
        const end = pos + 2 + close + 2;
        return cx.addElement(
          cx.elt('Highlight', pos, end, [cx.elt('HighlightMark', pos, pos + 2), cx.elt('HighlightMark', end - 2, end)]),
        );
      },
    },
  ],
};

const TAG_INLINE = /^#[\p{L}\p{N}_\/-]+/u;
const tagExt = {
  defineNodes: [{ name: 'HashTag', style: T.tag }],
  parseInline: [
    {
      name: 'HashTag',
      parse(cx, next, pos) {
        if (next !== 35) return -1;
        if (pos > cx.offset) {
          const prev = cx.char(pos - 1);
          if (!(prev === 32 || prev === 9 || prev === 40 || prev === 91 || prev === 44)) return -1;
        }
        const m = TAG_INLINE.exec(cx.slice(pos, Math.min(cx.end, pos + 120)));
        if (!m || /^#[\d/_-]+$/.test(m[0])) return -1;
        return cx.addElement(cx.elt('HashTag', pos, pos + m[0].length));
      },
    },
  ],
};

const markTags = {
  props: [H.styleTags({ ListMark: T.listMark, QuoteMark: T.quoteMark, 'TaskMarker': T.listMark })],
};

export function markdownLanguage() {
  return MD.markdown({
    base: MD.markdownLanguage,
    codeLanguages: [],
    extensions: [frontmatterExt, wikiExt, markExt, tagExt, markTags],
    addKeymap: true,
  });
}

// ---------------------------------------------------------------- renklendirme

export const highlightStyle = L.HighlightStyle.define([
  { tag: t.heading1, class: 'cm-md-h cm-md-h1' },
  { tag: t.heading2, class: 'cm-md-h cm-md-h2' },
  { tag: t.heading3, class: 'cm-md-h cm-md-h3' },
  { tag: t.heading4, class: 'cm-md-h cm-md-h4' },
  { tag: t.heading5, class: 'cm-md-h cm-md-h5' },
  { tag: t.heading6, class: 'cm-md-h cm-md-h6' },
  { tag: t.strong, class: 'cm-md-strong' },
  { tag: t.emphasis, class: 'cm-md-em' },
  { tag: t.strikethrough, class: 'cm-md-strike' },
  { tag: t.link, class: 'cm-md-link' },
  { tag: t.url, class: 'cm-md-url' },
  { tag: t.labelName, class: 'cm-md-label' },
  { tag: t.monospace, class: 'cm-md-code' },
  { tag: t.quote, class: 'cm-md-quote' },
  { tag: t.processingInstruction, class: 'cm-md-punct' },
  { tag: t.contentSeparator, class: 'cm-md-hr' },
  { tag: t.escape, class: 'cm-md-punct' },
  { tag: [t.meta, t.comment, t.angleBracket, t.tagName, t.attributeName, t.attributeValue], class: 'cm-md-html' },
  { tag: T.wiki, class: 'cm-md-wikilink' },
  { tag: T.wikiMark, class: 'cm-md-punct' },
  { tag: T.mark, class: 'cm-md-highlight' },
  { tag: T.tag, class: 'cm-md-tag' },
  { tag: T.listMark, class: 'cm-md-listmark' },
  { tag: T.quoteMark, class: 'cm-md-quotemark' },
  { tag: T.frontmatter, class: 'cm-md-frontmatter' },
]);

// Görünür aralıkta satır süslemeleri: kod bloğu, frontmatter, alıntı satırları.
const lineDeco = {
  code: V.Decoration.line({ class: 'cm-md-codeline' }),
  codeFirst: V.Decoration.line({ class: 'cm-md-codeline cm-md-codeline-first' }),
  codeLast: V.Decoration.line({ class: 'cm-md-codeline cm-md-codeline-last' }),
  fm: V.Decoration.line({ class: 'cm-md-fmline' }),
  quote: V.Decoration.line({ class: 'cm-md-quoteline' }),
};

function buildLineDecos(view) {
  const b = new S.RangeSetBuilder();
  const doc = view.state.doc;
  const tree = L.syntaxTree(view.state);
  const seen = new Set();
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        const n = node.name;
        if (n !== 'FencedCode' && n !== 'CodeBlock' && n !== 'Frontmatter' && n !== 'Blockquote') return;
        const a = doc.lineAt(Math.max(node.from, from)).number;
        const z = doc.lineAt(Math.min(node.to, to)).number;
        const first = doc.lineAt(node.from).number;
        const last = doc.lineAt(node.to).number;
        for (let i = a; i <= z; i++) {
          if (seen.has(i)) continue;
          seen.add(i);
          const deco =
            n === 'Frontmatter' ? lineDeco.fm
            : n === 'Blockquote' ? lineDeco.quote
            : i === first && n === 'FencedCode' ? lineDeco.codeFirst
            : i === last && n === 'FencedCode' ? lineDeco.codeLast
            : lineDeco.code;
          b.add(doc.line(i).from, doc.line(i).from, deco);
        }
        return n === 'Blockquote' ? undefined : false;
      },
    });
  }
  return b.finish();
}

export const lineDecorations = V.ViewPlugin.fromClass(
  class {
    constructor(view) {
      this.decorations = buildLineDecos(view);
    }
    update(u) {
      if (u.docChanged || u.viewportChanged || L.syntaxTree(u.startState) !== L.syntaxTree(u.state)) {
        this.decorations = buildLineDecos(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// Girinti katlama: liste öğesi ve altındaki daha girintili satırlar (Obsidian "girinti katlama").
export const indentFold = L.foldService.of((state, lineStart, lineEnd) => {
  const line = state.doc.lineAt(lineStart);
  if (!line.text.trim()) return null;
  if (!/^\s*(?:[-*+]|\d+[.)])\s/.test(line.text)) return null;
  const ind = indentWidth(line.text);
  let last = line.number;
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const l = state.doc.line(n);
    if (!l.text.trim()) continue;
    if (indentWidth(l.text) <= ind) break;
    last = n;
    if (n - line.number > 5000) break;
  }
  if (last === line.number) return null;
  return { from: lineEnd, to: state.doc.line(last).to };
});

function indentWidth(s) {
  let w = 0;
  for (const ch of s) {
    if (ch === ' ') w++;
    else if (ch === '\t') w += 4;
    else break;
  }
  return w;
}

// ---------------------------------------------------------------- tamamlama

function inCode(state, pos) {
  let node = L.syntaxTree(state).resolveInner(pos, -1);
  for (; node; node = node.parent) {
    if (/^(FencedCode|CodeBlock|InlineCode|CodeText|Frontmatter|HTMLBlock|Comment)$/.test(node.name)) return true;
  }
  return false;
}

function folderOf(path) {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

/** getCtx(): güncel ctx; getPath(): açık not yolu. */
export function completionSources(getCtx, getPath) {
  const consumeClose = (state, to) => (state.sliceDoc(to, to + 2) === ']]' ? to + 2 : state.sliceDoc(to, to + 1) === ']' ? to + 1 : to);

  const wiki = (context) => {
    const m = context.matchBefore(/\[\[[^\[\]\n|#]*$/);
    if (!m || inCode(context.state, context.pos)) return null;
    const q = m.text.slice(2);
    const ctx = getCtx();
    let notes = [];
    try {
      notes = ctx.notes?.() ?? [];
    } catch { /* boş */ }
    const from = m.from + 2;
    let ranked;
    if (!q.trim()) {
      ranked = [...notes].sort((a, b) => (b.mtime ?? 0) - (a.mtime ?? 0)).slice(0, 50).map((item) => ({ item, key: item.title, score: 0 }));
    } else {
      ranked = [];
      const scored = fuzzyFilter(q, notes, (n) => [n.title, n.path.replace(/\.md$/i, ''), ...(n.aliases ?? [])], 60);
      for (const { item, score } of scored) {
        // takma adla daha iyi eşleştiyse takma adı göster ve [[not|takma]] ekle
        const own = Math.max(fuzzyScore(q, item.title ?? ''), fuzzyScore(q, item.path.replace(/\.md$/i, '')));
        let alias = null;
        let best = own;
        for (const a of item.aliases ?? []) {
          const sc = fuzzyScore(q, a);
          if (sc > best) {
            best = sc;
            alias = a;
          }
        }
        ranked.push({ item, score, alias });
      }
    }
    const options = ranked.map(({ item, score, alias }, i) => ({
      label: alias || item.title || item.path,
      detail: alias ? `→ ${item.title}` : folderOf(item.path),
      type: 'text',
      boost: -i,
      apply(view, _c, f, to) {
        let link;
        try {
          link = ctx.linkTextFor(item.path, getPath());
        } catch {
          link = item.path.replace(/\.md$/i, '');
        }
        const insert = link + (alias ? '|' + alias : '') + ']]';
        const end = consumeClose(view.state, to);
        view.dispatch({
          changes: { from: f, to: end, insert },
          selection: { anchor: f + insert.length },
          userEvent: 'input.complete',
        });
      },
      _score: score,
    }));
    return { from, options, filter: false };
  };

  const heading = async (context) => {
    const m = context.matchBefore(/\[\[([^\[\]\n|#]*)#([^\[\]\n|]*)$/);
    if (!m || inCode(context.state, context.pos)) return null;
    const mm = /\[\[([^\[\]\n|#]*)#([^\[\]\n|]*)$/.exec(m.text);
    const target = mm[1];
    const q = mm[2];
    const ctx = getCtx();
    const cur = getPath();
    let text = null;
    let path = cur;
    if (target.trim()) {
      try {
        path = ctx.resolveLink(target, cur);
      } catch {
        path = null;
      }
      if (!path) return null;
    }
    if (path === cur) text = context.state.doc.toString();
    else {
      try {
        const r = await ctx.vault.read(path);
        if (!r?.ok) return null;
        text = decodeContent(r.content).text;
      } catch {
        return null;
      }
    }
    if (context.aborted) return null;
    const outline = extractOutline(text);
    const list = q ? fuzzyFilter(q, outline, (h) => h.text, 60).map((x) => x.item) : outline;
    return {
      from: context.pos - q.length,
      filter: false,
      options: list.map((h, i) => ({
        label: h.text,
        detail: 'H' + h.level,
        type: 'text',
        boost: -i,
        apply(view, _c, f, to) {
          const insert = h.text + ']]';
          const end = consumeClose(view.state, to);
          view.dispatch({ changes: { from: f, to: end, insert }, selection: { anchor: f + insert.length }, userEvent: 'input.complete' });
        },
      })),
    };
  };

  const tag = (context) => {
    const m = context.matchBefore(/#[\p{L}\p{N}_\/-]*$/u);
    if (!m) return null;
    const before = m.from > 0 ? context.state.sliceDoc(m.from - 1, m.from) : '';
    const lineStart = context.state.doc.lineAt(m.from).from === m.from;
    if (before && !/[\s(\[,]/.test(before)) return null;
    if (m.text.length < 2 && !context.explicit) return null;
    if (lineStart && m.text.length < 2) return null; // başlık yazılıyor olabilir
    if (inCode(context.state, m.from)) return null;
    const ctx = getCtx();
    let tags = [];
    try {
      tags = ctx.tags?.() ?? [];
    } catch { /* boş */ }
    const q = m.text.slice(1);
    const list = q
      ? fuzzyFilter(q, tags, (x) => x.tag.replace(/^#/, ''), 50).map((x) => x.item)
      : [...tags].sort((a, b) => b.count - a.count).slice(0, 50);
    if (!list.length) return null;
    return {
      from: m.from,
      filter: false,
      options: list.map((x, i) => {
        const name = '#' + x.tag.replace(/^#/, '');
        return { label: name, detail: String(x.count ?? ''), type: 'keyword', boost: -i, apply: name };
      }),
    };
  };

  return [wiki, heading, tag];
}

// ---------------------------------------------------------------- düzenleme komutları

/** **…** / *…* / ==…== sarma; zaten sarılıysa kaldırır. */
export function toggleWrap(marker) {
  return (view) => {
    if (view.state.readOnly) return false;
    const n = marker.length;
    const tr = view.state.changeByRange((range) => {
      const { from, to } = range;
      const doc = view.state.doc;
      const before = doc.sliceString(Math.max(0, from - n), from);
      const after = doc.sliceString(to, to + n);
      const inner = doc.sliceString(from, to);
      if (before === marker && after === marker && !(marker === '*' && doc.sliceString(from - 2, from) === '**' && doc.sliceString(to, to + 2) === '**' && !(doc.sliceString(from - 3, from) === '***'))) {
        return {
          changes: [
            { from: from - n, to: from, insert: '' },
            { from: to, to: to + n, insert: '' },
          ],
          range: S.EditorSelection.range(from - n, to - n),
        };
      }
      if (inner.length >= 2 * n && inner.startsWith(marker) && inner.endsWith(marker)) {
        return {
          changes: { from, to, insert: inner.slice(n, inner.length - n) },
          range: S.EditorSelection.range(from, to - 2 * n),
        };
      }
      return {
        changes: [
          { from, insert: marker },
          { from: to, insert: marker },
        ],
        range: S.EditorSelection.range(from + n, to + n),
      };
    });
    view.dispatch(view.state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }));
    return true;
  };
}

/** Ctrl+K: [seçim](url) — url seçili kalır; seçim bir URL ise [](url). */
export function insertLink(view) {
  if (view.state.readOnly) return false;
  const tr = view.state.changeByRange((range) => {
    const text = view.state.sliceDoc(range.from, range.to);
    if (/^https?:\/\/\S+$/.test(text)) {
      const insert = `[](${text})`;
      return { changes: { from: range.from, to: range.to, insert }, range: S.EditorSelection.cursor(range.from + 1) };
    }
    const insert = `[${text}](url)`;
    const urlFrom = range.from + text.length + 3;
    return {
      changes: { from: range.from, to: range.to, insert },
      range: text ? S.EditorSelection.range(urlFrom, urlFrom + 3) : S.EditorSelection.cursor(range.from + 1),
    };
  });
  view.dispatch(view.state.update(tr, { scrollIntoView: true, userEvent: 'input.format' }));
  return true;
}

/** Ctrl+Enter: seçili satırlarda görev kutusunu döndür. */
export function toggleTask(view) {
  if (view.state.readOnly) return false;
  const changes = [];
  const seen = new Set();
  for (const r of view.state.selection.ranges) {
    const a = view.state.doc.lineAt(r.from).number;
    const b = view.state.doc.lineAt(r.to).number;
    for (let n = a; n <= b; n++) {
      if (seen.has(n)) continue;
      seen.add(n);
      const line = view.state.doc.line(n);
      const next = cycleTaskLine(line.text);
      if (next !== line.text) changes.push({ from: line.from, to: line.to, insert: next });
    }
  }
  if (!changes.length) return false;
  const cs = view.state.changes(changes);
  view.dispatch({ changes: cs, selection: view.state.selection.map(cs, 1), userEvent: 'input.task', scrollIntoView: true });
  return true;
}

export function openReplace(view) {
  SR.openSearchPanel(view);
  queueMicrotask(() => {
    const el = view.dom.querySelector('.cm-search input[name=replace]');
    el?.focus();
    el?.select();
  });
  return true;
}

export const phrasesTr = S.EditorState.phrases.of({
  Find: 'Bul',
  Replace: 'Değiştir',
  next: 'sonraki',
  previous: 'önceki',
  all: 'tümü',
  'match case': 'büyük/küçük harf',
  'by word': 'tam sözcük',
  regexp: 'düzenli ifade',
  replace: 'değiştir',
  'replace all': 'tümünü değiştir',
  close: 'kapat',
  'current match': 'geçerli eşleşme',
  'on line': 'satırda',
  'replaced match on line $': '$. satırdaki eşleşme değiştirildi',
  'replaced $ matches': '$ eşleşme değiştirildi',
  'Go to line': 'Satıra git',
  go: 'git',
  'Folded lines': 'Katlanmış satırlar',
  'Unfolded lines': 'Açılmış satırlar',
  to: '–',
  'folded code': 'katlanmış bölüm',
  unfold: 'aç',
  'Fold line': 'Satırı katla',
  'Unfold line': 'Satırı aç',
  'Control character': 'Denetim karakteri',
});

export function foldGutterExt() {
  return L.foldGutter({
    markerDOM(open) {
      const s = document.createElement('span');
      s.className = 'nv-fold-marker' + (open ? ' is-open' : '');
      s.setAttribute('aria-hidden', 'true');
      return s;
    },
  });
}
