// Sayfa ayrıntı paneli: grup, başlık, yol · tarih · bağlantı, özet, fikirler, bağlantılı sayfalar.
import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { dayLong, num } from './format.js';

const READING_URL = '../notes/reading/index.js';
const TEXT_URL = '../notes/editor/text.js';

/** Not metnini kasadan okur (yalnız Electron); okunamazsa null. */
async function readNote(path) {
  try {
    const r = await window.galaksi?.vault?.read?.(path);
    const c = r && (r.content ?? r.data?.content);
    return typeof c === 'string' ? c : null;
  } catch {
    return null;
  }
}

/**
 * @param {HTMLElement} root
 * @param {ReturnType<import('./model.js').createModel>} model
 * @param {{ openPage: (id: string) => void, openNote: (path: string) => void, onToggle: (open: boolean) => void }} actions
 */
export function createDetail(root, model, actions) {
  const group = h('p', { class: 'detail__group' });
  const title = h('h2', { class: 'detail__title', attrs: { id: 'detail-title' } });
  const close = h('button', {
    class: 'icon-btn',
    attrs: { type: 'button', 'aria-label': 'Ayrıntı panelini kapat' },
    on: { click: () => api.close() },
  }, [icon('close', 1.6)]);
  const body = h('div', { class: 'side__body scroll-thin' });

  const panel = h('aside', {
    class: 'side is-closed',
    attrs: { 'aria-labelledby': 'detail-title', inert: true },
  }, [
    h('div', { class: 'side__head detail__head' }, [h('div', { class: 'detail__titles' }, [group, title]), close]),
    body,
  ]);

  let currentId = null;
  let handles = [];
  const destroyHandles = () => { for (const x of handles.splice(0)) x?.destroy?.(); };

  // Okuma görünümü bağlamı: bağlantılar sayfa listesinden çözülür, görseller/gömmeler kasadan okunur.
  const ctx = {
    vault: {
      read: async (path) => {
        const content = await readNote(path);
        return content === null ? { ok: false, message: 'Okunamadı' } : { ok: true, content };
      },
    },
    resolveLink(target) {
      const t = String(target || '').replace(/\.md$/i, '').trim().toLowerCase();
      if (!t) return null;
      for (const p of model.pages || []) {
        const pid = String(p.id).toLowerCase();
        const base = pid.split('/').pop();
        if (pid === t || base === t || String(p.title || '').toLowerCase() === t) return (p.path || `${p.id}.md`);
      }
      return null;
    },
    openNote: (path) => actions.openNote(path),
  };

  function render(page, ideaIndex) {
    group.textContent = model.groupLabel(page.group);
    title.textContent = page.title || page.id;
    destroyHandles();
    clear(body);

    const degree = Number.isFinite(page.degree) ? page.degree : model.neighborsOf(page.id).length;
    const meta = [page.path || page.id, page.updated ? dayLong(page.updated) : '', `${num(degree)} bağlantı`].filter(Boolean).join(' · ');
    body.append(h('p', { class: 'detail__meta', text: meta }));
    const notePath = page.path || `${page.id}.md`;
    const pageId = page.id;
    const alive = () => currentId === pageId;

    // Markdown'ı (frontmatter özellik bloğuyla) hedef öğeye çizer; önceki çizimi temizler.
    async function paint(el, source) {
      const mod = await import(READING_URL);
      if (!alive()) return;
      handles.push(mod.renderMarkdown(el, source, ctx, {
        path: notePath,
        onNavigate: (target, info) => {
          const id = ctx.resolveLink(target);
          if (id && model.pageById.has(id.replace(/\.md$/i, ''))) actions.openPage(id.replace(/\.md$/i, ''));
          else if (id) actions.openNote(id);
          else if (info?.path) actions.openNote(info.path);
        },
      }));
    }

    if (page.excerpt) {
      const ex = h('p', { class: 'detail__excerpt', text: page.excerpt });
      const fullEl = h('div', { class: 'detail__full', attrs: { hidden: true } });
      const more = h('button', { class: 'detail__more', text: 'Tümünü göster', attrs: { type: 'button' } });
      let state = 'closed', loaded = false;
      more.addEventListener('click', async () => {
        if (state === 'busy') return;
        if (state === 'open') {
          state = 'closed';
          fullEl.hidden = true; ex.hidden = false;
          more.textContent = 'Tümünü göster';
          return;
        }
        if (!loaded) {
          state = 'busy';
          more.textContent = 'Yükleniyor…';
          const src = await readNote(notePath);
          if (!alive()) return;
          if (src === null) { state = 'closed'; more.textContent = 'Tümünü göster'; actions.openNote(notePath); return; }
          try { await paint(fullEl, src); loaded = true; } catch { state = 'closed'; more.textContent = 'Tümünü göster'; actions.openNote(notePath); return; }
        }
        state = 'open';
        fullEl.hidden = false; ex.hidden = true;
        more.textContent = 'Daha az göster';
      });
      body.append(ex, fullEl, more);
    }

    // Seçili fikrin bölümü notta başlığına göre bulunur ve panelde açılır.
    async function showIdea(sec, idea, li) {
      const src = await readNote(notePath);
      if (src === null || !alive() || !idea.title) return;
      try {
        const t = await import(TEXT_URL);
        const hit = t.sectionByHeading(t.decodeContent(src).text, idea.title);
        if (!hit) return;
        await paint(sec, hit.text);
        if (!alive()) return;
        sec.hidden = false;
        li.querySelector('.idea__excerpt')?.setAttribute('hidden', '');
        li.scrollIntoView({ block: 'nearest' });
      } catch { /* bölüm gösterilemedi; özet kalır */ }
    }

    const ideas = Array.isArray(page.ideas) ? page.ideas.filter(Boolean) : [];
    let activeEl = null;
    if (ideas.length) {
      body.append(h('h3', { class: 'detail__caps', text: `Fikirler · ${num(ideas.length)}` }));
      body.append(h('ul', { class: 'ideas' }, ideas.map((idea, i) => {
        const li = h('li', { class: i === ideaIndex ? 'idea is-active' : 'idea' }, [h('button', {
          class: 'idea__btn',
          attrs: { type: 'button', 'aria-current': i === ideaIndex ? 'true' : null },
          on: { click: () => actions.openPage(page.id, i) },
        }, [
          h('span', { class: 'idea__title', text: idea.title || 'Adsız bölüm' }),
          idea.excerpt ? h('span', { class: 'idea__excerpt', text: idea.excerpt }) : null,
        ])]);
        if (i === ideaIndex) {
          li.setAttribute('aria-current', 'true');
          activeEl = li;
          const sec = h('div', { class: 'idea__full', attrs: { hidden: true } });
          li.append(sec);
          showIdea(sec, idea, li);
        }
        return li;
      })));
    }

    const linked = model.neighborsOf(page.id).sort((a, b) => (b.degree || 0) - (a.degree || 0));
    if (linked.length) {
      body.append(h('h3', { class: 'detail__caps', text: `Bağlantılı sayfalar · ${num(linked.length)}` }));
      body.append(h('ul', { class: 'plist' }, linked.map((p) => h('li', {}, [h('button', {
        class: 'prow',
        attrs: { type: 'button' },
        on: { click: () => actions.openPage(p.id) },
      }, [
        h('span', { class: 'prow__title', text: p.title || p.id }),
        h('span', { class: 'prow__meta', text: model.groupLabel(p.group) }),
      ])]))));
    }

    body.append(h('button', {
      class: 'btn-open',
      attrs: { type: 'button' },
      on: { click: () => actions.openNote(page.path || `${page.id}.md`) },
    }, [h('span', { text: 'Notu aç' }), icon('note', 1.4)]));

    body.scrollTop = 0;
    if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
  }

  root.append(panel);

  const api = {
    open(pageId, ideaIndex = null) {
      const page = model.pageById.get(pageId);
      if (!page) return false;
      currentId = pageId;
      render(page, Number.isInteger(ideaIndex) ? ideaIndex : null);
      panel.classList.remove('is-closed');
      panel.removeAttribute('inert');
      actions.onToggle(true);
      close.focus({ preventScroll: true });
      return true;
    },
    close() {
      if (panel.classList.contains('is-closed')) return;
      panel.classList.add('is-closed');
      panel.setAttribute('inert', '');
      currentId = null;
      destroyHandles();
      actions.onToggle(false);
    },
    isOpen: () => !panel.classList.contains('is-closed'),
    current: () => currentId,
    destroy() {
      api.close();
      panel.remove();
    },
  };
  return api;
}
