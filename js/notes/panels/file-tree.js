// Dosya gezgini: tembel açılan klasör ağacı, artımlı güncelleme, sürükle-bırak taşıma,
// satır içi yeniden adlandırma ve tam klavye erişimi (oklar, Enter, F2, Delete, bağlam menüsü tuşu).
import { h } from '../../ui/dom.js';
import { icon } from '../shell/icons.js';
import { openMenu, menuPoint } from '../shell/menu.js';
import { compareEntries } from '../core/vault-index.js';
import { dirname, isMd, noteName } from '../core/util.js';

const DRAG_TYPE = 'application/x-ikinci-beyin-path';

/**
 * @param {HTMLElement} container
 * @param {object} ws çalışma alanı denetleyicisi
 */
export function createFileTree(container, ws) {
  const { index } = ws;
  const nodes = new Map(); // path → { li, row, label, ul|null }
  const expanded = new Set(ws.session.expanded || []);
  let activePath = null;
  let focusPath = null;
  let selectedDir = '';

  const tree = h('ul', { class: 'ft scroll-thin', attrs: { role: 'tree', 'aria-label': 'Dosyalar' } });
  const newNoteBtn = h('button', {
    class: 'nw-icon-btn', attrs: { type: 'button', 'aria-label': 'Yeni not', title: 'Yeni not (Ctrl+N)' },
    on: { click: () => ws.newNote(targetDir()) },
  }, [icon('newNote')]);
  const newFolderBtn = h('button', {
    class: 'nw-icon-btn', attrs: { type: 'button', 'aria-label': 'Yeni klasör', title: 'Yeni klasör' },
    on: { click: () => ws.newFolder(targetDir()) },
  }, [icon('newFolder')]);
  const collapseBtn = h('button', {
    class: 'nw-icon-btn', attrs: { type: 'button', 'aria-label': 'Tümünü daralt', title: 'Tümünü daralt' },
    on: { click: () => collapseAll() },
  }, [icon('outline')]);
  const el = h('section', { class: 'nw-panel ft-panel', attrs: { 'aria-label': 'Dosyalar' } }, [
    h('div', { class: 'nw-panel__head' }, [h('h2', { class: 'nw-panel__title', text: 'Dosyalar' }), h('div', { class: 'nw-panel__tools' }, [newNoteBtn, newFolderBtn, collapseBtn])]),
    tree,
  ]);
  container.append(el);

  const targetDir = () => {
    if (selectedDir && index.isDir(selectedDir)) return selectedDir;
    return '';
  };
  const dirReadOnly = (p) => index.isReadOnly(`${p}/x.md`);
  const entryReadOnly = (e) => (e.type === 'dir' ? dirReadOnly(e.path) : index.isReadOnly(e.path));
  /** Kendisi yazılabilir ama içinde salt okunur öğe bulunan klasör (ör. knowledge → v3). */
  const hasReadOnlyInside = (p) => index.isDir(p) && index.readOnlyInside(p).length > 0;
  const persistExpanded = () => ws.saveSession({ expanded: [...expanded] });

  // --- Düğüm kurulumu -------------------------------------------------------
  function makeNode(entry, depth) {
    const isDir = entry.type === 'dir';
    const ro = entryReadOnly(entry);
    const label = h('span', { class: 'ft-row__name', text: isDir || !isMd(entry.path) ? entry.name : noteName(entry.path) });
    const row = h('div', {
      class: `ft-row${isDir ? ' is-dir' : ''}${ro ? ' is-ro' : ''}`,
      attrs: { draggable: ro ? 'false' : 'true', 'data-path': entry.path },
    }, [
      isDir ? h('span', { class: 'ft-row__chev' }, [icon('chevron', 1.6)]) : h('span', { class: 'ft-row__chev' }),
      label,
      !isDir && !isMd(entry.path) ? h('span', { class: 'ft-row__ext', text: entry.ext || '' }) : null,
      ro ? h('span', { class: 'ft-row__lock', attrs: { title: 'Salt okunur', 'aria-hidden': 'true' } }, [icon('lock', 1.4)]) : null,
    ]);
    row.style.setProperty('--depth', String(depth));
    const li = h('li', {
      class: 'ft-item',
      attrs: {
        role: 'treeitem',
        tabindex: '-1',
        'aria-label': `${isDir ? 'Klasör' : 'Not'}: ${label.textContent}${ro ? ', salt okunur' : ''}`,
        'aria-expanded': isDir ? 'false' : false,
        'data-path': entry.path,
      },
    }, [row]);
    const node = { li, row, label, ul: null, entry, depth };
    nodes.set(entry.path, node);
    if (isDir && expanded.has(entry.path)) expand(entry.path, false);
    if (entry.path === activePath) row.classList.add('is-active');
    return node;
  }

  function renderChildren(dir, ul, depth) {
    const frag = document.createDocumentFragment();
    for (const e of index.children(dir)) frag.append(makeNode(e, depth).li);
    ul.replaceChildren(frag);
  }

  function expand(path, save = true) {
    const node = nodes.get(path);
    if (!node || node.entry.type !== 'dir') return;
    expanded.add(path);
    node.li.setAttribute('aria-expanded', 'true');
    if (!node.ul) {
      node.ul = h('ul', { class: 'ft-group', attrs: { role: 'group' } });
      node.li.append(node.ul);
      renderChildren(path, node.ul, node.depth + 1);
    }
    node.ul.hidden = false;
    if (save) persistExpanded();
  }

  function collapse(path) {
    const node = nodes.get(path);
    if (!node || !node.ul) return;
    expanded.delete(path);
    node.li.setAttribute('aria-expanded', 'false');
    // Kapalı klasörün içeriği bellekte tutulmaz (hafif kalır)
    dropDescendants(path);
    node.ul.remove();
    node.ul = null;
    persistExpanded();
  }

  function dropDescendants(path) {
    const prefix = `${path}/`;
    for (const p of [...nodes.keys()]) if (p.startsWith(prefix)) nodes.delete(p);
  }

  function collapseAll() {
    for (const p of [...expanded]) {
      const parentOpen = !dirname(p) || expanded.has(dirname(p));
      if (parentOpen) collapse(p);
    }
    expanded.clear();
    persistExpanded();
  }

  function renderRoot() {
    nodes.clear();
    renderChildren('', tree, 0);
    const first = tree.querySelector('.ft-item');
    if (first && !focusPath) first.tabIndex = 0;
  }

  // --- Artımlı güncelleme ---------------------------------------------------
  function insertSorted(ul, li, entry) {
    for (const child of ul.children) {
      const other = nodes.get(child.dataset.path);
      if (other && compareEntries(entry, other.entry) < 0) {
        ul.insertBefore(li, child);
        return;
      }
    }
    ul.append(li);
  }

  /** Salt okunur durumu değişen dosyanın kilidini günceller (izin değişikliği). */
  function refreshLock(path) {
    const node = nodes.get(path);
    if (!node || node.entry.type !== 'file') return;
    const ro = index.isReadOnly(path);
    if (ro === node.row.classList.contains('is-ro')) return;
    node.row.classList.toggle('is-ro', ro);
    node.row.draggable = !ro;
    node.row.querySelector('.ft-row__lock')?.remove();
    if (ro) node.row.append(h('span', { class: 'ft-row__lock', attrs: { title: 'Salt okunur', 'aria-hidden': 'true' } }, [icon('lock', 1.4)]));
  }

  function applyChange({ added, removed, changed = [] }) {
    for (const p of changed) refreshLock(p);
    for (const p of removed) {
      const node = nodes.get(p);
      if (!node) continue;
      node.li.remove();
      nodes.delete(p);
      dropDescendants(p);
      if (expanded.delete(p)) persistExpanded();
    }
    for (const e of added) {
      if (nodes.has(e.path)) continue;
      const parent = dirname(e.path);
      const ul = parent ? nodes.get(parent)?.ul : tree;
      if (!ul) continue; // ebeveyn kapalı: açılınca çizilir
      const depth = parent ? nodes.get(parent).depth + 1 : 0;
      insertSorted(ul, makeNode(e, depth).li, e);
    }
  }

  // --- Görünür sıra ve odak --------------------------------------------------
  const visibleItems = () => [...tree.querySelectorAll('.ft-item')].filter((li) => li.offsetParent !== null);

  function focusItem(li) {
    if (!li) return;
    for (const other of tree.querySelectorAll('.ft-item[tabindex="0"]')) other.tabIndex = -1;
    li.tabIndex = 0;
    li.focus({ preventScroll: false });
    focusPath = li.dataset.path;
    li.scrollIntoView({ block: 'nearest' });
    select(li.dataset.path);
  }

  function select(path) {
    tree.querySelector('.ft-row.is-selected')?.classList.remove('is-selected');
    nodes.get(path)?.row.classList.add('is-selected');
    selectedDir = index.isDir(path) ? path : dirname(path);
  }

  const itemOf = (target) => target.closest?.('.ft-item');

  function activate(path, event) {
    const e = index.entries.get(path);
    if (!e) return;
    if (e.type === 'dir') {
      if (expanded.has(path) && nodes.get(path)?.ul) collapse(path);
      else expand(path);
      return;
    }
    ws.openNote(path, { newTab: Boolean(event && (event.ctrlKey || event.metaKey || event.button === 1)) });
  }

  tree.addEventListener('click', (event) => {
    const li = itemOf(event.target);
    if (!li || event.target.closest('input')) return;
    event.stopPropagation();
    focusItem(li);
    activate(li.dataset.path, event);
  });
  tree.addEventListener('auxclick', (event) => {
    const li = itemOf(event.target);
    if (li && event.button === 1 && !index.isDir(li.dataset.path)) {
      event.preventDefault();
      ws.openNote(li.dataset.path, { newTab: true });
    }
  });

  tree.addEventListener('keydown', (event) => {
    if (event.target.closest('input')) return;
    const li = itemOf(document.activeElement) || visibleItems()[0];
    if (!li) return;
    const path = li.dataset.path;
    const items = visibleItems();
    const i = items.indexOf(li);
    const isDir = index.isDir(path);
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        focusItem(items[Math.min(items.length - 1, i + 1)]);
        break;
      case 'ArrowUp':
        event.preventDefault();
        focusItem(items[Math.max(0, i - 1)]);
        break;
      case 'Home':
        event.preventDefault();
        focusItem(items[0]);
        break;
      case 'End':
        event.preventDefault();
        focusItem(items[items.length - 1]);
        break;
      case 'ArrowRight':
        event.preventDefault();
        if (isDir && !nodes.get(path)?.ul) expand(path);
        else if (isDir) focusItem(nodes.get(path).ul.firstElementChild);
        break;
      case 'ArrowLeft':
        event.preventDefault();
        if (isDir && nodes.get(path)?.ul) collapse(path);
        else if (dirname(path)) focusItem(nodes.get(dirname(path))?.li);
        break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        activate(path, event);
        break;
      case 'F2':
        event.preventDefault();
        startRename(path);
        break;
      case 'Delete':
        event.preventDefault();
        ws.trashPath(path);
        break;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
          // Tür-öncesi arama: harfle başlayan sonraki öğeye atla
          const ch = event.key.toLocaleLowerCase('tr-TR');
          const after = [...items.slice(i + 1), ...items.slice(0, i + 1)];
          const hit = after.find((it) => nodes.get(it.dataset.path)?.label.textContent.toLocaleLowerCase('tr-TR').startsWith(ch));
          if (hit) focusItem(hit);
        }
    }
  });

  tree.addEventListener('focusin', (event) => {
    const li = itemOf(event.target);
    if (li && li.tabIndex !== 0) {
      for (const other of tree.querySelectorAll('.ft-item[tabindex="0"]')) other.tabIndex = -1;
      li.tabIndex = 0;
    }
  });

  // --- Bağlam menüsü --------------------------------------------------------
  function menuFor(path, at) {
    const e = index.entries.get(path);
    const isDir = !path || e?.type === 'dir';
    const ro = path ? (isDir ? dirReadOnly(path) : index.isReadOnly(path)) : false;
    const roSub = Boolean(path) && isDir && !ro && hasReadOnlyInside(path);
    const locked = ro || roSub;
    const lockHint = roSub ? 'salt okunur alt öğe içerir' : '';
    const items = [];
    if (!isDir) {
      items.push({ label: 'Aç', run: () => ws.openNote(path) }, { label: 'Yeni sekmede aç', hint: 'Ctrl+tık', run: () => ws.openNote(path, { newTab: true }) }, '-');
    }
    if (isDir) {
      items.push(
        { label: 'Yeni not', disabled: ro, run: () => ws.newNote(path) },
        { label: 'Yeni klasör', disabled: ro, run: () => ws.newFolder(path) },
        '-',
      );
    }
    if (path) {
      items.push(
        { label: 'Yeniden adlandır', hint: lockHint || 'F2', disabled: locked, run: () => startRename(path) },
        { label: 'Taşı…', hint: lockHint, disabled: locked, run: () => ws.movePrompt(path) },
      );
      if (!isDir) items.push({ label: 'Çoğalt', disabled: ro, run: () => ws.duplicatePath(path) });
      if (!isDir && isMd(path)) {
        items.push({ label: ws.isBookmarked(path) ? 'Yer iminden kaldır' : 'Yer imi ekle', run: () => ws.toggleBookmark(path) });
      }
      items.push(
        '-',
        { label: 'Dosya yöneticisinde göster', run: () => ws.showInFolder(path) },
        { label: 'Yolu kopyala', run: () => ws.copyText(path, 'Yol kopyalandı.') },
        '-',
        { label: 'Sil (çöp kutusuna)', hint: lockHint || 'Delete', danger: true, disabled: locked, run: () => ws.trashPath(path) },
      );
    }
    openMenu(at, items, { host: ws.root });
  }

  tree.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    const li = itemOf(event.target);
    if (li) {
      focusItem(li);
      menuFor(li.dataset.path, menuPoint(event, li.firstElementChild));
    } else {
      menuFor('', { x: event.clientX, y: event.clientY });
    }
  });

  // --- Satır içi yeniden adlandırma -----------------------------------------
  function startRename(path) {
    const node = nodes.get(path);
    if (!node) {
      reveal(path);
      if (!nodes.get(path)) return;
      startRename(path);
      return;
    }
    const e = node.entry;
    if (entryReadOnly(e)) {
      ws.toast('Bu öğe salt okunur.', 'warn');
      return;
    }
    if (hasReadOnlyInside(path)) {
      ws.toast('Bu klasör salt okunur öğeler içeriyor; yeniden adlandırılamaz.', 'warn');
      return;
    }
    const md = e.type === 'file' && isMd(path);
    const current = md ? noteName(path) : e.name;
    const input = h('input', {
      class: 'ft-rename',
      attrs: { type: 'text', value: current, 'aria-label': 'Yeni ad', spellcheck: 'false', autocomplete: 'off' },
    });
    node.row.draggable = false;
    node.label.replaceWith(input);
    let finished = false;
    const finish = async (commit) => {
      if (finished) return;
      finished = true;
      const value = input.value.trim();
      input.replaceWith(node.label);
      node.row.draggable = true;
      if (commit && value && value !== current) {
        const finalName = md ? `${value}.md` : value;
        const ok = await ws.renamePath(path, finalName);
        if (!ok) nodes.get(path)?.li && focusItem(nodes.get(path).li);
      } else {
        focusItem(node.li);
      }
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (event) => event.stopPropagation());
    input.focus();
    input.select();
  }

  // --- Sürükle-bırak taşıma -------------------------------------------------
  let dragFrom = null;
  tree.addEventListener('dragstart', (event) => {
    const li = itemOf(event.target);
    if (!li) return;
    const path = li.dataset.path;
    const e = index.entries.get(path);
    if (!e || entryReadOnly(e) || hasReadOnlyInside(path)) {
      event.preventDefault();
      return;
    }
    dragFrom = path;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData(DRAG_TYPE, path);
    if (e.type === 'file') event.dataTransfer.setData('text/plain', `[[${index.linkTextFor(path, ws.activePath() || '')}]]`);
    li.classList.add('is-dragging');
  });
  tree.addEventListener('dragend', () => {
    tree.querySelector('.is-dragging')?.classList.remove('is-dragging');
    clearDrop();
    dragFrom = null;
  });
  const dropDirFor = (target) => {
    const li = itemOf(target);
    if (!li) return '';
    const p = li.dataset.path;
    return index.isDir(p) ? p : dirname(p);
  };
  const clearDrop = () => {
    tree.querySelectorAll('.is-drop').forEach((x) => x.classList.remove('is-drop'));
    tree.classList.remove('is-drop-root');
  };
  const canDrop = (dir) => dragFrom && dir !== dirname(dragFrom) && dir !== dragFrom && !dir.startsWith(`${dragFrom}/`) && !dirReadOnly(dir || '_');
  tree.addEventListener('dragover', (event) => {
    if (!dragFrom) return;
    const dir = dropDirFor(event.target);
    clearDrop();
    if (!canDrop(dir)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (dir) nodes.get(dir)?.row.classList.add('is-drop');
    else tree.classList.add('is-drop-root');
  });
  tree.addEventListener('dragleave', (event) => {
    if (!tree.contains(event.relatedTarget)) clearDrop();
  });
  tree.addEventListener('drop', (event) => {
    if (!dragFrom) return;
    event.preventDefault();
    const dir = dropDirFor(event.target);
    const from = dragFrom;
    clearDrop();
    dragFrom = null;
    if (canDropFrom(from, dir)) ws.movePath(from, dir);
  });
  const canDropFrom = (from, dir) => dir !== dirname(from) && dir !== from && !dir.startsWith(`${from}/`);

  // --- Dış API ----------------------------------------------------------------
  /** Yolu görünür yapar: ata klasörleri açar, satırı kaydırır. */
  function reveal(path, { focus = false } = {}) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      const dir = parts.slice(0, i).join('/');
      if (!nodes.get(dir)?.ul) expand(dir);
    }
    const node = nodes.get(path);
    if (!node) return;
    node.row.scrollIntoView({ block: 'nearest' });
    if (focus) focusItem(node.li);
    else select(path);
  }

  function setActive(path) {
    if (activePath) nodes.get(activePath)?.row.classList.remove('is-active');
    activePath = path;
    const node = path && nodes.get(path);
    if (node) {
      node.row.classList.add('is-active');
      node.li.setAttribute('aria-current', 'page');
    }
    tree.querySelectorAll('[aria-current="page"]').forEach((x) => {
      if (x.dataset.path !== path) x.removeAttribute('aria-current');
    });
  }

  renderRoot();
  const offChange = index.events.on('change', applyChange);

  return {
    el,
    reveal,
    setActive,
    startRename,
    focus() {
      const li = tree.querySelector('.ft-item[tabindex="0"]') || tree.querySelector('.ft-item');
      li?.focus();
    },
    selectedDir: () => targetDir(),
    destroy() {
      offChange();
      el.remove();
    },
  };
}
