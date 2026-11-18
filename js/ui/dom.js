// Küçük DOM yardımcıları: veri her zaman textContent ile yazılır.

/**
 * @param {string} tag
 * @param {{ class?: string, text?: string|number, attrs?: Record<string, string|number|boolean>, on?: Record<string, EventListener> }} [opts]
 * @param {Array<Node|null|undefined|false>} [children]
 */
export function h(tag, opts = {}, children = []) {
  const node = document.createElement(tag);
  if (opts.class) node.className = opts.class;
  if (opts.text !== undefined && opts.text !== null) node.textContent = String(opts.text);
  if (opts.attrs) {
    for (const [key, value] of Object.entries(opts.attrs)) {
      if (value === false || value === null || value === undefined) continue;
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  if (opts.on) {
    for (const [type, fn] of Object.entries(opts.on)) node.addEventListener(type, fn);
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}

export function clear(node) {
  node.replaceChildren();
  return node;
}

export const prefersReducedMotion = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
