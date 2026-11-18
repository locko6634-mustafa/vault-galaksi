// Kütüphanesiz küçük grafikler (div tabanlı).
import { h } from './dom.js';
import { dayShort, num } from './format.js';

const nums = (values) => (Array.isArray(values) ? values.map((v) => Math.max(0, Number(v) || 0)) : []);

/** Kartın sağ altındaki mini çubuk grafik */
export function spark(values) {
  const list = nums(values);
  const max = Math.max(1, ...list);
  return h('div', { class: 'spark', attrs: { 'aria-hidden': 'true' } }, list.map((v) => {
    const ratio = v / max;
    const bar = h('span', { class: ratio < 0.15 ? 'spark__bar is-low' : 'spark__bar' });
    bar.style.height = `${Math.max(2, ratio * 100)}%`;
    return bar;
  }));
}

/** "Güncellenen sayfalar": gün başına dikey çubuklar, y ekseni 0/orta/maks, x'te 3 tarih */
export function dailyBars(days) {
  const list = (Array.isArray(days) ? days : []).filter((d) => d && d.date);
  const counts = list.map((d) => Math.max(0, Number(d.count) || 0));
  const max = Math.max(1, ...counts);
  const mid = Math.round(max / 2);

  const yAxis = h('div', { class: 'vchart__y', attrs: { 'aria-hidden': 'true' } });
  const plot = h('div', { class: 'vchart__plot' });
  for (const [value, pos] of [[max, 0], [mid, 1 - mid / max], [0, 1]]) {
    const label = h('span', { text: num(value) });
    label.style.top = `${pos * 100}%`;
    yAxis.append(label);
    const line = h('span', { class: 'vchart__grid' });
    line.style.top = `${pos * 100}%`;
    plot.append(line);
  }

  list.forEach((d, i) => {
    const count = counts[i];
    const col = h('span', {
      class: count ? 'vchart__bar' : 'vchart__bar is-zero',
      attrs: { title: `${dayShort(d.date)} · ${num(count)} sayfa` },
    }, [h('i')]);
    col.firstChild.style.height = `${(count / max) * 100}%`;
    plot.append(col);
  });

  const xLabels = list.length
    ? [list[0], list[Math.floor((list.length - 1) / 2)], list[list.length - 1]].map((d) => h('span', { text: dayShort(d.date) }))
    : [];

  const total = counts.reduce((a, b) => a + b, 0);
  return h('div', {
    class: 'vchart',
    attrs: { role: 'img', 'aria-label': `Son ${list.length} günde toplam ${num(total)} sayfa güncellemesi; en yüksek gün ${num(max)}` },
  }, [yAxis, plot, h('div', { class: 'vchart__x', attrs: { 'aria-hidden': 'true' } }, xLabels)]);
}

/**
 * Yatay çubuk listesi
 * @param {{ name: string, value: number, onClick: Function, tip?: [string, string] }[]} rows
 * @param {string} color CSS rengi
 * @param {HTMLElement} panel ipucunun konumlanacağı panel
 */
export function hbars(rows, color, panel) {
  const max = Math.max(1, ...rows.map((r) => Number(r.value) || 0));
  const tip = h('div', { class: 'tip', attrs: { hidden: true, 'aria-hidden': 'true' } }, [
    h('span', { class: 'tip__title' }),
    h('span', { class: 'tip__sub' }),
  ]);

  const showTip = (btn, row) => {
    if (!row.tip) return;
    tip.firstChild.textContent = row.tip[0];
    tip.lastChild.textContent = row.tip[1];
    tip.hidden = false;
    const pr = panel.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    // Ekran koordinatı → panelin kendi px'i (pano zoom'luyken oran 1 değildir)
    const k = panel.offsetHeight ? pr.height / panel.offsetHeight : 1;
    tip.style.top = `${(br.top - pr.top) / (k || 1) - tip.offsetHeight + 6}px`;
  };
  const hideTip = () => {
    tip.hidden = true;
  };

  const list = h('ul', { class: 'hbars' }, rows.map((row) => {
    const fill = h('span', { class: 'hbar__fill' });
    fill.style.width = `${((Number(row.value) || 0) / max) * 100}%`;
    fill.style.setProperty('--bar', color);
    const btn = h('button', {
      class: 'hbar',
      attrs: { type: 'button', 'aria-label': row.label || `${row.name}: ${num(row.value)}` },
      on: {
        click: () => row.onClick(),
        mouseenter: () => showTip(btn, row),
        mouseleave: hideTip,
        focus: () => showTip(btn, row),
        blur: hideTip,
      },
    }, [
      h('span', { class: 'hbar__top' }, [
        h('span', { class: 'hbar__name', text: row.name }),
        h('span', { class: 'hbar__val', text: num(row.value) }),
      ]),
      h('span', { class: 'hbar__track' }, [fill]),
    ]);
    return h('li', {}, [btn]);
  }));

  panel.append(tip);
  return list;
}
