// Sağ tık / bağlam menüsü: fare, bağlam menüsü tuşu ve Shift+F10 ile açılır; oklarla gezilir.
import { h } from '../../ui/dom.js';

let current = null;

export function closeMenu() {
  if (!current) return;
  const { el, restore, cleanup } = current;
  current = null;
  cleanup();
  el.remove();
  restore?.focus?.({ preventScroll: true });
}

/**
 * @param {{ x:number, y:number }} at
 * @param {Array<{ label:string, run?:Function, disabled?:boolean, danger?:boolean, hint?:string } | '-'>} items
 * @param {{ host?: HTMLElement, restore?: HTMLElement }} [opts]
 */
export function openMenu(at, items, opts = {}) {
  closeMenu();
  const host = opts.host || document.body;
  const el = h('div', { class: 'nw-menu', attrs: { role: 'menu', tabindex: '-1' } });
  const buttons = [];
  for (const item of items) {
    if (item === '-') {
      el.append(h('div', { class: 'nw-menu__sep', attrs: { role: 'separator' } }));
      continue;
    }
    const btn = h('button', {
      class: item.danger ? 'nw-menu__item is-danger' : 'nw-menu__item',
      attrs: { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-disabled': item.disabled ? 'true' : false },
      on: {
        click: () => {
          if (item.disabled) return;
          closeMenu();
          item.run?.();
        },
      },
    }, [h('span', { text: item.label }), item.hint ? h('span', { class: 'nw-menu__hint', text: item.hint }) : null]);
    buttons.push(btn);
    el.append(btn);
  }
  host.append(el);
  const rect = el.getBoundingClientRect();
  const x = Math.min(at.x, window.innerWidth - rect.width - 8);
  const y = Math.min(at.y, window.innerHeight - rect.height - 8);
  el.style.left = `${Math.max(8, x)}px`;
  el.style.top = `${Math.max(8, y)}px`;

  let index = buttons.findIndex((b) => b.getAttribute('aria-disabled') !== 'true');
  const focusAt = (i) => {
    index = (i + buttons.length) % buttons.length;
    buttons[index]?.focus();
  };
  focusAt(Math.max(0, index));

  const onKey = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusAt(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusAt(buttons.length - 1);
    } else if (event.key === 'Escape' || event.key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
    }
  };
  const onDown = (event) => {
    if (!el.contains(event.target)) closeMenu();
  };
  el.addEventListener('keydown', onKey);
  document.addEventListener('pointerdown', onDown, true);
  window.addEventListener('blur', closeMenu);
  window.addEventListener('resize', closeMenu);
  current = {
    el,
    restore: opts.restore || document.activeElement,
    cleanup() {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', closeMenu);
      window.removeEventListener('resize', closeMenu);
    },
  };
}

/** contextmenu olayından konum: klavyeyle açıldıysa öğenin köşesi. */
export function menuPoint(event, el) {
  if (event && (event.clientX || event.clientY) && event.button !== -1) return { x: event.clientX, y: event.clientY };
  const r = el.getBoundingClientRect();
  return { x: r.left + 24, y: r.bottom - 4 };
}
