// Genel seçici penceresi: hızlı geçiş, komut paleti, şablon/not seçimi aynı bileşeni kullanır.
import { h, clear } from '../../ui/dom.js';
import { fold, fuzzyPositions } from '../core/util.js';

const MAX_ROWS = 60;

/** Katlanmış metinde bulunan konumlarla özgün metni vurgular (aynı uzunluk varsayımı; değilse düz). */
function highlight(text, positions) {
  const el = h('span', { class: 'pk-row__title' });
  if (!positions.length || fold(text).length !== text.length) {
    el.textContent = text;
    return el;
  }
  const set = new Set(positions);
  let buf = '';
  let inMark = false;
  const push = () => {
    if (!buf) return;
    el.append(inMark ? h('mark', { text: buf }) : document.createTextNode(buf));
    buf = '';
  };
  [...text].forEach((ch, i) => {
    const m = set.has(i);
    if (m !== inMark) {
      push();
      inMark = m;
    }
    buf += ch;
  });
  push();
  return el;
}

/**
 * @param {{
 *   host: HTMLElement,
 *   placeholder: string,
 *   label: string,
 *   query?: string,
 *   search: (q: string) => Array<{ title: string, sub?: string, hint?: string, q?: string, value: any }>,
 *   onChoose: (value: any, mods: { newTab: boolean, create: boolean, query: string }) => void,
 *   footer?: string,
 *   allowCreate?: boolean,
 * }} opts
 */
export function openPicker(opts) {
  const dialog = h('dialog', { class: 'nw-dialog pk', attrs: { 'aria-label': opts.label } });
  const input = h('input', {
    class: 'pk__input',
    attrs: {
      type: 'text',
      placeholder: opts.placeholder,
      'aria-label': opts.label,
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': 'pk-list',
      'aria-autocomplete': 'list',
      autocomplete: 'off',
      spellcheck: 'false',
    },
  });
  const list = h('ul', { class: 'pk__list scroll-thin', attrs: { id: 'pk-list', role: 'listbox' } });
  const foot = opts.footer ? h('p', { class: 'pk__foot', text: opts.footer }) : null;
  dialog.append(input, list, foot);
  let items = [];
  let active = 0;
  let done = false;
  let closed = false;
  const finish = () => {
    if (closed) return;
    closed = true;
    if (dialog.open) dialog.close();
    dialog.remove();
    opts.onClose?.();
  };

  function render() {
    const q = input.value;
    items = opts.search(q).slice(0, MAX_ROWS);
    active = items.length ? 0 : -1;
    clear(list);
    if (!items.length) {
      list.append(h('li', {
        class: 'pk__empty',
        text: opts.allowCreate && q.trim() ? `Eşleşme yok · Shift+Enter ile “${q.trim()}” notunu oluştur` : 'Eşleşme yok.',
      }));
    }
    const fq = fold(q.trim());
    items.forEach((it, i) => {
      const row = h('li', {
        class: 'pk-row',
        attrs: { role: 'option', id: `pk-opt-${i}`, 'aria-selected': 'false' },
        on: {
          click: (event) => choose(i, { newTab: event.ctrlKey || event.metaKey, create: false }),
          pointermove: () => {
            if (active !== i) setActive(i, false);
          },
        },
      }, [
        h('span', { class: 'pk-row__main' }, [
          highlight(it.title, fq ? fuzzyPositions(fq, fold(it.title)) : []),
          it.sub ? h('span', { class: 'pk-row__sub', text: it.sub }) : null,
        ]),
        it.hint ? h('kbd', { class: 'pk-row__hint', text: it.hint }) : null,
      ]);
      list.append(row);
    });
    setActive(active, true);
  }

  function setActive(i, scroll) {
    active = i;
    list.querySelectorAll('.pk-row').forEach((el, j) => {
      el.classList.toggle('is-active', j === i);
      el.setAttribute('aria-selected', String(j === i));
      if (j === i && scroll) el.scrollIntoView({ block: 'nearest' });
    });
    if (i >= 0) input.setAttribute('aria-activedescendant', `pk-opt-${i}`);
    else input.removeAttribute('aria-activedescendant');
  }

  function choose(i, mods) {
    if (done) return;
    const q = input.value.trim();
    if (mods.create) {
      if (!opts.allowCreate || !q) return;
      done = true;
      finish();
      opts.onChoose(null, { ...mods, query: q });
      return;
    }
    const it = items[i];
    if (!it) return;
    done = true;
    finish();
    opts.onChoose(it.value, { ...mods, query: q });
  }

  input.addEventListener('input', render);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown' || (event.key === 'n' && event.ctrlKey)) {
      event.preventDefault();
      if (items.length) setActive((active + 1) % items.length, true);
    } else if (event.key === 'ArrowUp' || (event.key === 'p' && event.ctrlKey)) {
      event.preventDefault();
      if (items.length) setActive((active - 1 + items.length) % items.length, true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(active, { newTab: event.ctrlKey || event.metaKey, create: event.shiftKey });
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      finish();
    }
  });
  dialog.addEventListener('keydown', (event) => event.stopPropagation());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) finish();
  });
  dialog.addEventListener('close', finish);
  opts.host.append(dialog);
  dialog.showModal();
  input.value = opts.query || '';
  render();
  input.focus();
  input.select();
  return { close: finish };
}
