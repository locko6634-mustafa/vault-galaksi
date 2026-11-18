// Sayfa ayrıntı paneli: grup, başlık, yol · tarih · bağlantı, özet, fikirler, bağlantılı sayfalar.
import { h, clear } from './dom.js';
import { icon } from './icons.js';
import { dayLong, num } from './format.js';

function stripFrontmatter(t) {
  return t.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').trim();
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

  function render(page, ideaIndex) {
    group.textContent = model.groupLabel(page.group);
    title.textContent = page.title || page.id;
    clear(body);

    const degree = Number.isFinite(page.degree) ? page.degree : model.neighborsOf(page.id).length;
    const meta = [page.path || page.id, page.updated ? dayLong(page.updated) : '', `${num(degree)} bağlantı`].filter(Boolean).join(' · ');
    body.append(h('p', { class: 'detail__meta', text: meta }));
    if (page.excerpt) {
      const ex = h('p', { class: 'detail__excerpt', text: page.excerpt });
      const more = h('button', { class: 'detail__more', text: 'Tümünü göster', attrs: { type: 'button' } });
      let full = null, shown = false, busy = false;
      more.addEventListener('click', async () => {
        if (busy) return;
        if (!shown && full === null) {
          busy = true;
          more.textContent = 'Yükleniyor…';
          try {
            const r = await window.galaksi?.vault?.read?.(page.path || `${page.id}.md`);
            const c = r && (r.content ?? r.data?.content);
            full = typeof c === 'string' ? stripFrontmatter(c) : '';
          } catch { full = ''; }
          busy = false;
          if (currentId !== page.id) return;
          if (!full) { more.textContent = 'Tümünü göster'; actions.openNote(page.path || `${page.id}.md`); return; }
        }
        shown = !shown;
        ex.classList.toggle('is-full', shown);
        ex.textContent = shown ? full : page.excerpt;
        more.textContent = shown ? 'Daha az göster' : 'Tümünü göster';
      });
      body.append(ex, more);
    }

    const ideas = Array.isArray(page.ideas) ? page.ideas.filter(Boolean) : [];
    let activeEl = null;
    if (ideas.length) {
      body.append(h('h3', { class: 'detail__caps', text: `Fikirler · ${num(ideas.length)}` }));
      body.append(h('ul', { class: 'ideas' }, ideas.map((idea, i) => {
        const li = h('li', { class: i === ideaIndex ? 'idea is-active' : 'idea' }, [h('button', {
          class: 'idea__btn',
          attrs: { type: 'button', title: 'Notu aç' },
          on: { click: () => actions.openNote(page.path || `${page.id}.md`) },
        }, [
          h('span', { class: 'idea__title', text: idea.title || 'Adsız bölüm' }),
          idea.excerpt ? h('span', { class: 'idea__excerpt', text: idea.excerpt }) : null,
        ])]);
        if (i === ideaIndex) {
          li.setAttribute('aria-current', 'true');
          activeEl = li;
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
