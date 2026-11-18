// Not görünümü: CodeMirror 6 kaynak editörü + okuma görünümü (Kaynak / Okuma / Yan yana).
// export function createNoteView(container, ctx) → view   (sözleşme: SOZLESME-NOTLAR.md)
//
// Satır numaraları (open({line}), scrollToHeading(n), outline().line, onTaskToggle) 0 tabanlıdır.

import {
  S, V, C, L, SR, AC,
  markdownLanguage, highlightStyle, lineDecorations, indentFold, completionSources,
  toggleWrap, insertLink, toggleTask, openReplace, phrasesTr, foldGutterExt,
} from './cm-setup.js';
import { createDocSession } from './doc-session.js';
import {
  encodeContent, extractOutline, countWords, countChars, linkAt, setTaskAtLine, normHeading,
  detectIndentUnit, diffRange,
} from './text.js';

const External = S.Annotation.define();

ensureCss();

function ensureCss() {
  if (document.querySelector('link[data-galaksi-css="editor"]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = new URL('../../../css/notes/editor.css', import.meta.url).href;
  l.dataset.galaksiCss = 'editor';
  document.head.appendChild(l);
}

let readingModule = null;
function loadReading() {
  readingModule ??= import('../reading/index.js');
  return readingModule;
}

// ---------------------------------------------------------------- komutlar (ctx başına bir kez)

const views = new Set();
let activeView = null;
const registered = new WeakSet();

function registerCommands(ctx) {
  const reg = ctx.registerCommand;
  if (typeof reg !== 'function' || registered.has(reg)) return;
  registered.add(reg);
  const on = (fn) => () => {
    const v = activeView && views.has(activeView) ? activeView : [...views].pop();
    return v ? fn(v) : false;
  };
  const list = [
    ['editor.bold', 'Kalın', 'Ctrl+B', (v) => v._cmd(toggleWrap('**'))],
    ['editor.italic', 'İtalik', 'Ctrl+I', (v) => v._cmd(toggleWrap('*'))],
    ['editor.highlight', 'Vurgula', '', (v) => v._cmd(toggleWrap('=='))],
    ['editor.strike', 'Üstü çizili', '', (v) => v._cmd(toggleWrap('~~'))],
    ['editor.code', 'Satır içi kod', '', (v) => v._cmd(toggleWrap('`'))],
    ['editor.link', 'Bağlantı ekle', 'Ctrl+K', (v) => v._cmd(insertLink)],
    ['editor.toggle-task', 'Görev kutusunu değiştir', 'Ctrl+Enter', (v) => v._cmd(toggleTask)],
    ['editor.find', 'Dosyada bul', 'Ctrl+F', (v) => v._cmd(SR.openSearchPanel)],
    ['editor.replace', 'Bul ve değiştir', 'Ctrl+H', (v) => v._cmd(openReplace)],
    ['editor.fold-all', 'Tümünü katla', '', (v) => v._cmd(L.foldAll)],
    ['editor.unfold-all', 'Tüm katlamaları aç', '', (v) => v._cmd(L.unfoldAll)],
    ['editor.save', 'Notu şimdi kaydet', 'Ctrl+S', (v) => v.save()],
    ['editor.mode-source', 'Kaynak kipi', '', (v) => v.setMode('source')],
    ['editor.mode-reading', 'Okuma kipi', '', (v) => v.setMode('reading')],
    ['editor.mode-split', 'Yan yana kip', '', (v) => v.setMode('split')],
  ];
  for (const [id, title, hint, fn] of list) {
    // `keys` verilmez: kısayolları editörün kendi keymap'i işler (çift tetiklenmesin); `hint` yalnız gösterim içindir.
    try {
      reg({ id, title, hint, run: on(fn) });
    } catch (err) {
      console.warn('Komut kaydedilemedi:', id, err);
    }
  }
}

// ---------------------------------------------------------------- görünüm

const MODES = ['source', 'reading', 'split'];

function safeStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function createNoteView(container, ctx) {
  // ---- DOM
  const root = document.createElement('div');
  root.className = 'nv';
  const strips = document.createElement('div');
  strips.className = 'nv-strips';
  strips.setAttribute('aria-live', 'polite');
  const body = document.createElement('div');
  body.className = 'nv-body';
  const sourcePane = document.createElement('div');
  sourcePane.className = 'nv-source';
  const readingPane = document.createElement('div');
  readingPane.className = 'nv-reading';
  readingPane.tabIndex = -1;
  const readingInner = document.createElement('div');
  readingInner.className = 'nv-reading-inner';
  readingPane.appendChild(readingInner);
  body.append(sourcePane, readingPane);
  root.append(strips, body);
  container.appendChild(root);

  // ---- durum
  // disk ilişkisi (yol, sha, biçim, çakışma, silinme, salt okunur) DOM'dan bağımsız oturumda
  const ses = createDocSession({ vault: ctx.vault, storage: safeStorage() });
  const st = ses.state;
  let dirty = false;
  let mode = 'source';
  let destroyed = false;
  let isMarkdown = true;
  let openSeq = 0;
  let retryDelay = 0;
  const timers = { save: 0, stats: 0, outline: 0, reading: 0, change: 0, retry: 0 };
  const cbs = { change: new Set(), dirty: new Set(), stats: new Set(), outline: new Set(), close: new Set() };
  let lastOutlineKey = '';
  let countCache = { doc: null, words: 0, chars: 0 };
  let readingHandle = null;
  let readingStale = true;
  let readingRenderSeq = 0;
  // programla verilen kaydırmanın kendi scroll olayını yok saymak için beklenen değerler
  const expectScroll = { source: null, reading: null };
  let syncMap = null;
  let rafScroll = 0;

  const settings = () => ctx.settings ?? {};
  const autosaveMs = () => Math.max(200, Number(settings().autosaveMs) || 1000);

  const comp = {
    lineNumbers: new S.Compartment(),
    fold: new S.Compartment(),
    spell: new S.Compartment(),
    readOnly: new S.Compartment(),
    indent: new S.Compartment(),
    lineSep: new S.Compartment(),
    lang: new S.Compartment(),
  };

  const lineNumberExt = () => (settings().lineNumbers !== false ? [V.lineNumbers(), V.highlightActiveLineGutter()] : []);
  const foldExt = () => (settings().foldGutter !== false ? foldGutterExt() : []);
  const spellExt = () =>
    V.EditorView.contentAttributes.of({
      spellcheck: settings().spellcheck ? 'true' : 'false',
      lang: 'tr',
      autocorrect: 'off',
      autocapitalize: 'off',
    });
  const roExt = (ro) => [S.EditorState.readOnly.of(ro), V.EditorView.editable.of(!ro)];
  const langExt = () => (isMarkdown ? [markdownLanguage(), lineDecorations, indentFold] : []);

  const sources = completionSources(() => ctx, () => st.path);

  const keys = [
    { key: 'Mod-b', run: toggleWrap('**') },
    { key: 'Mod-i', run: toggleWrap('*') },
    { key: 'Mod-k', run: insertLink },
    { key: 'Mod-Enter', run: toggleTask },
    { key: 'Mod-h', run: openReplace },
    { key: 'Mod-s', run: () => (save(), true) },
    { key: 'Tab', run: C.indentMore, shift: C.indentLess },
  ];

  const updateListener = V.EditorView.updateListener.of((u) => {
    if (u.docChanged) {
      const user = u.transactions.some((tr) => tr.annotation(S.Transaction.userEvent) !== undefined && !tr.annotation(External));
      if (user) {
        if (!dirty) setDirty(true);
        scheduleSave();
      }
      syncMap = null;
      schedule('stats', cm.state.doc.length > 200000 ? 1200 : 350, emitStats);
      schedule('outline', outlineDelay(), emitOutline);
      schedule('change', 300, () => cbs.change.forEach((cb) => safe(cb, { path: st.path })));
      if (mode !== 'source') scheduleReading();
      else readingStale = true;
    } else if (u.selectionSet) {
      schedule('stats', 60, emitStats);
    }
    if (u.focusChanged && !u.view.hasFocus && dirty) save();
  });

  const domHandlers = V.EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!(e.ctrlKey || e.metaKey) || e.button !== 0) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos == null) return false;
      const line = view.state.doc.lineAt(pos);
      const l = linkAt(line.text, pos - line.from);
      if (!l) return false;
      e.preventDefault();
      followLink(l, e.shiftKey);
      return true;
    },
    keydown(e) {
      if (e.key === 'Control' || e.key === 'Meta') root.classList.add('nv-ctrl');
      return false;
    },
    keyup(e) {
      if (e.key === 'Control' || e.key === 'Meta') root.classList.remove('nv-ctrl');
      return false;
    },
    blur() {
      root.classList.remove('nv-ctrl');
      return false;
    },
  });

  function makeState(text) {
    return S.EditorState.create({
      doc: text,
      extensions: [
        comp.lineNumbers.of(lineNumberExt()),
        comp.fold.of(foldExt()),
        V.highlightSpecialChars(),
        C.history(),
        V.drawSelection(),
        V.dropCursor(),
        S.EditorState.allowMultipleSelections.of(true),
        S.EditorState.tabSize.of(4),
        comp.indent.of(L.indentUnit.of(detectIndentUnit(text))),
        comp.lineSep.of(st.format.eol === 'mixed' ? S.EditorState.lineSeparator.of('\n') : []),
        L.syntaxHighlighting(highlightStyle),
        AC.closeBrackets(),
        AC.autocompletion({ override: sources, icons: false, activateOnTyping: true, maxRenderedOptions: 60 }),
        V.rectangularSelection(),
        V.crosshairCursor(),
        V.highlightActiveLine(),
        SR.highlightSelectionMatches(),
        SR.search({ top: true }),
        comp.lang.of(langExt()),
        S.Prec.high(V.keymap.of(keys)),
        V.keymap.of([
          ...AC.closeBracketsKeymap,
          ...AC.completionKeymap,
          ...SR.searchKeymap,
          ...L.foldKeymap,
          ...C.defaultKeymap,
          ...C.historyKeymap,
        ]),
        V.EditorView.lineWrapping,
        comp.spell.of(spellExt()),
        comp.readOnly.of(roExt(st.readOnly)),
        phrasesTr,
        updateListener,
        domHandlers,
      ],
    });
  }

  const cm = new V.EditorView({ state: makeState(''), parent: sourcePane });

  // ---- yardımcılar
  function safe(fn, ...args) {
    try {
      return fn(...args);
    } catch (err) {
      console.error(err);
    }
  }
  function schedule(name, ms, fn) {
    clearTimeout(timers[name]);
    timers[name] = setTimeout(() => {
      timers[name] = 0;
      if (!destroyed) fn();
    }, ms);
  }
  function outlineDelay() {
    return cm.state.doc.length > 200000 ? 1200 : 450;
  }
  function setDirty(v) {
    if (dirty === v) return;
    dirty = v;
    root.classList.toggle('is-dirty', v);
    cbs.dirty.forEach((cb) => safe(cb, v));
  }
  function docText() {
    return cm.state.doc.toString();
  }

  // ---- şeritler
  const stripEls = new Map();
  function showStrip(kind, { text, tone = 'info', actions = [] }) {
    let el = stripEls.get(kind);
    if (!el) {
      el = document.createElement('div');
      el.className = 'nv-strip';
      el.dataset.kind = kind;
      stripEls.set(kind, el);
      strips.appendChild(el);
    }
    el.dataset.tone = tone;
    el.setAttribute('role', tone === 'error' || tone === 'warn' ? 'alert' : 'status');
    const msg = document.createElement('span');
    msg.className = 'nv-strip-text';
    msg.textContent = text;
    const btns = actions.map(({ label, run, primary }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'nv-strip-btn' + (primary ? ' is-primary' : '');
      b.textContent = label;
      b.addEventListener('click', () => run());
      return b;
    });
    el.replaceChildren(msg, ...btns);
  }
  function hideStrip(kind) {
    stripEls.get(kind)?.remove();
    stripEls.delete(kind);
  }

  // ---- açma
  /**
   * Notu açar. Mevcut belge kirliyse önce kaydetmeyi dener; kaydedilemiyorsa (çakışma, io,
   * silinmiş, salt okunur) belgeyi DEĞİŞTİRMEZ, şeridi görünür bırakır ve false döner.
   */
  async function open(p, opts = {}) {
    if (destroyed) return false;
    clearTimeout(timers.save);
    const seq = ++openSeq;
    const r = await ses.switchTo(p, docText());
    if (destroyed) return false;
    if (r.blocked) {
      showSaveFailure(r.code);
      scheduleSave();
      return false;
    }
    if (seq !== openSeq) return false;
    if (r.same) {
      if (opts.heading != null) scrollToHeading(opts.heading);
      else if (opts.line != null) scrollToHeading(Number(opts.line));
      return true;
    }
    isMarkdown = /\.md$/i.test(p) || !/\.[^/]+$/.test(p);
    for (const k of [...stripEls.keys()]) hideStrip(k);
    clearTimeout(timers.retry);
    retryDelay = 0;
    cm.setState(makeState(r.text));
    setDirty(false);
    if (!r.ok) {
      showStrip('error', { tone: 'error', text: `Not açılamadı: ${r.res?.message || r.code || 'bilinmeyen hata'}` });
      afterLoad();
      return false;
    }
    if (st.readOnly) showReadOnly();
    if (st.format.eol === 'mixed') {
      showStrip('eol', { tone: 'info', text: 'Bu dosyada karışık satır sonları var; olduğu gibi korunuyor.', actions: [{ label: 'Tamam', run: () => hideStrip('eol') }] });
    }
    afterLoad();
    if (opts.heading != null) scrollToHeading(opts.heading);
    else if (opts.line != null) scrollToHeading(Number(opts.line));
    return true;
  }

  function afterLoad() {
    root.dataset.path = st.path ?? '';
    syncMap = null;
    lastOutlineKey = '';
    emitStats();
    emitOutline();
    readingStale = true;
    if (mode !== 'source') renderReading();
  }

  function showReadOnly() {
    showStrip('readonly', { tone: 'info', text: 'Bu dosya salt okunur; düzenleme kapalı.' });
  }

  // ---- kayıt
  function scheduleSave() {
    if (st.readOnly || st.conflict || st.deleted) return;
    schedule('save', autosaveMs(), () => save());
  }

  /** Kaydeder. Promise<boolean>; false ise metin bellekte durur ve neden şeritte görünür. */
  async function save(opts = {}) {
    clearTimeout(timers.save);
    if (!st.path) return true;
    const text = docText();
    if (!dirty && !opts.recreate && !st.conflict && !ses.isDirty(text)) return true; // kullanıcı bir şey yazmadı: yazma yok
    const r = await ses.save(text, opts);
    if (r.ok) {
      onSaved(text);
      return true;
    }
    showSaveFailure(r.code, r.message);
    return false;
  }

  function onSaved(text) {
    retryDelay = 0;
    clearTimeout(timers.retry);
    for (const k of ['error', 'deleted', 'conflict']) hideStrip(k);
    if (destroyed) return;
    if (docText() === text) setDirty(false);
    else scheduleSave();
  }

  function showSaveFailure(code, message) {
    if (destroyed) return;
    if (code === 'conflict') return showConflict();
    if (code === 'deleted') return showDeleted();
    if (code === 'read-only') {
      // yalnız read()'den gelen salt okunur dosyada (kullanıcı zaten yazamaz) bilgi şeridi
      showReadOnly();
      return;
    }
    if (code === 'write-denied') {
      // izin reddi: belge düzenlenebilir ve kirli kalır; Ctrl+S / yeniden dene gerçekten yeniden yazar
      retryDelay = Math.min(60000, retryDelay ? retryDelay * 2 : 5000);
      showStrip('error', {
        tone: 'error',
        text: `Dosyaya yazma izni yok: ${message || st.lastError?.message || 'yazma reddedildi'}. Metniniz bellekte; izin düzelince yeniden deneyin (Ctrl+S). ${Math.round(retryDelay / 1000)} sn sonra kendiliğinden denenecek.`,
        actions: [
          { label: 'Yeniden dene', primary: true, run: () => save() },
          { label: 'Metni kopyala', run: () => navigator.clipboard?.writeText(docText()) },
          discardAction('error'),
        ],
      });
      schedule('retry', retryDelay, () => save());
      return;
    }
    // io ve diğerleri: görünür uyarı + artan aralıkla yeniden deneme
    retryDelay = Math.min(60000, retryDelay ? retryDelay * 2 : 3000);
    showStrip('error', {
      tone: 'error',
      text: `Kaydedilemedi: ${message || st.lastError?.message || code || 'bilinmeyen hata'}. Metniniz bellekte; ${Math.round(retryDelay / 1000)} sn sonra yeniden denenecek.`,
      actions: [{ label: 'Şimdi yeniden dene', primary: true, run: () => save() }, discardAction('error')],
    });
    schedule('retry', retryDelay, () => save());
  }

  /** "Kaydetmeden kapat": iki adımlı onay; onaylanınca discard() + kapatma isteği. */
  function discardAction(kind) {
    return {
      label: 'Kaydetmeden kapat',
      run: () => {
        const el = stripEls.get(kind);
        if (!el) return;
        const msg = document.createElement('span');
        msg.className = 'nv-strip-text';
        msg.textContent = 'Kaydedilmemiş metniniz yalnız kurtarma kopyasına (bu bilgisayarda) yazılıp atılacak. Emin misiniz?';
        const yes = document.createElement('button');
        yes.type = 'button';
        yes.className = 'nv-strip-btn is-danger';
        yes.textContent = 'Evet, kaydetmeden kapat';
        const no = document.createElement('button');
        no.type = 'button';
        no.className = 'nv-strip-btn';
        no.textContent = 'Vazgeç';
        const prev = [...el.childNodes];
        yes.addEventListener('click', async () => {
          const ok = await discard();
          if (ok) cbs.close.forEach((cb) => safe(cb, { reason: 'discard', path: st.path }));
        });
        no.addEventListener('click', () => el.replaceChildren(...prev));
        el.replaceChildren(msg, yes, no);
        no.focus();
      },
    };
  }

  /** Açık kullanıcı kararıyla kirli metni bırakır (önce localStorage kurtarma kopyası). */
  async function discard() {
    if (destroyed) return false;
    clearTimeout(timers.save);
    clearTimeout(timers.retry);
    const r = await ses.discard(docText());
    if (!r.ok) {
      showStrip('error', { tone: 'error', text: 'Kurtarma kopyası yazılamadı; metin atılmadı.' });
      return false;
    }
    for (const k of ['error', 'deleted', 'conflict']) hideStrip(k);
    replaceDoc(r.text, true);
    cm.dispatch({ effects: comp.readOnly.reconfigure(roExt(st.readOnly)) });
    setDirty(false);
    return true;
  }

  function showConflict() {
    clearTimeout(timers.save);
    showStrip('conflict', {
      tone: 'warn',
      text: 'Bu not başka bir yerde değiştirildi. Sizin metniniz bellekte duruyor; hangisi kalsın?',
      actions: [
        { label: 'Diskteki sürümü yükle', run: () => resolveConflict('disk') },
        { label: 'Benimkini kaydet', primary: true, run: () => resolveConflict('mine') },
        discardAction('conflict'),
      ],
    });
  }

  async function resolveConflict(choice) {
    if (!st.conflict) return;
    if (choice === 'disk') {
      const text = ses.takeDisk();
      if (text == null) return;
      hideStrip('conflict');
      // geri al geçmişinde kalır: Ctrl+Z ile kendi metninize dönebilirsiniz
      replaceDoc(text, true);
      setDirty(false);
      return;
    }
    hideStrip('conflict');
    const text = docText();
    const r = await ses.save(text, { force: true });
    if (r.ok) onSaved(text);
    else showSaveFailure(r.code, r.message);
  }

  /** Belgeyi en küçük farkla değiştirir (imleç ve kaydırma korunur). */
  function replaceDoc(text, addToHistory) {
    const d = diffRange(docText(), text);
    if (!d) return;
    cm.dispatch({
      changes: d,
      annotations: [
        External.of(true),
        S.Transaction.addToHistory.of(!!addToHistory),
        ...(addToHistory ? [C.isolateHistory.of('full')] : []),
      ],
    });
    cm.dispatch({ effects: comp.indent.reconfigure(L.indentUnit.of(detectIndentUnit(text))) });
  }

  // ---- dış değişiklik
  async function externalChange(ev) {
    if (destroyed || !ev || !st.path) return;
    if (ev.type === 'rename' && ev.from === st.path && ev.path) {
      rename(ev.path);
      return;
    }
    if (ev.path !== st.path) return;
    if (ev.type === 'unlink') {
      ses.markDeleted();
      showDeleted();
      return;
    }
    if (ses.saving) await ses.saving;
    const r = await ses.read(st.path);
    if (destroyed || !r?.ok || ev.path !== st.path) return;
    const wasRO = st.readOnly;
    const e = ses.external(r, docText());
    if (e.kind === 'same') return;
    if (e.kind === 'mode') {
      cm.dispatch({ effects: comp.readOnly.reconfigure(roExt(st.readOnly)) });
      if (st.readOnly) showReadOnly();
      else hideStrip('readonly');
      if (mode !== 'source') renderReading();
      return;
    }
    hideStrip('deleted');
    if (e.kind === 'reload') {
      if (wasRO !== st.readOnly) {
        cm.dispatch({ effects: comp.readOnly.reconfigure(roExt(st.readOnly)) });
        if (st.readOnly) showReadOnly();
        else hideStrip('readonly');
      }
      replaceDoc(e.text, false);
      setDirty(false);
      return;
    }
    showConflict();
  }

  function showDeleted() {
    clearTimeout(timers.save);
    showStrip('deleted', {
      tone: 'warn',
      text: 'Bu dosya diskten silindi ya da taşındı. Metin bellekte duruyor; otomatik kayıt durdu.',
      actions: [
        { label: 'Yeniden oluştur', primary: true, run: () => { setDirty(true); save({ recreate: true }); } },
        discardAction('deleted'),
      ],
    });
  }

  /** Dosya taşındı/yeniden adlandırıldı: yalnız yol değişir, metin ve kirli durum korunur. */
  function rename(newPath) {
    if (!newPath || newPath === st.path) return;
    ses.setPath(newPath);
    root.dataset.path = newPath;
    hideStrip('deleted');
    const md = /\.md$/i.test(newPath) || !/\.[^/]+$/.test(newPath);
    if (md !== isMarkdown) {
      isMarkdown = md;
      cm.dispatch({ effects: comp.lang.reconfigure(langExt()) });
    }
    if (dirty) scheduleSave();
    if (mode !== 'source') renderReading();
  }

  // ---- bağlantı izleme
  function followLink(l, newTab) {
    if (l.kind === 'wiki') {
      if (!l.target && l.heading) {
        scrollToHeading(l.heading);
        return;
      }
      let resolved = null;
      try {
        resolved = ctx.resolveLink(l.target, st.path);
      } catch { /* yoksay */ }
      ctx.openNote?.(resolved || l.target, { newTab, heading: l.heading || undefined, createIfMissing: !resolved });
      return;
    }
    const url = l.url;
    if (/^(https?:|mailto:)/i.test(url)) {
      window.galaksi?.openExternal?.(url);
      return;
    }
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return;
    let target = url;
    try {
      target = decodeURIComponent(url);
    } catch { /* olduğu gibi */ }
    const [file, heading] = target.split('#');
    if (!file && heading) return scrollToHeading(heading);
    let resolved = null;
    try {
      resolved = ctx.resolveLink(file.replace(/\.md$/i, ''), st.path);
    } catch { /* yoksay */ }
    ctx.openNote?.(resolved || file, { newTab, heading: heading || undefined, createIfMissing: !resolved });
  }

  // ---- istatistik ve ana hat
  function emitStats() {
    if (!cbs.stats.size) return;
    const s = stats();
    cbs.stats.forEach((cb) => safe(cb, s));
  }
  function stats() {
    const st = cm.state;
    const head = st.selection.main.head;
    const line = st.doc.lineAt(head);
    const sel = st.selection.main;
    let counts;
    if (sel.empty) {
      // belge değişmediyse (yalnız imleç hareketi) sayım önbellekten
      if (countCache.doc !== st.doc) countCache = { doc: st.doc, ...countAll(st.doc.toString()) };
      counts = countCache;
    } else counts = countAll(st.sliceDoc(sel.from, sel.to));
    return {
      words: counts.words,
      chars: counts.chars,
      line: line.number,
      col: head - line.from + 1,
      selection: !sel.empty,
    };
  }
  function countAll(text) {
    return { words: countWords(text), chars: countChars(text) };
  }
  function outline() {
    return isMarkdown ? extractOutline(docText()) : [];
  }
  function emitOutline() {
    if (!cbs.outline.size) return;
    const o = outline();
    const key = JSON.stringify(o);
    if (key === lastOutlineKey) return;
    lastOutlineKey = key;
    cbs.outline.forEach((cb) => safe(cb, o));
  }

  // ---- kaydırma / başlık
  function scrollToHeading(x) {
    let line = null;
    if (typeof x === 'number') line = x;
    else {
      const want = normHeading(x);
      const h = outline().find((o) => normHeading(o.text) === want);
      if (h) line = h.line;
    }
    if (line == null) return false;
    const n = Math.max(1, Math.min(cm.state.doc.lines, line + 1));
    const pos = cm.state.doc.line(n).from;
    if (mode !== 'reading') {
      cm.dispatch({ selection: { anchor: pos }, effects: V.EditorView.scrollIntoView(pos, { y: 'start', yMargin: 24 }) });
    }
    if (mode !== 'source') {
      const go = () => scrollReadingToLine(line, true);
      if (readingStale) renderReading().then(go);
      else go();
    }
    return true;
  }

  // ---- okuma görünümü
  function scheduleReading() {
    readingStale = true;
    const len = cm.state.doc.length;
    schedule('reading', 250 + Math.min(1500, Math.floor(len / 400)), renderReading);
  }

  async function renderReading() {
    const seq = ++readingRenderSeq;
    const mod = await loadReading();
    if (destroyed || seq !== readingRenderSeq) return;
    readingStale = false;
    syncMap = null;
    const top = readingPane.scrollTop;
    if (!isMarkdown) {
      readingHandle?.destroy();
      readingHandle = null;
      const pre = document.createElement('pre');
      pre.className = 'nv-plain';
      pre.textContent = docText();
      readingInner.replaceChildren(pre);
      return;
    }
    readingHandle = mod.renderMarkdown(readingInner, docText(), ctx, {
      path: st.path,
      onTaskToggle: st.readOnly ? null : onTaskToggle,
      onNavigate,
    });
    readingPane.scrollTop = top;
  }

  function onTaskToggle(line, checked) {
    if (st.readOnly) return;
    const n = line + 1;
    if (n < 1 || n > cm.state.doc.lines) return;
    const l = cm.state.doc.line(n);
    const next = setTaskAtLine(l.text, 0, checked);
    if (next === l.text) return;
    const d = diffRange(l.text, next);
    cm.dispatch({ changes: { from: l.from + d.from, to: l.from + d.to, insert: d.insert }, userEvent: 'input.task' });
  }

  function onNavigate(target, info) {
    if (!target && info.heading) {
      scrollToHeading(info.heading);
      return;
    }
    if (info.path && info.path === st.path && info.heading) {
      scrollToHeading(info.heading);
      return;
    }
    ctx.openNote?.(info.path || target, { newTab: info.newTab, heading: info.heading || undefined, createIfMissing: !info.path });
  }

  // kaynak satırı ↔ okuma konumu eşlemesi
  function buildSyncMap() {
    const base = readingInner.getBoundingClientRect().top;
    const list = [];
    for (const el of readingInner.querySelectorAll('[data-line]')) {
      if (el.closest('.embed-body')) continue;
      const line = Number(el.dataset.line);
      if (!Number.isFinite(line)) continue;
      list.push({ line, top: el.getBoundingClientRect().top - base });
    }
    list.sort((a, b) => a.line - b.line || a.top - b.top);
    const out = [];
    for (const it of list) if (!out.length || it.top >= out[out.length - 1].top) out.push(it);
    syncMap = out;
    return out;
  }

  function readingTopForLine(line) {
    const map = syncMap ?? buildSyncMap();
    if (!map.length) return 0;
    let i = 0;
    while (i + 1 < map.length && map[i + 1].line <= line) i++;
    const a = map[i];
    const b = map[i + 1];
    if (!b || line < a.line) return a.top;
    return a.top + ((b.top - a.top) * (line - a.line)) / Math.max(1, b.line - a.line);
  }

  function lineForReadingTop(top) {
    const map = syncMap ?? buildSyncMap();
    if (!map.length) return 0;
    let i = 0;
    while (i + 1 < map.length && map[i + 1].top <= top) i++;
    const a = map[i];
    const b = map[i + 1];
    if (!b || top < a.top) return a.line;
    return a.line + ((b.line - a.line) * (top - a.top)) / Math.max(1, b.top - a.top);
  }

  function scrollReadingToLine(line, exact) {
    const y = readingTopForLine(line);
    setScroll('reading', Math.max(0, y - (exact ? 16 : 0)));
  }

  function setScroll(which, y) {
    const el = which === 'reading' ? readingPane : cm.scrollDOM;
    const max = el.scrollHeight - el.clientHeight;
    const v = Math.round(Math.max(0, Math.min(max, y)));
    if (Math.abs(el.scrollTop - v) < 1) return;
    expectScroll[which] = v;
    el.scrollTop = v;
  }

  function consumeExpected(which, el) {
    const e = expectScroll[which];
    if (e == null) return false;
    expectScroll[which] = null;
    return Math.abs(el.scrollTop - e) <= 2;
  }

  function onSourceScroll() {
    if (consumeExpected('source', cm.scrollDOM)) return;
    if (mode !== 'split' || readingStale) return;
    cancelAnimationFrame(rafScroll);
    rafScroll = requestAnimationFrame(() => {
      const top = cm.scrollDOM.scrollTop;
      const block = cm.lineBlockAtHeight(top);
      const ln = cm.state.doc.lineAt(block.from).number - 1;
      const frac = block.height ? Math.max(0, Math.min(1, (top - block.top) / block.height)) : 0;
      setScroll('reading', readingTopForLine(ln + frac));
    });
  }

  function onReadingScroll() {
    if (consumeExpected('reading', readingPane)) return;
    if (mode !== 'split' || readingStale) return;
    cancelAnimationFrame(rafScroll);
    rafScroll = requestAnimationFrame(() => {
      const ln = lineForReadingTop(readingPane.scrollTop);
      const whole = Math.floor(ln);
      const n = Math.max(1, Math.min(cm.state.doc.lines, whole + 1));
      const block = cm.lineBlockAt(cm.state.doc.line(n).from);
      setScroll('source', block.top + (ln - whole) * block.height);
    });
  }

  cm.scrollDOM.addEventListener('scroll', onSourceScroll, { passive: true });
  readingPane.addEventListener('scroll', onReadingScroll, { passive: true });
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => (syncMap = null)) : null;
  ro?.observe(readingInner);

  // ---- kip
  function setMode(m) {
    if (!MODES.includes(m) || destroyed) return;
    const prev = mode;
    mode = m;
    body.dataset.mode = m;
    if (m === 'source') {
      cancelReading();
      if (prev !== 'source') queueMicrotask(() => cm.requestMeasure());
      return;
    }
    if (dirty) save();
    // kaynakta görünen satırı okuma görünümünde de göster
    const topLine = cm.state.doc.lineAt(cm.lineBlockAtHeight(cm.scrollDOM.scrollTop).from).number - 1;
    const after = () => {
      if (!destroyed && prev === 'source') scrollReadingToLine(topLine);
    };
    if (readingStale || !readingInner.firstChild) renderReading().then(after);
    else after();
    if (m === 'split') cm.requestMeasure();
  }
  function cancelReading() {
    clearTimeout(timers.reading);
    readingStale = true;
  }

  // ---- ayarlar
  function applySettings() {
    const s = settings();
    root.style.setProperty('--nv-font-size', (Number(s.fontSize) || 15) + 'px');
    root.classList.toggle('is-readable', !!s.readableLineLength);
    cm.dispatch({
      effects: [
        comp.lineNumbers.reconfigure(lineNumberExt()),
        comp.fold.reconfigure(foldExt()),
        comp.spell.reconfigure(spellExt()),
      ],
    });
  }
  const offSettings = typeof ctx.onSettings === 'function' ? ctx.onSettings(() => !destroyed && applySettings()) : null;
  applySettings();
  body.dataset.mode = mode;

  // ---- odak, görünürlük
  const onFocusIn = () => {
    activeView = view;
  };
  root.addEventListener('focusin', onFocusIn);
  const onVisibility = () => {
    if (document.visibilityState === 'hidden' && dirty) save();
  };
  document.addEventListener('visibilitychange', onVisibility);

  // ---- son çare: kapanışta kaydedilemezse metin asla atılmaz
  async function lastResort(text, code) {
    const key = ses.backup(text); // her durumda localStorage kurtarma kopyası
    const out = { ok: false, code, backupKey: key };
    if (code === 'conflict' || code === 'io') {
      // kasaya ayrı bir çakışma kopyası (asıl dosyaya dokunmadan)
      const stamp = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const suffix = ` (çakışma ${stamp.getFullYear()}-${pad(stamp.getMonth() + 1)}-${pad(stamp.getDate())} ${pad(stamp.getHours())}${pad(stamp.getMinutes())}${pad(stamp.getSeconds())})`;
      const copyPath = st.path.replace(/(\.md)?$/i, (m) => suffix + (m || ''));
      try {
        const r = await ctx.vault.create(copyPath, encodeContent(text, st.format));
        if (r?.ok) out.savedAs = r.path ?? copyPath;
      } catch { /* localStorage kopyası yeterli */ }
    }
    if (!key && !out.savedAs) console.error('Not kaydedilemedi ve yedeklenemedi:', st.path);
    return out;
  }

  // ---- dışa açık arayüz
  const view = {
    get path() {
      return st.path;
    },
    get mode() {
      return mode;
    },
    get readOnly() {
      return st.readOnly;
    },
    get hasConflict() {
      return !!st.conflict;
    },
    get isDeleted() {
      return st.deleted;
    },
    open,
    isDirty: () => ses.isDirty(docText()),
    save,
    discard,
    /** Kullanıcı "Kaydetmeden kapat"ı onaylayınca çağrılır: cb({ reason:'discard', path }). */
    onRequestClose: (cb) => sub(cbs.close, cb),
    setMode,
    focus() {
      if (mode === 'reading') readingPane.focus();
      else cm.focus();
    },
    getSelection() {
      const s = cm.state.selection.main;
      return cm.state.sliceDoc(s.from, s.to);
    },
    replaceSelection(text) {
      if (st.readOnly) return false;
      cm.dispatch(cm.state.replaceSelection(String(text)), { userEvent: 'input.replace', scrollIntoView: true });
      return true;
    },
    insertAtCursor(text) {
      if (st.readOnly) return false;
      const head = cm.state.selection.main.head;
      const s = String(text);
      cm.dispatch({ changes: { from: head, insert: s }, selection: { anchor: head + s.length }, userEvent: 'input', scrollIntoView: true });
      return true;
    },
    scrollToHeading,
    stats,
    outline,
    onChange: (cb) => sub(cbs.change, cb),
    onDirty: (cb) => sub(cbs.dirty, cb),
    onStats: (cb) => sub(cbs.stats, cb),
    onOutline: (cb) => sub(cbs.outline, cb),
    externalChange,
    rename,
    /**
     * Kapatır. Kirli metin önce kaydedilmeye çalışılır; olmazsa ATILMAZ: localStorage kurtarma
     * kopyası (+ çakışma/io'da kasada ayrı çakışma kopyası). Promise: true | { ok:false, code, backupKey, savedAs }.
     * Çalışma alanı kapatmadan önce `await view.save()` ile denemeli; false ise sekmeyi açık tutmalı.
     */
    destroy() {
      if (destroyed) return Promise.resolve(true);
      const text = docText();
      const needSave = !!st.path && ses.isDirty(text);
      destroyed = true;
      for (const k of Object.keys(timers)) clearTimeout(timers[k]);
      cancelAnimationFrame(rafScroll);
      cm.scrollDOM.removeEventListener('scroll', onSourceScroll);
      readingPane.removeEventListener('scroll', onReadingScroll);
      root.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('visibilitychange', onVisibility);
      ro?.disconnect();
      if (typeof offSettings === 'function') offSettings();
      readingHandle?.destroy();
      readingHandle = null;
      for (const set of Object.values(cbs)) set.clear();
      views.delete(view);
      if (activeView === view) activeView = null;
      cm.destroy();
      root.remove();
      if (!needSave) return ses.saving ? ses.saving.then(() => true) : Promise.resolve(true);
      return (async () => {
        const r = await ses.save(text);
        return r.ok ? true : lastResort(text, r.code);
      })();
    },
    // komut kaydı için iç kullanım
    _cmd(fn) {
      if (mode === 'reading') return false;
      cm.focus();
      return fn(cm);
    },
    get _cm() {
      return cm;
    },
  };

  function sub(set, cb) {
    set.add(cb);
    return () => set.delete(cb);
  }

  views.add(view);
  registerCommands(ctx);
  return view;
}

