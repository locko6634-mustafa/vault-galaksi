#!/usr/bin/env python3
"""Vault'taki Markdown notlarını 3B galaksi için graf JSON'una (şema v2) çevirir.

Kullanım: python3 tools/build_graph.py [VAULT_YOLU] [CIKTI_JSON]
Varsayılan: ~/Masaüstü/Vault  ->  data/graph.json
Yalnız okur; Vault'a hiçbir şey yazmaz. Yalnız standart kütüphane kullanır.

Model: sayfa = not, fikir = sayfanın H2/H3 bölümü (yoksa üst düzey maddeler,
o da yoksa sayfanın kendisi), grup = klasör/kategori.
"""
from __future__ import annotations

import json
import os
import subprocess
import re
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_VAULT = Path.home() / "Masaüstü" / "Vault"
DEFAULT_OUT = ROOT / "data" / "graph.json"
USER = os.environ.get("GALAKSI_KULLANICI", "").strip() or "Mustafa"   # kurulum betiği ayarlardaki userName

WINDOW_DAYS = 7
SKIP_DIRS = {"node_modules", "📋 Templates"}
LAST_SESSION = "🔮 850-Companion/Last-Session.md"
BRIFING = "🔮 850-Companion/Brifing.md"
DONE_STATUSES = {"done", "completed", "complete", "closed", "cancelled", "canceled",
                 "tamamlandı", "tamamlandi", "bitti", "iptal"}

WIKILINK = re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]")
MDLINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")
FENCE = re.compile(r"^(```|~~~)")
HEADING = re.compile(r"^(#{1,6})\s+(.+?)\s*#*\s*$")
BULLET = re.compile(r"^(?:[-*+]|\d+[.)])\s+(.+)$")
DATE_RE = re.compile(r"(\d{4})-(\d{2})-(\d{2})")
HEDEF_LINE = re.compile(r"\*\*Hedef:\*\*([^\n]*)")
GUNCELLEME_RE = re.compile(r"^\s*Güncelleme:\s*(\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2})?)\s*$", re.MULTILINE)
TR_MONTHS = {"ocak": 1, "subat": 2, "mart": 3, "nisan": 4, "mayis": 5, "haziran": 6, "temmuz": 7,
             "agustos": 8, "eylul": 9, "ekim": 10, "kasim": 11, "aralik": 12}
TR_DATE = re.compile(r"\b(\d{1,2})(?:\s*[-–—]\s*(\d{1,2}))?\s+(" + "|".join(TR_MONTHS) + r")\w*(?:\s+(\d{4}))?")
CARD_RE = re.compile(r"^##\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})\s+·\s+(.+?)\s+·\s+(\S+)\s*$")
LABEL_RE = re.compile(r"^\*\*([^*]{1,60}?):?\*\*:?\s*(.*)$")
SENT_END = re.compile(r"[.!?…](?=\s|$)")

# (yol öneki, grup anahtarı) — ilk eşleşen kazanır
CATEGORY_RULES = [
    ("🔮 850-Companion/", "kernel"),
    ("knowledge/concepts/", "kavram"),
    ("knowledge/connections/", "baglanti"),
    ("knowledge/", "bilgi"),
    ("tasks/", "gorev"),
    ("projects/", "proje"),
    ("🏰 300-Projects/", "proje"),
    ("daily/", "gunluk"),
    ("receipts/", "kayit"),
    ("r10-avci/", "firsat"),
    ("firsat-radari/", "firsat"),
]
CATEGORIES = {
    "kernel": "Kernel",
    "kavram": "Kavramlar",
    "baglanti": "Bağlantılar",
    "bilgi": "Bilgi",
    "gorev": "Görevler",
    "proje": "Projeler",
    "gunluk": "Günlük",
    "kayit": "Kayıtlar",
    "firsat": "Fırsatlar",
    "kok": "Kök",
}


# ---------------------------------------------------------------- yardımcılar

def category_of(rel: str) -> str:
    for prefix, key in CATEGORY_RULES:
        if rel.startswith(prefix):
            return key
    return "kok"


def split_frontmatter(text: str) -> tuple[dict, str]:
    text = text.lstrip("﻿")
    if not text.startswith("---"):
        return {}, text
    end = text.find("\n---", 3)
    if end == -1:
        return {}, text
    raw = text[3:end].strip()
    nl = text.find("\n", end + 4)
    body = text[nl + 1:] if nl != -1 else ""
    try:
        data = json.loads(raw)
        return (data if isinstance(data, dict) else {}), body
    except json.JSONDecodeError:
        meta: dict = {}
        for line in raw.splitlines():
            if ":" in line and not line.startswith((" ", "\t", "-")):
                key, _, value = line.partition(":")
                meta[key.strip()] = value.strip().strip("\"'")
        return meta, body


def plain(text: str) -> str:
    """Markdown satır içi biçimini düz metne çevirir."""
    text = WIKILINK.sub(lambda m: (m.group(2) or m.group(1).rsplit("/", 1)[-1]).strip(), text)
    text = MDLINK.sub(lambda m: m.group(1), text)
    text = re.sub(r"<[^>]+>", " ", text)
    text = re.sub(r"\[[ xX]\]\s*", "", text)          # görev kutuları
    text = re.sub(r"(?m)^\s*#{1,6}\s+", "", text)
    text = re.sub(r"(?m)^\s*(?:[-*+]|\d+[.)])\s+", "", text)
    text = re.sub(r"(\*{1,3}|_{2,3})(\S(?:.*?\S)?)\1", r"\2", text)
    text = re.sub(r"[`*>|]+", "", text)
    return re.sub(r"\s+", " ", text).strip()


def clip(text: str, limit: int) -> str:
    if len(text) <= limit:
        return text
    cut = text[:limit]
    space = cut.rfind(" ")
    if space > limit * 0.6:
        cut = cut[:space]
    return cut.rstrip(" ,;:—-(") + "…"


def strip_code(lines: list[str]) -> list[str]:
    out, in_code = [], False
    for line in lines:
        if FENCE.match(line.strip()):
            in_code = not in_code
            continue
        if not in_code:
            out.append(line)
    return out


def to_date(value) -> date | None:
    if not isinstance(value, str):
        return None
    m = DATE_RE.search(value)
    if not m:
        return None
    try:
        return date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
    except ValueError:
        return None


def first_date(meta: dict, keys: tuple[str, ...]) -> date | None:
    for key in keys:
        d = to_date(meta.get(key))
        if d:
            return d
    return None


def h1_index(lines: list[str]) -> int | None:
    for i, line in enumerate(lines):
        m = HEADING.match(line)
        if m and m.group(1) == "#":
            return i
    return None


# ---------------------------------------------------------------- fikirler

def extract_ideas(lines: list[str], page_title: str, page_text: str) -> list[dict]:
    """H2/H3 bölümleri; <2 ise üst düzey maddeler (≤10); yoksa sayfanın kendisi."""
    sections: list[tuple[str, list[str]]] = []
    current: tuple[str, list[str]] | None = None
    for line in lines:
        h = HEADING.match(line)
        if h and len(h.group(1)) <= 3:
            current = (plain(h.group(2)), []) if len(h.group(1)) >= 2 else None
            if current:
                sections.append(current)
            continue
        if current is not None:
            current[1].append(line)

    sections = [s for s in sections if s[0]]
    if len(sections) >= 2:
        return [{"title": clip(t, 90), "excerpt": clip(plain("\n".join(b)), 160)} for t, b in sections]

    bullets = []
    for line in lines:
        m = BULLET.match(line)  # yalnız sütun 0: üst düzey madde
        if m:
            raw = re.sub(r"^\[[ xX]\]\s*", "", m.group(1))
            lab = LABEL_RE.match(raw)          # "**Etiket:** metin" -> başlık = Etiket
            txt = plain(lab.group(2) if lab else raw)
            title = plain(lab.group(1)) if lab else txt
            if title:
                bullets.append((title, txt or title))
                if len(bullets) >= 10:
                    break
    if bullets:
        return [{"title": clip(t, 80), "excerpt": clip(x, 160)} for t, x in bullets]

    return [{"title": page_title, "excerpt": clip(page_text, 160) or page_title}]


# ---------------------------------------------------------------- git tarihleri

def git_dates(vault: Path) -> tuple[dict[str, tuple[date, date]], set[str], set[str]]:
    """Vault git geçmişinden {rel: (ilk eklenme, son dokunma)}, izlenen ve kirli dosyalar.

    Git yoksa / depo değilse boş döner (çağıran mtime'a düşer). Yalnız okur.
    """
    base = ["git", "-C", str(vault), "-c", "core.quotepath=off"]
    # GIT_OPTIONAL_LOCKS=0: 'git status' indeks tazelemek için .git'e yazmasın (salt okuma)
    env = {**os.environ, "GIT_OPTIONAL_LOCKS": "0", "LC_ALL": "C"}
    try:
        prefix = subprocess.run(base + ["rev-parse", "--show-prefix"], capture_output=True,
                                text=True, timeout=20, check=True, env=env).stdout.strip()
        log = subprocess.run(
            base + ["log", "--no-renames", "--name-status", "-z", "--date=format-local:%Y-%m-%d",
                    "--format=%x01%cd", "--", "."],
            capture_output=True, text=True, timeout=60, check=True, env=env).stdout
        tracked = subprocess.run(base + ["ls-files", "-z", "--", "."], capture_output=True,
                                 text=True, timeout=20, check=True, env=env).stdout
        status = subprocess.run(base + ["status", "--porcelain=v1", "-z", "-uall", "--", "."],
                                capture_output=True, text=True, timeout=60, check=True, env=env).stdout
    except (OSError, subprocess.SubprocessError):
        return {}, set(), set()

    def rel(p: str) -> str:
        return p[len(prefix):] if prefix and p.startswith(prefix) else p

    dates: dict[str, tuple[date, date]] = {}
    for chunk in log.split("\x01")[1:]:          # en yeni commit önce gelir
        fields = chunk.split("\0")
        head = fields[0].strip()
        d = to_date(head)
        if not d:
            continue
        rest = [f.strip("\n") for f in fields[1:]]
        for i in range(0, len(rest) - 1, 2):
            st, path = rest[i].strip(), rest[i + 1]
            if not st or not path:
                continue
            r = rel(path)
            # yeniden eskiye: ilk görülen = son dokunma; her eski görünüm 'ilk eklenme'yi geri çeker
            dates[r] = (d, dates[r][1] if r in dates else d)
    tracked_set = {rel(p) for p in tracked.split("\0") if p}
    dirty: set[str] = set()
    entries = status.split("\0")
    i = 0
    while i < len(entries):
        e = entries[i]
        if len(e) > 3:
            dirty.add(rel(e[3:]))
            if e[0] in "RC":          # yeniden adlandırmada kaynak yol ayrı alan
                i += 1
        i += 1
    return dates, tracked_set, dirty


# ---------------------------------------------------------------- tarama

def iter_notes(vault: Path):
    for dirpath, dirnames, filenames in os.walk(vault, followlinks=False):
        dirnames[:] = sorted(
            d for d in dirnames
            if not d.startswith(".") and d not in SKIP_DIRS
            and not os.path.islink(os.path.join(dirpath, d))
        )
        for name in sorted(filenames):
            if not name.endswith(".md") or name.startswith("."):
                continue
            path = Path(dirpath) / name
            if path.is_symlink():
                continue
            yield path


def read_page(vault: Path, path: Path, git: tuple) -> tuple[dict, dict]:
    rel = path.relative_to(vault).as_posix()
    text = path.read_text(encoding="utf-8", errors="replace")
    meta, body = split_frontmatter(text)
    group = category_of(rel)
    lines = strip_code(body.splitlines())
    hi = h1_index(lines)

    title = meta.get("title") if isinstance(meta.get("title"), str) else None
    if not title and group == "kayit" and isinstance(meta.get("event_id"), str):
        title = meta["event_id"]
    if not title and hi is not None:
        title = plain(HEADING.match(lines[hi]).group(2))
    title = clip((title or "").strip() or path.stem, 120)

    # Sayfa özeti: ilk H1 satırı hariç düz metin
    ex_lines = lines if hi is None else lines[:hi] + lines[hi + 1:]
    page_text = plain("\n".join(ex_lines))

    mtime = datetime.fromtimestamp(path.stat().st_mtime).date()
    name_date = to_date(path.stem)
    # Frontmatter/dosya adı yoksa: git (ilk eklenme / son commit); izlenmiyor ya da
    # çalışma ağacında değişmişse mtime.
    gdates, gtracked, gdirty = git
    g_first, g_last = gdates.get(rel, (None, None)) if rel in gtracked else (None, None)
    fb_created = g_first or mtime
    fb_updated = mtime if (rel in gdirty or not g_last) else g_last
    created = first_date(meta, ("created_at", "created", "date")) or name_date or fb_created
    updated = first_date(meta, ("updated_at", "updated", "modified")) or name_date
    if group == "kayit" and not updated:
        updated = created          # receipt'ler değişmez kayıtlardır
    updated = updated or fb_updated
    if created > updated:
        created = updated

    if group == "kayit":
        ideas = [{"title": title, "excerpt": clip(page_text, 160) or title}]
    else:
        ideas = extract_ideas(lines, title, page_text)

    page = {
        "id": rel[:-3],
        "title": title,
        "group": group,
        "path": rel,
        "created": created.isoformat(),
        "updated": updated.isoformat(),
        "excerpt": clip(page_text, 320),
        "degree": 0,
        "ideas": ideas,
    }
    extra = {"meta": meta, "body": body,
             "created_ts": str(meta.get("created_at") or created.isoformat())}
    return page, extra


# ---------------------------------------------------------------- ana sayfa

def summarize(parts: list[str], lo: int, hi: int) -> str:
    """Kart metinlerini birleştirip cümle sınırında lo..hi karaktere keser."""
    text = ""
    for p in parts:
        p = p.strip()
        if not p:
            continue
        if p[-1] not in ".!?…":
            p += "."
        text = f"{text} {p}".strip()
        if len(text) >= lo:
            break
    if len(text) <= hi:
        return text
    ends = [m.end() for m in SENT_END.finditer(text) if m.end() <= hi]
    good = [e for e in ends if e >= lo]
    if good:
        return text[:good[-1]].strip()
    if ends and ends[-1] >= lo * 0.6:
        return text[:ends[-1]].strip()
    return clip(text, hi - 1)


def last_session(vault: Path, today: date) -> tuple[dict | None, int | None, str]:
    path = vault / LAST_SESSION
    if not path.is_file():
        return None, None, ""
    _, body = split_frontmatter(path.read_text(encoding="utf-8", errors="replace"))
    cards: list[dict] = []
    current = None
    for line in body.splitlines():
        m = CARD_RE.match(line)
        if m:
            current = {"date": m.group(1), "label": m.group(3).strip(), "lines": []}
            cards.append(current)
        elif line.startswith("## "):
            current = None
        elif current is not None:
            current["lines"].append(line)
    if not cards:
        return None, None, ""

    top = cards[0]
    d = to_date(top["date"])
    days = (today - d).days if d else None

    parts = []
    for card in cards[:3]:
        text = "\n".join(card["lines"])
        m = re.search(r"\*\*Yapılanlar:\*\*\s*(.+?)(?=\n\s*-\s+\*\*|\Z)", text, re.DOTALL)
        if m:
            parts.append(plain(m.group(1)))
    return {"date": top["date"], "label": top["label"]}, days, summarize(parts, 350, 600)


def briefing(vault: Path) -> tuple[str, str | None]:
    """Brifing.md -> (düz özet ≤750, Güncelleme dizgesi). Yoksa/boşsa ("", None)."""
    path = vault / BRIFING
    if not path.is_file():
        return "", None
    _, body = split_frontmatter(path.read_text(encoding="utf-8", errors="replace"))
    body = re.sub(r"<!--.*?-->", " ", body, flags=re.DOTALL)
    m = GUNCELLEME_RE.search(body)
    stamp = m.group(1) if m else None
    body = GUNCELLEME_RE.sub("", body)
    lines = [l for l in strip_code(body.splitlines()) if not re.match(r"^#\s+", l)]
    paras = [plain(p) for p in re.split(r"\n\s*\n", "\n".join(lines))]
    text = " ".join(p for p in paras if p)
    if not text:
        return "", None
    return summarize([text], 400, 750), stamp


def fold_tr(text: str) -> str:
    text = text.replace("İ", "i").replace("I", "ı").lower()
    return text.translate(str.maketrans("şığüöçâîû", "siguocaiu"))


def tr_date(text: str, created: date) -> date | None:
    """'19 Aralık', '19 Aralık 2026', '16-20 Kasım' (bitiş günü) -> tarih."""
    m = TR_DATE.search(fold_tr(text))
    if not m:
        return None
    day = int(m.group(2) or m.group(1))
    month = TR_MONTHS[m.group(3)]
    try:
        if m.group(4):
            return date(int(m.group(4)), month, day)
        d = date(created.year, month, day)
        if d < created - timedelta(days=60):
            d = date(created.year + 1, month, day)
        return d
    except ValueError:
        return None


def coming_up(pages: dict, extras: dict, today: date) -> list[dict]:
    items = []
    for pid, page in pages.items():
        if page["group"] != "gorev":
            continue
        meta = extras[pid]["meta"]
        status = str(meta.get("status", "")).strip().lower()
        if status in DONE_STATUSES:
            continue
        created = date.fromisoformat(page["created"])
        due = first_date(meta, ("due", "due_date", "hedef", "deadline", "target_date"))
        m = HEDEF_LINE.search(extras[pid]["body"])
        line = m.group(1) if m else ""
        if not due and line:
            due = to_date(line)                      # ISO tarih
        if not due:
            due = (tr_date(line, created) if line else None) or tr_date(page["title"], created)
        items.append((due, page))
    items.sort(key=lambda x: (x[0] is None, x[0] or date.max, x[1]["title"].lower()))
    return [
        {"date": d.isoformat() if d else None, "overdue": bool(d and d < today),
         "title": p["title"], "page": p["id"]}
        for d, p in items[:4]
    ]


# ---------------------------------------------------------------- derleme

def build(vault: Path) -> dict:
    now = datetime.now(timezone.utc)
    today = datetime.now().date()          # yerel gün
    pages: dict[str, dict] = {}
    extras: dict[str, dict] = {}
    raw_links: list[tuple[str, str]] = []

    git = git_dates(vault)
    for path in iter_notes(vault):
        page, extra = read_page(vault, path, git)
        pid = page["id"]
        pages[pid] = page
        extras[pid] = extra
        targets = [m.group(1).strip() for m in WIKILINK.finditer(extra["body"])]
        refs = extra["meta"].get("refs")
        if isinstance(refs, list):
            targets += [str(r) for r in refs]
        raw_links += [(pid, t) for t in targets]

    by_stem: dict[str, str] = {}
    for pid in pages:
        by_stem.setdefault(pid.rsplit("/", 1)[-1].lower(), pid)

    def resolve(target: str) -> str | None:
        t = target.strip().removesuffix(".md").strip("/")
        if t in pages:
            return t
        return by_stem.get(t.rsplit("/", 1)[-1].lower())

    seen: set[tuple[str, str]] = set()
    links = []
    for src, target in raw_links:
        dst = resolve(target)
        if not dst or dst == src:
            continue
        key = tuple(sorted((src, dst)))
        if key in seen:
            continue
        seen.add(key)
        links.append({"source": src, "target": dst})

    for link in links:
        pages[link["source"]]["degree"] += 1
        pages[link["target"]]["degree"] += 1

    plist = list(pages.values())

    gstats: dict[str, dict] = {}
    for p in plist:
        g = gstats.setdefault(p["group"], {"key": p["group"], "label": CATEGORIES[p["group"]],
                                           "pages": 0, "ideas": 0})
        g["pages"] += 1
        g["ideas"] += len(p["ideas"])
    groups = sorted(gstats.values(), key=lambda g: (-g["ideas"], list(CATEGORIES).index(g["key"])))

    non_rec = [p for p in plist if p["group"] != "kayit"]
    receipts = [p for p in plist if p["group"] == "kayit"]
    week_start = (today - timedelta(days=WINDOW_DAYS - 1)).isoformat()
    n_pages = len(plist)
    n_ideas = sum(len(p["ideas"]) for p in plist)

    ls, days_since, summary = last_session(vault, today)
    brief, brief_stamp = briefing(vault)
    home = {
        "lastSession": ls,
        "daysSince": days_since,
        "summary": brief or summary,
        "summarySource": "brifing" if brief else "last-session",
        "briefingUpdated": brief_stamp if brief else None,
        "comingUp": coming_up(pages, extras, today),
        "counts": {   # son WINDOW_DAYS gün; updated/created receipt hariç, records = yeni receipt
            "updated": sum(1 for p in non_rec if p["updated"] >= week_start),
            "created": sum(1 for p in non_rec if p["created"] >= week_start),
            "records": sum(1 for p in receipts if p["created"] >= week_start),
        },
    }

    updated_week = sum(1 for p in plist if p["updated"] >= week_start)
    new_week = sum(1 for p in plist if p["created"] >= week_start)
    week_ends = [(today - timedelta(days=7 * k)).isoformat() for k in range(5, -1, -1)]
    link_born = [max(pages[l["source"]]["created"], pages[l["target"]]["created"]) for l in links]
    per_day = []
    for k in range(29, -1, -1):
        d = (today - timedelta(days=k)).isoformat()
        per_day.append({"date": d, "count": sum(1 for p in plist if p["updated"] == d)})

    stats = {
        "pages": n_pages,
        "ideas": n_ideas,
        "links": len(links),
        # *Week: tüm sayfalar (kayıt dahil); *NotesWeek: kayıt hariç (home.counts ile aynı)
        "updatedWeek": updated_week,
        "newPagesWeek": new_week,
        "updatedNotesWeek": home["counts"]["updated"],
        "newNotesWeek": home["counts"]["created"],
        "ideasPerPage": round(n_ideas / n_pages, 1) if n_pages else 0,
        "linksPerPage": round(2 * len(links) / n_pages, 1) if n_pages else 0,
        "updatedWeekPct": round(100 * updated_week / n_pages) if n_pages else 0,
        "spark": {
            "pages": [sum(1 for p in plist if p["created"] <= e) for e in week_ends],
            "ideas": [sum(len(p["ideas"]) for p in plist if p["created"] <= e) for e in week_ends],
            "links": [sum(1 for b in link_born if b <= e) for e in week_ends],
            "updated": [x["count"] for x in per_day[-7:]],
        },
        "updatedPerDay": per_day,
        "topConnected": [
            {"page": p["id"], "title": p["title"], "degree": p["degree"]}
            for p in sorted(plist, key=lambda p: (-p["degree"], p["title"].lower()))[:6]
        ],
        "recent": [
            {"page": p["id"], "title": p["title"], "group": p["group"], "updated": p["updated"]}
            for p in sorted(non_rec, key=lambda p: (p["updated"], p["created"], p["id"]), reverse=True)[:8]
        ],
        "records": [
            {"page": p["id"], "title": p["title"], "date": p["created"]}
            for p in sorted(receipts, key=lambda p: extras[p["id"]]["created_ts"], reverse=True)[:8]
        ],
    }

    return {
        "version": 2,
        "generated": now.isoformat(timespec="seconds"),
        "today": today.isoformat(),          # yerel tarih; tüm gün/hafta sayımları buna göre
        "windowDays": WINDOW_DAYS,
        "vault": vault.name,
        "user": USER,
        "groups": groups,
        "pages": plist,
        "links": links,
        "home": home,
        "stats": stats,
    }


def main() -> int:
    vault = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else DEFAULT_VAULT
    out = Path(sys.argv[2]).expanduser() if len(sys.argv) > 2 else DEFAULT_OUT
    if not vault.is_dir():
        print(f"Vault bulunamadı: {vault}", file=sys.stderr)
        return 1
    vault = vault.resolve()
    out = out.resolve()
    if out == vault or vault in out.parents:
        print("Çıktı Vault içinde olamaz (Vault salt okunur).", file=sys.stderr)
        return 1
    graph = build(vault)
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".tmp")
    tmp.write_text(json.dumps(graph, ensure_ascii=False, indent=1), encoding="utf-8")
    tmp.replace(out)
    s = graph["stats"]
    print(f"{s['pages']} sayfa, {s['ideas']} fikir, {s['links']} bağlantı -> {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
