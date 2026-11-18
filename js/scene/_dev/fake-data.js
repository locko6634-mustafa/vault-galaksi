// Geliştirme için sahte v2 verisi (10 grup, ~170 sayfa, ~800 fikir, ~600 bağlantı).
import { rng } from '../layout.js';

const GROUPS = [
  ['kavram', 'Kavramlar', 26, [4, 9]], ['bilgi', 'Bilgi', 18, [5, 11]], ['proje', 'Projeler', 9, [4, 8]],
  ['gorev', 'Görevler', 8, [3, 6]], ['gunluk', 'Günlük', 10, [2, 6]], ['kayit', 'Kayıtlar', 75, [1, 2]],
  ['baglanti', 'Bağlantılar', 7, [3, 6]], ['kernel', 'Kernel', 5, [3, 7]], ['firsat', 'Fırsatlar', 4, [2, 5]],
  ['kok', 'Kök', 6, [1, 4]],
];
const WORDS = ['Randevu paneli', 'Kara delik', 'Oturum kartı', 'Fikir haritası', 'Vize sonuçları', 'Bağlam',
  'Kaynak bağlantısı', 'Görev akışı', 'Haftalık özet', 'Araştırılan fikirler', 'Mimari karar', 'Dağıtım',
  'Güvenlik denetimi', 'Hafıza hijyeni', 'Ölçüm', 'Yol haritası', 'Öğrenim notu', 'Sözleşme'];

export function makeFakeData() {
  const r = rng('fake-v2');
  const pages = [];
  const groups = [];
  for (const [key, label, n, [lo, hi]] of GROUPS) {
    let ideas = 0;
    for (let i = 0; i < n; i++) {
      const k = lo + Math.floor(r() * (hi - lo + 1));
      const title = `${WORDS[Math.floor(r() * WORDS.length)]} ${i + 1}`;
      const page = { id: `${key}/sayfa-${i + 1}`, title, group: key, path: `${key}/sayfa-${i + 1}.md`,
        created: '2026-11-01', updated: '2026-11-18', excerpt: title, degree: 0, ideas: [] };
      for (let j = 0; j < k; j++) page.ideas.push({ title: j === 0 ? title : `${WORDS[Math.floor(r() * WORDS.length)]} · ${j}`, excerpt: '' });
      ideas += k;
      pages.push(page);
    }
    groups.push({ key, label, pages: n, ideas });
  }
  groups.sort((a, b) => b.ideas - a.ideas);
  const links = []; const seen = new Set();
  while (links.length < 600) {
    const a = pages[Math.floor(r() * pages.length)];
    let b;
    if (r() < 0.6) { const same = pages.filter((p) => p.group === a.group); b = same[Math.floor(r() * same.length)]; }
    else b = pages[Math.floor(r() * pages.length)];
    if (a === b) continue;
    const k = a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
    if (seen.has(k)) continue;
    seen.add(k); links.push({ source: a.id, target: b.id }); a.degree++; b.degree++;
  }
  return { version: 2, generated: '2026-11-18T15:36:00+00:00', vault: 'Vault', user: 'Mustafa', groups, pages, links };
}
