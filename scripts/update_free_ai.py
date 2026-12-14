#!/usr/bin/env python3
"""Ежедневный сборщик новых «боевых» бесплатных ИИ + генератор сайта.

Источники (без ключей): Reddit, Hacker News, GitHub.
Новые пункты добавляются в раздел «Автонаходки» файла FREE-AI.md,
затем site/index.html перегенерируется из каталога.

Запуск:
    python3 scripts/update_free_ai.py            # полный цикл
    python3 scripts/update_free_ai.py --site-only # только перегенерировать сайт
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "FREE-AI.md"
SITE = ROOT / "site" / "index.html"

AUTO_HEADING_RE = re.compile(r"^##\s+.*Авто.*находки.*$", re.M)
EMPTY_MARK = "Пока пусто"
MAX_NEW_PER_RUN = 5
# «Боевой» порог: сколько очков/звёзд должно быть, чтобы находку добавили
MIN_SCORE = {"reddit": 150, "hn": 80, "github": 250, "curated": 50}

USER_AGENT = (
    "Mozilla/5.0 (compatible; free-ai-catalog/1.0; "
    "+https://github.com/epachaaaaaaa-oss/Awesome-LLM-Communities)"
)

POSITIVE = re.compile(
    r"\b(free|open[- ]?sources?|open[- ]?weights?|no (signup|account|credit card)"
    r"|free tier|бесплатн\w*|без регистрации|без карты|openweights)\b",
    re.I,
)
TOPIC = re.compile(
    r"\b(llm|ai|gpt|claude|gemini|model|chatbot|api|inference|assistant"
    r"|deepseek|qwen|kimi|glm|mistral|gemma|llama|nemotron|chat|ollama)\b",
    re.I,
)
BLOCK = re.compile(r"\b(giveaway|airdrop|nsfw|porn|casino|shitcoin)\b", re.I)
# новости и мнения — не «предложения»: статьи про ИИ в список не попадают
BLOCK_NEWS = re.compile(
    r"\b(winning|wins|urges?|plotting|kill|shut (?:off|down)|opinion|debate"
    r"|controvers\w*|the future|strategy|is the new|leaderboard|ranking)\b",
    re.I,
)


# ---------------------------------------------------------------- helpers

def http_get(url: str, headers: dict | None = None, timeout: int = 8) -> str:
    req = urllib.request.Request(
        url, headers={"User-Agent": USER_AGENT, **(headers or {})}
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def norm_url(url: str) -> str:
    url = url.strip().lower().rstrip("/")
    url = re.sub(r"^https?://(www\.)?", "", url)
    url = re.sub(r"[?#].*$", "", url)
    return url


def name_key(s: str) -> str:
    return re.sub(r"[^a-z0-9а-яё]+", "", s.lower())


def clean_title(t: str) -> str:
    return t.replace("[", "(").replace("]", ")").replace("\n", " ").strip()


# ---------------------------------------------------------------- sources

def collect_reddit() -> list[dict]:
    out: list[dict] = []
    for sub in ("LocalLLaMA", "ChatGPT", "ClaudeAI"):
        try:
            data = json.loads(
                http_get(
                    f"https://www.reddit.com/r/{sub}/top.json?t=week&limit=40",
                    timeout=6,
                )
            )
        except Exception as exc:  # noqa: BLE001 — источник опционален
            print(f"  [skip] reddit r/{sub}: {exc}")
            continue
        for child in data.get("data", {}).get("children", []):
            post = child.get("data", {})
            title = post.get("title", "")
            score = int(post.get("score") or 0)
            permalink = "https://www.reddit.com" + post.get("permalink", "")
            ext = post.get("url") or ""
            target = ext if ext and "/comments/" not in ext else permalink
            out.append(
                {
                    "title": title,
                    "target": target,
                    "source": permalink,
                    "score": score,
                    "kind": "reddit",
                    "blurb": (post.get("selftext") or "")[:400],
                }
            )
    return out


def collect_hn() -> list[dict]:
    out: list[dict] = []
    for query in ("free%20LLM", "free%20AI%20API", "open%20weights"):
        try:
            data = json.loads(
                http_get(
                    "https://hn.algolia.com/api/v1/search"
                    f"?query={query}&tags=story&hitsPerPage=30",
                    timeout=6,
                )
            )
        except Exception as exc:  # noqa: BLE001
            print(f"  [skip] hn '{query}': {exc}")
            continue
        for hit in data.get("hits", []):
            points = int(hit.get("points") or 0)
            obj_id = hit.get("objectID")
            ext = hit.get("url") or ""
            target = ext or f"https://news.ycombinator.com/item?id={obj_id}"
            out.append(
                {
                    "title": hit.get("title") or "",
                    "target": target,
                    "source": f"https://news.ycombinator.com/item?id={obj_id}",
                    "score": points,
                    "kind": "hn",
                    "blurb": "",
                }
            )
    return out


def collect_github() -> list[dict]:
    out: list[dict] = []
    # 1) Кураторская подборка бесплатных API (уже отфильтрована людьми)
    try:
        readme = http_get(
            "https://api.github.com/repos/mnfst/awesome-free-llm-apis/readme",
            headers={"Accept": "application/vnd.github.raw"},
            timeout=8,
        )
        badge_hosts = (
            "awesome.re",
            "shields.io",
            "github.com",
            "raw.githubusercontent.com",
        )
        for line in readme.splitlines():
            if not line.startswith("|"):
                continue
            cells = line.split("|")
            if len(cells) < 3:
                continue
            # только первая ячейка таблицы — там имя провайдера, а не случайные ссылки
            m = re.search(
                r"\[([^\]]{2,60})\]\((https?://[^)\s]+)\)", cells[1].strip()
            )
            if not m:
                continue
            title, url = clean_title(m.group(1)), m.group(2)
            if title.startswith(("!", "^")) or "http" in title.lower():
                continue
            host = norm_url(url).split("/")[0]
            if any(host.endswith(b) for b in badge_hosts):
                continue
            out.append(
                {
                    "title": title,
                    "target": url,
                    "source": "https://github.com/mnfst/awesome-free-llm-apis",
                    "score": MIN_SCORE["curated"],
                    "kind": "curated",
                    "blurb": "",
                }
            )
    except Exception as exc:  # noqa: BLE001
        print(f"  [skip] awesome-free-llm-apis: {exc}")

    # 2) Свежие активные репозитории про бесплатные LLM API
    try:
        since = (dt.date.today() - dt.timedelta(days=90)).isoformat()
        q = urllib.parse.quote("free llm api")
        data = json.loads(
            http_get(
                "https://api.github.com/search/repositories"
                f"?q={q}+stars:>250+pushed:>{since}&sort=stars&order=desc&per_page=10",
                timeout=8,
            )
        )
        for repo in data.get("items", []):
            title = f"{repo['full_name']} — {repo.get('description') or ''}".strip(" —")
            if len(title) > 140:
                title = title[:139] + "…"
            out.append(
                {
                    "title": title,
                    "target": repo["html_url"],
                    "source": repo["html_url"],
                    "score": int(repo.get("stargazers_count") or 0),
                    "kind": "github",
                    "blurb": "",
                }
            )
    except Exception as exc:  # noqa: BLE001
        print(f"  [skip] github search: {exc}")
    return out


# ---------------------------------------------------------------- filter

def load_existing(text: str) -> tuple[set[str], set[str]]:
    urls = {norm_url(u) for u in re.findall(r"https?://[^\s)\]>]+", text)}
    names = set()
    for m in re.finditer(r"-\s*\*\*(.+?)\*\*", text):
        names.add(name_key(m.group(1)))
    for m in re.finditer(r"-\s*\[([^\]]+)\]", text):
        names.add(name_key(m.group(1)))
    return urls, names


def is_duplicate(cand: dict, urls: set[str], names: set[str]) -> bool:
    if norm_url(cand["target"]) in urls:
        return True
    if norm_url(cand["source"]) in urls:
        return True
    key = name_key(cand["title"])
    if len(key) >= 5 and any(key in n or n in key for n in names if len(n) >= 5):
        return True
    return False


def passes(cand: dict) -> bool:
    blob = f"{cand['title']} {cand['blurb']}"
    if BLOCK.search(blob) or BLOCK_NEWS.search(blob):
        return False
    if cand["kind"] == "curated":
        return True  # подборка уже отфильтрована людьми
    if not POSITIVE.search(blob) or not TOPIC.search(blob):
        return False
    return cand["score"] >= MIN_SCORE.get(cand["kind"], 10_000)


# ---------------------------------------------------------------- append

def append_entries(text: str, entries: list[dict]) -> str:
    # убрать плейсхолдер «Пока пусто»
    text = "\n".join(
        line for line in text.splitlines() if EMPTY_MARK not in line
    ).rstrip() + "\n"
    today = dt.date.today().isoformat()
    lines = [""]
    for e in entries:
        source_link = f"[источник]({e['source']})"
        lines.append(
            f"- **{clean_title(e['title'])}** — [открыть]({e['target']})"
            f" · {source_link}, {e['score']} очков · {today}"
        )
    # вставить сразу под заголовком раздела автонаходок
    m = AUTO_HEADING_RE.search(text)
    if not m:
        text = text.rstrip() + "\n\n## Автоновые находки\n"
        m = AUTO_HEADING_RE.search(text)
    insert_at = m.end()
    # конец заголовка + одна пустая строка
    tail = text[insert_at:]
    text = text[:insert_at] + "\n" + "\n".join(lines) + tail
    return text


# ---------------------------------------------------------------- site

def _inline(s: str) -> str:
    s = html.escape(s, quote=False)
    s = re.sub(
        r"\[([^\]]+)\]\((https?://[^)\s]+)\)",
        r'<a href="\2" target="_blank" rel="noopener">\1</a>',
        s,
    )
    s = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", s)
    s = re.sub(r"`([^`]+)`", r"<code>\1</code>", s)
    return s


def md_to_html(md: str) -> str:
    out: list[str] = []
    in_ul = False
    section_auto = False

    def close_ul():
        nonlocal in_ul
        if in_ul:
            out.append("</ul>")
            in_ul = False

    for raw in md.splitlines():
        line = raw.rstrip()
        if not line.strip():
            close_ul()
            continue
        if line.startswith("# "):
            close_ul()
            continue  # h1 рисуется в шапке
        if line.startswith("## "):
            close_ul()
            title = line[3:].strip()
            tl = title.lower()
            section_auto = "авто" in tl and "находки" in tl
            cls = ' class="auto"' if section_auto else ""
            anchor = re.sub(r"[^a-z0-9а-я]+", "-", title.lower()).strip("-")
            out.append(f'<h2 id="{anchor}"{cls}>{_inline(title)}</h2>')
            continue
        if line.startswith("### "):
            close_ul()
            out.append(f"<h3>{_inline(line[4:].strip())}</h3>")
            continue
        if line.strip() == "---":
            close_ul()
            continue
        if line.startswith("> "):
            close_ul()
            out.append(f"<blockquote>{_inline(line[2:])}</blockquote>")
            continue
        if line.startswith("- "):
            if not in_ul:
                out.append("<ul>")
                in_ul = True
            cls = ' class="auto-item"' if section_auto else ""
            out.append(f"<li{cls}>{_inline(line[2:].strip())}</li>")
            continue
        close_ul()
        out.append(f"<p>{_inline(line)}</p>")
    close_ul()
    return "\n".join(out)


def generate_site(md: str) -> None:
    body = md_to_html(md)
    updated = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    page = SITE_TEMPLATE.replace("{{BODY}}", body).replace("{{UPDATED}}", updated)
    SITE.parent.mkdir(parents=True, exist_ok=True)
    SITE.write_text(page, encoding="utf-8")


SITE_TEMPLATE = """<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Бесплатные ИИ — каталог</title>
<style>
:root{--bg:#0d1117;--card:#161b22;--text:#e6edf3;--muted:#8b949e;--accent:#58a6ff;--green:#3fb950;--border:#30363d}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:16px/1.55 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
header{position:sticky;top:0;background:rgba(13,17,23,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--border);z-index:10}
.bar{max-width:920px;margin:0 auto;padding:14px 16px;display:flex;gap:12px;align-items:center;flex-wrap:wrap}
.bar h1{font-size:19px;margin:0;flex:1;min-width:220px}
.bar h1 a{color:var(--text);text-decoration:none}
#q{flex:1;min-width:200px;max-width:340px;padding:9px 12px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-size:15px;outline:none}
#q:focus{border-color:var(--accent)}
main{max-width:920px;margin:0 auto;padding:18px 16px 60px}
.updated{color:var(--muted);font-size:13px;margin:2px 0 18px}
h2{font-size:21px;margin:34px 0 8px;padding-bottom:6px;border-bottom:1px solid var(--border)}
h2.auto{color:var(--green)}
h3{font-size:16px;color:var(--accent);margin:20px 0 6px}
ul{margin:8px 0;padding-left:22px}
li{margin:7px 0}
li.auto-item{border-left:2px solid var(--green);padding-left:10px}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
code{background:var(--card);border:1px solid var(--border);border-radius:5px;padding:1px 5px;font-size:13px}
blockquote{margin:10px 0;padding:8px 14px;border-left:3px solid var(--accent);background:var(--card);border-radius:0 8px 8px 0;color:var(--muted)}
p{margin:8px 0}
b{color:#fff}
footer{max-width:920px;margin:0 auto;padding:20px 16px;color:var(--muted);font-size:13px;border-top:1px solid var(--border)}
</style>
</head>
<body>
<header><div class="bar">
<h1><a href="https://github.com/epachaaaaaaa-oss/Awesome-LLM-Communities">🤖 Бесплатные ИИ</a></h1>
<input id="q" type="search" placeholder="Поиск: groq, gemini, free api…" autocomplete="off">
</div></header>
<main>
<div class="updated">Обновлено: {{UPDATED}} · источник: <a href="https://github.com/epachaaaaaaa-oss/Awesome-LLM-Communities/blob/main/FREE-AI.md">FREE-AI.md</a></div>
{{BODY}}
</main>
<footer>Личный каталог. Обновляется ботом раз в сутки. Пороги фильтра: <code>scripts/update_free_ai.py</code>.</footer>
<script>
const q=document.getElementById('q');
q.addEventListener('input',()=>{const v=q.value.trim().toLowerCase();
document.querySelectorAll('li').forEach(li=>{
li.style.display=(!v||li.textContent.toLowerCase().includes(v))?'':'none';});});
</script>
</body>
</html>
"""


# ---------------------------------------------------------------- main

def main() -> int:
    site_only = "--site-only" in sys.argv
    text = CATALOG.read_text(encoding="utf-8")

    new_entries: list[dict] = []
    if not site_only:
        print("Сбор находок…")
        candidates: list[dict] = []
        for collector in (collect_reddit, collect_hn, collect_github):
            got = collector()
            print(f"  {collector.__name__}: {len(got)} кандидатов")
            candidates.extend(got)

        urls, names = load_existing(text)
        seen: set[str] = set()
        for cand in candidates:
            if not passes(cand):
                continue
            if is_duplicate(cand, urls, names):
                continue
            key = norm_url(cand["target"])
            if key in seen:
                continue
            seen.add(key)
            new_entries.append(cand)

        new_entries.sort(key=lambda c: c["score"], reverse=True)
        new_entries = new_entries[:MAX_NEW_PER_RUN]
        if new_entries:
            text = append_entries(text, new_entries)
            CATALOG.write_text(text, encoding="utf-8")
            print(f"Добавлено новых: {len(new_entries)}")
            for e in new_entries:
                print(f"  + {e['title'][:80]} ({e['score']})")
        else:
            print("Новых находок нет — каталог уже актуален.")

    generate_site(text)
    print(f"Сайт перегенерирован: {SITE}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
