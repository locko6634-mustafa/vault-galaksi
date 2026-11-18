// Yerel <dialog> tabanlı onay / ad sorma / seçim pencereleri ve kısa bildirimler.
import { h } from '../../ui/dom.js';

let host = document.body;
let toastHost = null;

/** Pencerelerin ekleneceği kök (çalışma alanı). */
export function setDialogHost(el) {
  host = el;
}

/**
 * Genel modal pencere. buttons: [{ label, value, kind: 'primary'|'danger'|'ghost' }]
 * Esc / dışa tıklama → null.
 * @returns {Promise<any>}
 */
export function modal({ title, message, body, buttons = [], className = '', initialFocus, onOpen }) {
  return new Promise((resolve) => {
    const dialog = h('dialog', { class: `nw-dialog ${className}`.trim(), attrs: { 'aria-labelledby': 'nw-dialog-title' } });
    const form = h('form', { class: 'nw-dialog__form', attrs: { method: 'dialog' } });
    form.append(h('h2', { class: 'nw-dialog__title', text: title, attrs: { id: 'nw-dialog-title' } }));
    if (message) form.append(h('p', { class: 'nw-dialog__msg', text: message }));
    if (body) form.append(body);
    const row = h('div', { class: 'nw-dialog__actions' });
    let result = null;
    let settled = false;
    // 'close' olayını beklemeden bitir (olay gecikse de söz yerine gelir)
    const finish = () => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      dialog.remove();
      resolve(result);
    };
    const btnEls = buttons.map((b) => {
      const el = h('button', {
        class: `nw-btn nw-btn--${b.kind || 'ghost'}`,
        text: b.label,
        attrs: { type: b.submit ? 'submit' : 'button', value: '' },
        on: {
          click: (event) => {
            if (b.submit) return;
            event.preventDefault();
            result = typeof b.value === 'function' ? b.value() : b.value;
            finish();
          },
        },
      });
      el.__value = b.value;
      return el;
    });
    row.append(...btnEls);
    form.append(row);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const primary = buttons.find((b) => b.submit);
      if (!primary) return;
      result = typeof primary.value === 'function' ? primary.value() : primary.value;
      if (result === undefined) {
        result = null;
        return; // doğrulama başarısız
      }
      finish();
    });
    dialog.append(form);
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') event.stopPropagation();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) finish();
    });
    dialog.addEventListener('close', finish);
    host.append(dialog);
    dialog.showModal();
    onOpen?.(dialog);
    const focusEl = initialFocus || btnEls.find((b, i) => buttons[i].kind === 'primary' || buttons[i].kind === 'danger') || btnEls[0];
    focusEl?.focus();
  });
}

/** Onay: true/false */
export async function confirmDialog({ title, message, okText = 'Tamam', cancelText = 'Vazgeç', danger = false, body }) {
  const res = await modal({
    title,
    message,
    body,
    buttons: [
      { label: cancelText, value: false },
      { label: okText, value: true, kind: danger ? 'danger' : 'primary' },
    ],
  });
  return res === true;
}

/** Ad sorma: dizge ya da null */
export async function promptDialog({ title, label, value = '', okText = 'Tamam', validate, selectStem = true }) {
  const input = h('input', {
    class: 'nw-input',
    attrs: { type: 'text', value, 'aria-label': label || title, spellcheck: 'false', autocomplete: 'off' },
  });
  const err = h('p', { class: 'nw-dialog__err', attrs: { role: 'alert' } });
  const body = h('label', { class: 'nw-field' }, [label ? h('span', { class: 'nw-field__label', text: label }) : null, input, err]);
  const res = await modal({
    title,
    body,
    initialFocus: input,
    buttons: [
      { label: 'Vazgeç', value: null },
      {
        label: okText,
        kind: 'primary',
        submit: true,
        value: () => {
          const v = input.value.trim();
          const problem = !v ? 'Ad boş olamaz.' : validate?.(v);
          if (problem) {
            err.textContent = problem;
            input.focus();
            return undefined;
          }
          return v;
        },
      },
    ],
    onOpen: () => {
      input.value = value;
      const dot = selectStem ? value.lastIndexOf('.') : -1;
      input.setSelectionRange(0, dot > 0 ? dot : value.length);
    },
  });
  return typeof res === 'string' ? res : null;
}

/** Kısa bildirim (aria-live). */
export function toast(text, { kind = 'info', ms = 3200 } = {}) {
  if (!toastHost || !toastHost.isConnected) {
    toastHost = h('div', { class: 'nw-toasts', attrs: { role: 'status', 'aria-live': 'polite' } });
    host.append(toastHost);
  }
  const el = h('div', { class: `nw-toast nw-toast--${kind}`, text });
  toastHost.append(el);
  setTimeout(() => el.remove(), ms);
}
