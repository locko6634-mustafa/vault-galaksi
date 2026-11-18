// graph.json için dayanıklı okuma katmanı.

const arr = (value) => (Array.isArray(value) ? value : []);
const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

export function isValidGraph(data) {
  return Boolean(data && typeof data === 'object' && Array.isArray(data.pages) && data.pages.length > 0);
}

export function createModel(data) {
  const pages = arr(data.pages).filter((p) => p && typeof p.id === 'string');
  const groups = arr(data.groups).filter((g) => g && typeof g.key === 'string');
  const pageById = new Map(pages.map((p) => [p.id, p]));
  const groupByKey = new Map(groups.map((g) => [g.key, g]));

  const neighbors = new Map();
  for (const link of arr(data.links)) {
    if (!link || !pageById.has(link.source) || !pageById.has(link.target)) continue;
    if (!neighbors.has(link.source)) neighbors.set(link.source, new Set());
    if (!neighbors.has(link.target)) neighbors.set(link.target, new Set());
    neighbors.get(link.source).add(link.target);
    neighbors.get(link.target).add(link.source);
  }

  const home = obj(data.home);
  const stats = obj(data.stats);
  // Sayımlarla aynı gün: veri yazarının yerel `today` değeri; yoksa YEREL tarih (UTC değil)
  const now = new Date();
  const localToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const today = typeof data.today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data.today) ? data.today : localToday;
  const windowDays = Number.isInteger(data.windowDays) && data.windowDays > 0 ? data.windowDays : 7;

  return {
    raw: data,
    user: typeof data.user === 'string' ? data.user : '',
    vault: typeof data.vault === 'string' ? data.vault : 'Vault',
    generated: data.generated,
    today,
    windowDays,
    pages,
    groups,
    pageById,
    groupByKey,
    home: {
      daysSince: Number.isFinite(home.daysSince) ? home.daysSince : null,
      summary: typeof home.summary === 'string' ? home.summary : '',
      comingUp: arr(home.comingUp),
      counts: obj(home.counts),
    },
    stats: {
      ...stats,
      spark: obj(stats.spark),
      updatedPerDay: arr(stats.updatedPerDay),
      topConnected: arr(stats.topConnected),
      recent: arr(stats.recent),
      records: arr(stats.records),
    },
    groupLabel(key) {
      return groupByKey.get(key)?.label || key || '';
    },
    neighborsOf(id) {
      return [...(neighbors.get(id) || [])].map((nid) => pageById.get(nid)).filter(Boolean);
    },
  };
}
