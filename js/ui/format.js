// Türkçe biçimlendirme ve arama yardımcıları.

const MONTHS = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];

/** "2026-11-20" → Date (yerel gece yarısı) ya da null */
export function parseDay(value) {
  if (typeof value !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "20 Kas" */
export function dayShort(value) {
  const d = value instanceof Date ? value : parseDay(value);
  return d ? `${d.getDate()} ${MONTHS[d.getMonth()]}` : '';
}

/** "18 Kas 2026" */
export function dayLong(value) {
  const d = value instanceof Date ? value : parseDay(value) || new Date(value);
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

/** Saate göre selam */
export function greeting(name, now = new Date()) {
  const hour = now.getHours();
  let text = 'İyi geceler';
  if (hour >= 5 && hour < 11) text = 'Günaydın';
  else if (hour >= 11 && hour < 17) text = 'İyi günler';
  else if (hour >= 17 && hour < 22) text = 'İyi akşamlar';
  return name ? `${text}, ${name}.` : `${text}.`;
}

const nf = new Intl.NumberFormat('tr-TR');
const nf1 = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 1 });

export const num = (value) => nf.format(Number(value) || 0);
export const num1 = (value) => nf1.format(Number(value) || 0);

/** Türkçe duyarlı katlama: küçük harf (tr) + aksan/ş/ğ/ı katlama */
export function fold(value) {
  return String(value || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ı/g, 'i')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
}

/** obsidian://open?vault=…&file=… (yol .md'siz) */
export function obsidianUrl(vault, path) {
  const file = String(path || '').replace(/\.md$/i, '');
  return `obsidian://open?vault=${encodeURIComponent(vault || 'Vault')}&file=${encodeURIComponent(file)}`;
}

/** Tarih farkı (gün) — a ve b YYYY-MM-DD */
export function daysBetween(a, b) {
  const da = parseDay(a);
  const db = parseDay(b);
  if (!da || !db) return Infinity;
  return Math.round((db - da) / 86400000);
}
