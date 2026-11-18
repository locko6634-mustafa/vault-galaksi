// Sahnenin DOM katmanı: grup etiketleri, kara delik altındaki "Ana Sayfa" hapı, yıldız tooltip'i.

const CSS = `
.gx-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; outline: none;
  opacity: 0; transition: opacity 2.4s cubic-bezier(.3,.6,.2,1); touch-action: none; }
.gx-canvas.gx-in { opacity: 1; }
.gx-layer { position: absolute; inset: 0; pointer-events: none; overflow: hidden;
  font-family: "Inter Variable", Inter, system-ui, sans-serif; -webkit-font-smoothing: antialiased;
  opacity: 0; transition: opacity 1.6s ease 0.9s; }
.gx-layer.gx-in { opacity: 1; }
.gx-label { position: absolute; left: 0; top: 0; pointer-events: auto; cursor: pointer; text-align: center;
  white-space: nowrap; user-select: none; transition: opacity .45s ease; will-change: transform; opacity: var(--gx-o, 1);
  text-shadow: 0 0 6px rgba(0,0,0,.85), 0 0 2px rgba(0,0,0,.9); padding: 2px 4px; }
.gx-label .gx-name { display: block; color: rgba(255,255,255,.94); font-size: 12px; font-weight: 600;
  line-height: 14px; letter-spacing: -0.005em; }
.gx-label .gx-count { display: block; color: rgba(190,190,190,.62); font-size: 10px; font-weight: 400;
  line-height: 13px; margin-top: 1px; }
.gx-label:hover .gx-name { color: #fff; }
.gx-hidden { opacity: 0 !important; pointer-events: none !important; }
.gx-home { position: absolute; left: 0; top: 0; pointer-events: auto; cursor: pointer; user-select: none;
  padding: 4px 10px; border-radius: 999px; background: rgba(38,38,40,.82); color: rgba(225,225,225,.9);
  font-size: 11px; font-weight: 500; line-height: 14px; border: 1px solid rgba(255,255,255,.06);
  white-space: nowrap; transition: opacity .45s ease, background .2s ease; will-change: transform; opacity: var(--gx-o, 1); }
.gx-home:hover { background: rgba(58,58,60,.9); color: #fff; }
.gx-tip { position: absolute; left: 0; top: 0; pointer-events: none; padding: 5px 10px; border-radius: 8px;
  background: rgba(28,28,30,.88); color: rgba(240,240,240,.95); font-size: 11.5px; font-weight: 500;
  line-height: 15px; border: 1px solid rgba(255,255,255,.07); white-space: nowrap; max-width: 360px;
  overflow: hidden; text-overflow: ellipsis; opacity: 0; transition: opacity .15s ease; }
.gx-tip.gx-on { opacity: 1; }
`;

export function injectStyle() {
  if (document.getElementById('gx-style')) return;
  const s = document.createElement('style');
  s.id = 'gx-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export function createLabels(container, groups, handlers) {
  const layer = document.createElement('div');
  layer.className = 'gx-layer';
  container.appendChild(layer);
  const fmt = new Intl.NumberFormat('tr-TR');
  const items = groups.map((g) => {
    const el = document.createElement('div');
    el.className = 'gx-label';
    const name = document.createElement('span');
    name.className = 'gx-name';
    name.textContent = g.label;
    const cnt = document.createElement('span');
    cnt.className = 'gx-count';
    cnt.textContent = `${fmt.format(g.ideas)} fikir`;
    el.append(name, cnt);
    el.addEventListener('click', (e) => { e.stopPropagation(); handlers.onGroup(g.key); });
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    layer.appendChild(el);
    return { el, g };
  });
  const home = document.createElement('div');
  home.className = 'gx-home';
  home.textContent = 'Ana Sayfa';
  home.addEventListener('click', (e) => { e.stopPropagation(); handlers.onHome(); });
  home.addEventListener('pointerdown', (e) => e.stopPropagation());
  layer.appendChild(home);
  const tip = document.createElement('div');
  tip.className = 'gx-tip';
  layer.appendChild(tip);

  return {
    layer, items, home, tip,
    show() { layer.classList.add('gx-in'); },
    setPos(el, x, y, visible, opacity = 1) {
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
      el.style.visibility = visible ? 'visible' : 'hidden';
      const o = opacity.toFixed(2);
      if (el._gxO !== o) { el._gxO = o; el.style.setProperty('--gx-o', o); }
    },
    setHidden(hidden) {
      for (const it of items) it.el.classList.toggle('gx-hidden', hidden);
      home.classList.toggle('gx-hidden', hidden);
    },
    showTip(text, x, y, w) {
      tip.textContent = text;
      const tw = tip.offsetWidth || 120;
      let tx = x + 14, ty = y - 30;
      if (tx + tw > w - 8) tx = x - tw - 14;
      if (ty < 6) ty = y + 16;
      tip.style.transform = `translate(${tx}px, ${ty}px)`;
      tip.classList.add('gx-on');
    },
    hideTip() { tip.classList.remove('gx-on'); },
    dispose() { layer.remove(); },
  };
}
