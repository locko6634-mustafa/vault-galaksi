// Komut kaydı ve kısayol eşleme. Tuş yazımı: "Ctrl+Shift+F" ya da CodeMirror biçimi "Mod-Shift-f".

const ALIAS = { left: 'arrowleft', right: 'arrowright', up: 'arrowup', down: 'arrowdown', esc: 'escape', del: 'delete', space: ' ' };

export function parseKeys(spec) {
  if (!spec) return null;
  const parts = String(spec).split(/[+-](?=.)/);
  const out = { ctrl: false, shift: false, alt: false, key: '' };
  for (const raw of parts) {
    const p = raw.toLowerCase();
    if (p === 'ctrl' || p === 'mod' || p === 'cmd' || p === 'meta' || p === 'control') out.ctrl = true;
    else if (p === 'shift') out.shift = true;
    else if (p === 'alt' || p === 'option') out.alt = true;
    else out.key = ALIAS[p] || p;
  }
  return out.key ? out : null;
}

export function matches(binding, event) {
  if (!binding) return false;
  if (binding.ctrl !== (event.ctrlKey || event.metaKey)) return false;
  if (binding.shift !== event.shiftKey) return false;
  if (binding.alt !== event.altKey) return false;
  const key = (event.key || '').toLowerCase();
  if (key === binding.key) return true;
  // Klavye düzeninden bağımsız harf/rakam (Türkçe Q/F klavye, Shift ile değişen karakterler)
  const code = event.code || '';
  if (/^key[a-z]$/i.test(code) && code.slice(3).toLowerCase() === binding.key) return true;
  if (/^digit\d$/i.test(code) && code.slice(5) === binding.key) return true;
  if (binding.key === ',' && code === 'Comma') return true;
  return false;
}

/** Kısayolu insan okunur biçime çevirir: "Ctrl+Shift+F" */
export function keyLabel(spec) {
  const b = parseKeys(spec);
  if (!b) return '';
  const names = { arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', escape: 'Esc', enter: 'Enter', ' ': 'Boşluk', delete: 'Delete' };
  const key = names[b.key] || (b.key.length === 1 ? b.key.toLocaleUpperCase('tr-TR') : b.key[0].toUpperCase() + b.key.slice(1));
  return [b.ctrl && 'Ctrl', b.alt && 'Alt', b.shift && 'Shift', key].filter(Boolean).join('+');
}

export function createCommandRegistry() {
  /** @type {Map<string, { id:string, title:string, keys?:string, run:Function, when?:Function, binding:any, hidden?:boolean }>} */
  const commands = new Map();

  return {
    register(cmd) {
      if (!cmd || !cmd.id || typeof cmd.run !== 'function') return () => {};
      const entry = { ...cmd, binding: parseKeys(cmd.keys) };
      commands.set(cmd.id, entry);
      return () => {
        if (commands.get(cmd.id) === entry) commands.delete(cmd.id);
      };
    },
    run(id, ...args) {
      const c = commands.get(id);
      if (!c) return false;
      if (c.when && !c.when()) return false;
      Promise.resolve()
        .then(() => c.run(...args))
        .catch((err) => console.error(`Komut başarısız (${id}):`, err));
      return true;
    },
    list() {
      return [...commands.values()].filter((c) => !c.hidden && (!c.when || c.when()));
    },
    /** Kısayolu eşleşen komutu çalıştırır; eşleşirse true. */
    handleKey(event) {
      for (const c of commands.values()) {
        if (c.binding && matches(c.binding, event) && (!c.when || c.when())) {
          event.preventDefault();
          event.stopPropagation();
          this.run(c.id);
          return true;
        }
      }
      return false;
    },
    get: (id) => commands.get(id),
  };
}
