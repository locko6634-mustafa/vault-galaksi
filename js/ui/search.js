// Sayfa başlığı, yol ve fikir başlıklarında Türkçe duyarlı arama.
import { fold } from './format.js';

export function createSearchIndex(model) {
  const entries = model.pages.map((page) => ({
    page,
    title: fold(page.title),
    path: fold(page.path || page.id),
    ideas: (Array.isArray(page.ideas) ? page.ideas : []).map((idea) => fold(idea && idea.title)),
  }));

  /** @returns {{ page: object, ideaIndex: number|null, score: number }[]} */
  return function search(query, limit = 30) {
    const terms = fold(query).trim().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    const out = [];
    for (const e of entries) {
      let score = 0;
      let ideaIndex = null;
      let ok = true;
      for (const term of terms) {
        if (e.title.includes(term)) {
          score += e.title.startsWith(term) ? 6 : 4;
        } else if (e.path.includes(term)) {
          score += 2;
        } else {
          const idx = e.ideas.findIndex((t) => t.includes(term));
          if (idx === -1) {
            ok = false;
            break;
          }
          score += 1;
          if (ideaIndex === null) ideaIndex = idx;
        }
      }
      if (ok) out.push({ page: e.page, ideaIndex, score });
    }
    out.sort((a, b) => b.score - a.score || String(b.page.updated).localeCompare(String(a.page.updated)));
    return out.slice(0, limit);
  };
}
