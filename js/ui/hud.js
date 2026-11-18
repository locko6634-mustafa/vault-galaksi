// Sol üst başlık + fps, üst haplar, geri hapı ve alt araç çubuğu (kare 03, 06).
import { h } from './dom.js';
import { icon } from './icons.js';

/**
 * @param {HTMLElement} root
 * @param {{ user: string, onHome: Function, onPages: Function, onBack: Function,
 *   onNotes?: Function, onZoomOut: Function, onZoomIn: Function, onReset: Function, onTogglePause: Function, onFullscreen: Function }} opts
 */
export function createHud(root, opts) {
  const fpsText = h('span', { text: '– fps' });
  const brand = h('header', { class: 'brand' }, [
    h('h1', { class: 'brand__title', text: 'İkinci Beyin' }),
    h('p', { class: 'brand__meta' }, [
      h('span', { text: opts.user || '' }),
      opts.user ? h('span', { class: 'brand__dot', text: '·', attrs: { 'aria-hidden': 'true' } }) : null,
      fpsText,
    ]),
  ]);

  const backLabel = h('span');
  const back = h('button', {
    class: 'pill pill--back',
    attrs: { type: 'button', hidden: true },
    on: { click: () => opts.onBack() },
  }, [icon('back', 1.6), backLabel]);

  const homeBtn = h('button', {
    class: 'pill pill--home',
    text: 'Ana Sayfa',
    attrs: { type: 'button', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' },
    on: { click: () => opts.onHome() },
  });

  const pagesBtn = h('button', {
    class: 'pill pill--pages',
    text: 'Sayfalar',
    attrs: { type: 'button', 'aria-controls': 'drawer', 'aria-expanded': 'false' },
    on: { click: () => opts.onPages() },
  });

  const notesBtn = h('button', {
    class: 'pill pill--notes',
    text: 'Notlar',
    attrs: { type: 'button', title: 'Not çalışma alanı (Ctrl+O)', 'aria-keyshortcuts': 'Control+O' },
    on: { click: () => opts.onNotes?.() },
  });

  const tool = (name, label, onClick, extra = {}) =>
    h('button', {
      class: 'toolbar__btn',
      attrs: { type: 'button', 'aria-label': label, title: label, ...extra },
      on: { click: onClick },
    }, [icon(name, 1.7)]);

  const pauseBtn = tool('pause', 'Duraklat', () => opts.onTogglePause(), { 'aria-pressed': 'false' });
  const bgBtn = tool('bg', 'Odak dışındayken durur', () => opts.onToggleBackground?.(), { 'aria-pressed': 'false' });
  const fullBtn = tool('fullscreen', 'Tam ekran', () => opts.onFullscreen(), { 'aria-pressed': 'false' });

  const toolbar = h('nav', { class: 'toolbar', attrs: { 'aria-label': 'Görünüm denetimleri' } }, [
    tool('minus', 'Uzaklaş', () => opts.onZoomOut()),
    tool('plus', 'Yakınlaş', () => opts.onZoomIn()),
    tool('reset', 'Görünümü sıfırla', () => opts.onReset()),
    pauseBtn,
    bgBtn,
    fullBtn,
  ]);

  root.append(brand, back, homeBtn, h('div', { class: 'hud-right' }, [notesBtn, pagesBtn]), toolbar);

  return {
    setFps(fps) {
      // Sahne durunca 0/null gelir: son değer asılı kalmaz
      fpsText.textContent = Number.isFinite(fps) && fps > 0 ? `${Math.round(fps)} fps` : '– fps';
    },
    /** label: grup adı ya da null */
    setGroup(label) {
      const on = Boolean(label);
      back.hidden = !on;
      brand.hidden = on;
      backLabel.textContent = on ? label : '';
      back.setAttribute('aria-label', on ? `Genel görünüme dön (${label})` : '');
    },
    setPaused(paused) {
      pauseBtn.replaceChildren(icon(paused ? 'play' : 'pause', 1.7));
      const label = paused ? 'Sürdür' : 'Duraklat';
      pauseBtn.setAttribute('aria-label', label);
      pauseBtn.title = label;
      pauseBtn.setAttribute('aria-pressed', String(paused));
    },
    setBackground(on) {
      const label = on ? 'Odak dışındayken de çalışıyor (kapat)' : 'Odak dışındayken durur (arka planda çalıştır)';
      bgBtn.setAttribute('aria-label', label);
      bgBtn.title = label;
      bgBtn.setAttribute('aria-pressed', String(on));
    },
    setFullscreen(on) {
      const label = on ? 'Tam ekrandan çık' : 'Tam ekran';
      fullBtn.setAttribute('aria-label', label);
      fullBtn.title = label;
      fullBtn.setAttribute('aria-pressed', String(on));
    },
    setExpanded(which, on) {
      (which === 'home' ? homeBtn : pagesBtn).setAttribute('aria-expanded', String(on));
    },
    focusHome() {
      homeBtn.focus();
    },
  };
}
