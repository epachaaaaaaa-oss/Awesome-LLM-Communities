/* ============================================================
   ПУЛЬС v5 — настоящий агент
   План → вызов реальных инструментов → добыча данных →
   консилиум моделей → самопроверка → ответ со ссылками.
   Без ключей. Ключ OpenRouter — опция, не условие.
   ============================================================ */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS = 'puls.v5';
const uid = () => Math.random().toString(36).slice(2, 9);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
/* русское согласование: pl(2, ['ответ','ответа','ответов']) → 'ответа' */
function pl(n, forms) {
  const a = Math.abs(Math.round(n || 0)) % 100, b = a % 10;
  return a > 10 && a < 20 ? forms[2] : b === 1 ? forms[0] : b > 1 && b < 5 ? forms[1] : forms[2];
}
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return String(u || ''); } };
const num = (n, d = 0) => Number(n).toLocaleString('ru-RU', { maximumFractionDigits: d });

/* ============================================================
   СОСТОЯНИЕ
   ============================================================ */
const DEFAULTS = {
  onboarded: false,
  memory: [
    { id: uid(), text: 'Отвечай по-русски, по делу, со ссылками на источники', tag: 'стиль' },
    { id: uid(), text: 'Живу в Москве', tag: 'факт' },
  ],
  thread: [],
  runs: [],
  anon: [], lanes: [], sideNope: false,
  stats: { asks: 0, tools: 0, models: 0, evidence: 0 },
  lastBrain: '', turboModels: [], keyInfo: null, usage: {},
  settings: {
    deep: true,          // звать консилиум на сложных вопросах
    voice: true,         // озвучивать ответы
    citations: true,     // показывать источники
    key: '',             // ОПЦИОНАЛЬНО: OpenRouter → топ-модели
    brain: 'auto',       // auto | free | turbo

  },
};
function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) {}
  const s = Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), saved);
  s.settings = Object.assign(JSON.parse(JSON.stringify(DEFAULTS.settings)), saved.settings || {});
  s.stats = Object.assign(JSON.parse(JSON.stringify(DEFAULTS.stats)), saved.stats || {});
  return s;
}
const state = load();
const save = () => { try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) {} };

let view = 'home';
let online = navigator.onLine !== false;
let running = false;
let abort = false;
let netPenalty = 0;      // сколько сетевых сбоев подряд — по ним глушим дальше
let lastModelError = ''; // почему ходы молчат — попадает в оранжевую строку
let laneWait = 0;        // сколько ждать слота Pollinations
let booted = false;

/* ============================================================
   СЕТЬ
   ============================================================ */
async function req(url, opt = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opt.timeout || 9000);
  try {
    return await fetch(url, { ...opt, signal: ctrl.signal });
  } finally { clearTimeout(timer); }
}
async function jget(url, opt = {}) {
  const r = await req(url, opt);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function tget(url, opt = {}) {
  const r = await req(url, opt);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
}
const enc = encodeURIComponent;

/* ============================================================
   МОДЕЛИ. Два провайдера, один интерфейс.
   ============================================================ */
const POLL = 'https://text.pollinations.ai/openai';
const OR = 'https://openrouter.ai/api/v1/chat/completions';

/* специалисты: у каждого свой характер, своя модель и запасные */
const POOL = {
  reason: {
    label: 'Reasoner', icon: '🧠', role: 'анализ и логика',
    free: ['deepseek', 'openai'], turbo: ['deepseek/deepseek-r1-0528', 'openai/o4-mini'],
    sys: 'Ты — аналитик. Русский, структура, список, цифры. Никакой воды. Только то, что следует из данных. До 900 знаков.',
  },
  coder: {
    label: 'Coder', icon: '💻', role: 'код',
    free: ['openai', 'deepseek'], turbo: ['anthropic/claude-sonnet-4', 'openai/gpt-4o'],
    sys: 'Ты — senior-разработчик. Пишешь рабочий код, коротко объясняешь. Код в ```блоках```. Русские комментарии.',
  },
  writer: {
    label: 'Writer', icon: '✍️', role: 'текст и стиль',
    free: ['mistral', 'openai'], turbo: ['anthropic/claude-sonnet-4', 'openai/gpt-4o'],
    sys: 'Ты — редактор. Живо, плотно, без канцелярита и без «в современном мире». До 900 знаков.',
  },
  researcher: {
    label: 'Researcher', icon: '🌐', role: 'факты и источники',
    free: ['openai', 'mistral'], turbo: ['openai/gpt-4o', 'perplexity/sonar-pro'],
    sys: 'Ты — фактчекер. Опирайся ТОЛЬКО на переданные данные. Ставь ссылки вида [1], [2]. Если данных нет — скажи прямо.',
  },
};
const FAILBACK = ['openai', 'gpt-oss-20b', 'mistral', 'deepseek', 'qwen'];

const dayKey = () => new Date().toISOString().slice(0, 10);
function bumpUsage(lane) {
  const d = dayKey();
  if (!state.usage[d]) state.usage[d] = { total: 0, by: {} };
  state.usage[d].total++; state.usage[d].by[lane] = (state.usage[d].by[lane] || 0) + 1;
  Object.keys(state.usage).forEach(k => { if (k < d) delete state.usage[k]; });   // помним только сегодня
}
const todayUsage = () => (state.usage[dayKey()] || { total: 0, by: {} });
function activeKeys(spec) {
  const useTurbo = !!state.settings.key && state.settings.brain !== 'free';
  return useTurbo ? turboList(spec) : spec.free;
}
function buildMessages(spec, ctx) {
  const msgs = [{ role: 'system', content: spec.sys }];
  if (ctx) msgs.push({ role: 'system', content: ctx });
  msgs.push({ role: 'user', content: spec.task });
  return msgs;
}

/* ============================================================
   ХОДЫ МОДЕЛЕЙ (lanes). Один провайдер не имеет права молчать —
   их несколько, и они перебираются/соревнуются.
   Pollinations с конца 2026: анонимно доступна только 1 модель,
   не чаще 1 запроса в ~45 секунд и до 100 ответов в сутки на IP.
   Поэтому: гонка ходов + честная пауза + обход лимита через чужой IP.
   ============================================================ */
const LANES = [
  { id: 'pollinations', label: 'Pollinations', gap: 45000, ttl: 2500,
    post: 'https://text.pollinations.ai/openai', list: 'https://text.pollinations.ai/models',
    get: (q, m, r) => `https://text.pollinations.ai/${enc(q)}?model=${enc(m)}&nonce=${r}`,
    models: ['openai', 'gpt-oss-20b', 'mistral', 'deepseek'] },
  { id: 'apillmfree', label: 'API-LLM-Free', gap: 1500, ttl: 2500,
    post: 'https://api.apillmfree.com/v1/chat/completions', list: 'https://api.apillmfree.com/v1/models',
    models: ['free-ai'] },
  { id: 'freeapillm', label: 'Free-LLM', gap: 1500, ttl: 2500,
    post: 'https://api.freeapillm.com/v1/chat/completions', list: 'https://api.freeapillm.com/v1/models',
    models: ['free-ai'] },
  { id: 'apisfreellm', label: 'Open-Routing', gap: 1500, ttl: 2500,
    post: 'https://apis.apisfreellm.com/v1/chat/completions', list: 'https://api.apisfreellm.com/v1/models',
    models: ['free-ai'] },
  { id: 'blockrun', label: 'BlockRun/NVIDIA', gap: 4000, ttl: 4000,
    post: 'https://blockrun.ai/api/v1/chat/completions', list: 'https://blockrun.ai/api/v1/models',
    models: ['nvidia/gpt-oss-120b', 'nvidia/deepseek-v4-flash', 'nvidia/mistral-nemotron'] },
];
const LAN = {}; LANES.forEach(l => LAN[l.id] = l);
const laneGap = {}, laneBad = {};            // id -> когда можно / когда снова пробуем
const mDead = {};                            // "lane/model" -> когда снова пробовать
const modelDead = (id, m) => mDead[id + '/' + m] && Date.now() < mDead[id + '/' + m];
function markModelDead(id, m, why, cool) { mDead[id + '/' + m] = Date.now() + (cool || 300000); laneNotes[id] = why; }
function laneLive(id) {                      // сколько моделей в этом ходе ещё живы
  const l = LAN[id]; if (!l) return 0;
  return l.models.filter(m => !modelDead(id, m)).length;
}
function laneReset() { Object.keys(laneBad).forEach(k => delete laneBad[k]); Object.keys(mDead).forEach(k => delete mDead[k]); Object.keys(laneGap).forEach(k => delete laneGap[k]); Object.keys(laneNotes).forEach(k => delete laneNotes[k]); state.sideNope = false; lastModelError = ''; return 'ходы разблокированы'; }
const laneOkFor = id => !laneBad[id] || Date.now() > laneBad[id];
function markLaneBad(id, why, cool) {
  laneBad[id] = Date.now() + (cool || 90000); laneNotes[id] = why;
}
const laneNotes = {};

function laneReady(l, wait) {
  const g = Math.min(l.gap, wait || l.gap);
  return !laneGap[l.id] || Date.now() - laneGap[l.id] >= g;
}
/* по хостиству модели выбираем порядок моделей внутри хода */
function laneModels(l, pref) {
  const want = pref.map(x => String(x).toLowerCase());
  const hit = l.models.filter(m => { const k = m.toLowerCase(); return want.some(x => k.includes(x.split('/')[0]) || x.includes(k)); });
  return [...new Set([...hit, ...l.models])];
}
async function probeCatalog() {
  try {
    const j = await jget('https://text.pollinations.ai/models', { timeout: 8000 });
    const arr = Array.isArray(j) ? j : [];
    const names = arr.map(m => (typeof m === 'string' ? m : (m.name || m.id))).filter(Boolean);
    const anon = arr.filter(m => m && (m.tier === 'anonymous' || (m.allowed_tiers && m.allowed_tiers.anonymous))).map(m => m.name || m.id).filter(Boolean);
    state.anon = (anon.length ? anon : names).slice(0, 8); save();
    const L = LAN.pollinations; L.models = [...new Set([...(anon.length ? anon : names.slice(0, 4)), ...L.models])].slice(0, 8);
  } catch (e) {}
}
/* какие ходы можно звать прямо сейчас, а какие в паузе */
function laneQueue(wait) {
  const ready = [], late = [];
  for (const l of LANES) {
    if (!laneOkFor(l.id) || !laneLive(l.id)) continue;
    (laneReady(l, wait) ? ready : late).push(l);
  }
  return { ready, late };
}
/* --- один запрос в один ход: POST, при 5xx — GET-транспорт --- */
async function laneAsk(l, model, msgs, opt, nonce) {
  const timeout = opt.timeout || 20000;
  const wait = opt.wait || 1000;
  if (!laneReady(l, wait)) return { fail: l.label + ': слот через ' + Math.max(1, Math.ceil(((laneGap[l.id] || 0) + l.gap - Date.now()) / 1000)) + 'с', net: true };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  try {
    let r = await fetch(l.post, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: msgs, max_tokens: opt.max || 900 }),
    });
    if (r.status === 402 || r.status === 401) {
      if (l.get && r.status === 402) {          // дневной лимит на наш IP → пробуем через чужой IP
        // чужой IP иногда жив, когда наш упёрся в дневной лимит: идём через живой прокси
        const t = await rawProxy(String(l.get(String(msgs[msgs.length - 1].content), model, nonce)).slice(0, 1900), Math.max(1500, timeout - 3000), opt.min || 12);
        if (t) return { text: t, via: lastChannel };
      }
      // не живой слой: наказываем конкретную модель, а ход целиком — только когда они кончились
      markModelDead(l.id, model, l.label + ' · ' + model + ': ' + (r.status === 402 ? 'дневной лимит исчерпан' : 'нужен ключ') + ' (HTTP ' + r.status + ')', r.status === 402 ? 1200000 : 900000);
      if (!laneLive(l.id)) markLaneBad(l.id, l.label + ': все модели за платной стеной', 90000);
      return { fail: laneNotes[l.id], model: true };
    }
    if (r.status === 429) { laneGap[l.id] = Date.now() + 20000; markModelDead(l.id, model, l.label + ': слишком часто, слот через 20с', 20000); return { fail: laneNotes[l.id], net: true }; }
    if (!r.ok) {
      if (r.status >= 500 && l.get) {
        const t0 = await fetch(l.get(msgs, model, nonce), { signal: ctrl.signal }).then(x => x.ok ? x.text() : '').catch(() => '');
        const t = String(t0 || '').trim();
        if (t.length > (opt.min || 12) && !/^<(!doctype|html)/i.test(t)) return { text: t };
      }
      if (r.status >= 500) { markLaneBad(l.id, l.label + ': сервер лежит (HTTP ' + r.status + ')', 45000); return { fail: laneNotes[l.id], net: true }; }
      markLaneBad(l.id, l.label + ': HTTP ' + r.status, 45000);
      return { fail: l.label + ': HTTP ' + r.status };
    }
    laneGap[l.id] = Date.now();      // паузу отсчитываем от ответа: следующий запрос быстрее не выйдет
    const j = await r.json().catch(() => null);
    let txt = j && (j.choices?.[0]?.message?.content || j.output_text || j.content || j.text);
    if (typeof txt !== 'string') txt = '';
    // Pollinations умеет отдавать текст ошибки внутри нормального ответа
    if (txt && /doesn't have enough credits|needs paid|payment required|quota/i.test(txt) && txt.length < 220) {
      markLaneBad(l.id, l.label + ': упирается в платный лимит', 600000); return { fail: l.label + ': платный лимит' };
    }
    if (txt.trim().length > (opt.min || 12)) return { text: txt.trim() };
    if (l.get) {
      const t0 = await fetch(l.get(msgs, model, nonce), { signal: ctrl.signal }).then(x => x.ok ? x.text() : '').catch(() => '');
      const t = String(t0 || '').trim();
      if (t.length > (opt.min || 12) && !/^<(!doctype|html)/i.test(t)) return { text: t };
    }
    return { fail: l.label + ': пусто' };
  } catch (e) {
    laneGap[l.id] = Date.now() - l.gap + Math.min(l.gap, 8000);
    markLaneBad(l.id, l.label + ': ' + (e.name === 'AbortError' ? 'не успел ответить' : (e.message || '').match(/Failed to fetch|CORS/i) ? 'браузер не пустил (CORS)' : 'сеть не тянет'), 30000);
    return { fail: laneNotes[l.id], net: true };
  } finally { clearTimeout(timer); }
}

/* --- гонка ходов: кто первый ответит по делу, того и берём --- */
let reopened = false;
async function modelText(task, ctx, opt = {}) {
  // ключused только если он не горит в недавнем отказе — битый ключ не должен тормозить ответ
  const keyFresh = state.settings.key && !(state.keyFail && Date.now() - state.keyFail.at < 600000);
  if (keyFresh && opt.allowKey !== false) return keyChat(task, ctx, opt);
  const spec = opt.spec || POOL.reason;
  const msgs = [{ role: 'system', content: spec.sys }];
  if (ctx) msgs.push({ role: 'system', content: String(ctx).slice(0, 5200) });
  msgs.push({ role: 'user', content: String(task).slice(0, 3200) });
  let wait = opt.wait || 800;
  const budget = Math.min(opt.deadline || 12000, 12000);
  const until = Date.now() + budget;
  const slotOf = l => (laneGap[l.id] || 0) + Math.min(l.gap, 12000) - Date.now();
  const live = LANES.filter(l => laneOkFor(l.id) && laneLive(l.id) && (!opt.lane || l.id === opt.lane));
  let ready = live.filter(l => slotOf(l) <= wait);
  const late = live.filter(l => slotOf(l) > wait);
  laneWait = late.length ? Math.max(1, Math.ceil(Math.min(...late.map(slotOf)) / 1000)) : 0;
  const field = [spec.label.toLowerCase(), ...(spec.free || [])];
  const nonce = Math.floor(Math.random() * 1e9);
  const lastFail = [];
  if (!ready.length && !opt.nowait && late.length) {     // все ходы в короткой паузе — подолим ближайший
    const soonest = Math.max(0, slotOf([...late].sort((a, b) => slotOf(a) - slotOf(b))[0]));
    if (soonest <= until - Date.now() - 5000) {
      await sleep(soonest + 40);
      ready = LANES.filter(l => laneOkFor(l.id) && laneLive(l.id) && slotOf(l) <= wait);
    }
  }
  if (!ready.length && !opt.nowait && !reopened) {       // всё в штрафе → снимаем короткие штрафы один раз за вопрос:
    reopened = true;
    Object.keys(laneBad).forEach(k => delete laneBad[k]); // лучше живая модель позже, чем ответ «локально»
    Object.keys(mDead).forEach(k => { if (mDead[k] - Date.now() < 60000) delete mDead[k]; });
    wait = Math.max(wait, 2500);
    ready = LANES.filter(l => laneOkFor(l.id) && laneLive(l.id) && slotOf(l) <= wait);
  }
  if (!ready.length) { state.sideNope = true; return null; }
  const netFail = [];
  const tries = ready.map(l => async () => {
    const list = laneModels(l, field).filter(m => !modelDead(l.id, m)).slice(0, 2);
    for (const m of list) {
      const r = await laneAsk(l, m, msgs, { ...opt, wait, deadline: until }, nonce);
      if (r.text) return { text: r.text, lane: l.label, model: m };
      if (r.net) { netFail.push(r.fail); break; }   // ход лежит — остальные модели на нём не спасут
      lastFail.push(r.fail);
    }
    return null;
  });
  const results = [];
  await Promise.race([
    Promise.all(tries.map(async t => { const r = await t().catch(() => null); if (r) results.push(r); })),
    sleep(Math.max(1500, until - Date.now())),
  ]);
  if (results.length) {
    const best = results.sort((a, b) => Math.min(b.text.length, 900) - Math.min(a.text.length, 900))[0];
    netPenalty = 0; state.stats.models++; state.lastBrain = best.lane + ' · ' + best.model; bumpUsage(best.lane); save();
    return best;
  }
  if (!lastModelError || /ходы молчат/.test(lastModelError)) lastModelError = null;
  const reasons = [...new Set([...lastFail, ...Object.values(laneNotes).filter(Boolean)])].slice(0, 2);
  if (!reasons.length) reasons.push(...new Set(netFail).values());
  if (!reasons.length) reasons.push('все ходы в паузе');
  if (laneWait > 0) reasons.push('ближайший слот через ~' + laneWait + 'с — на бесплатных ходах лимит по IP, агент сам подождёт');
  lastModelError = reasons.join('; ');
  return null;
}
let lastBrain = '';

/* --- ключ: OpenRouter, топ-модели. Список моделей берётся живьём из каталога ключа --- */
function turboList(spec) {
  const pref = state.turboModels || [];
  const base = [...(spec.turbo || []), ...(spec.free || []), ...(FAILBACK || [])].filter(Boolean);
  return [...new Set([...pref, ...base])].slice(0, 6);
}
async function keyChat(task, ctx, opt = {}) {
  const spec = opt.spec || POOL.reason;
  const msgs = buildMessages({ ...spec, task }, ctx);
  const list = turboList(spec);
  for (const model of list) {
    const r = await req(OR, {
      method: 'POST', timeout: opt.timeout || 22000,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.settings.key, 'HTTP-Referer': location.origin, 'X-Title': 'ПУЛЬС' },
      body: JSON.stringify({ model, messages: msgs, max_tokens: opt.max || 900 }),
    }).catch(() => null);
    if (!r) { keyNote = 'OpenRouter: таймаут'; continue; }
    if (!r.ok) {
      keyNote = 'OpenRouter: HTTP ' + r.status + (r.status === 401 ? ' (ключ не принят)' : r.status === 402 ? ' (нет кредитов)' : '');
      if (r.status === 401 || r.status === 403) { state.keyFail = { at: Date.now(), why: keyNote }; save(); break; }  // ключ мёртв: 10 минут его не трогаем
      if (r.status === 402 || r.status === 429) continue;                                                            // кредиты/скорость — пробуем следующую модель
      continue;
    }
    const j = await r.json().catch(() => null);
    const txt = j?.choices?.[0]?.message?.content;
    if (txt && txt.trim().length > (opt.min || 12)) {
      state.stats.models++; state.lastBrain = 'OpenRouter · ' + model; bumpUsage('OpenRouter'); keyNote = ''; save();
      return { text: txt.trim(), lane: 'OpenRouter', model };
    }
  }
  if (opt.strict) return null;
  return modelText(task, ctx, { ...opt, allowKey: false });   // ключ подвёл — молчание не вариант, идём в бесплатные ходы
}
let keyNote = '';

/* --- проверка ключа: каталог + живой тестовый ответ. Кнопка «проверить» на экране «Я» --- */
async function checkKey() {
  const k = (state.settings.key || '').trim();
  const box = $('#keybox');
  if (!k) { if (box) box.innerHTML = '<div class="muted">Вставь ключ — проверю за секунду.</div>'; return; }
  if (box) box.innerHTML = '<div class="muted">Проверяю ключ…</div>';
  const t0 = Date.now();
  let cat = null, err = '';
  try {
    const r = await req('https://openrouter.ai/api/v1/models', { timeout: 12000, headers: { Authorization: 'Bearer ' + k } });
    if (r.ok) { const j = await r.json().catch(() => null); cat = ((j && j.data) || []).map(m => m.id).filter(x => x && x.includes(':free')); }
    else err = 'HTTP ' + r.status + (r.status === 401 ? ' — ключ не принят' : r.status === 403 ? ' — доступ запрещён' : '');
  } catch (e) { err = e.name === 'AbortError' ? 'таймаут (сеть не тянет)' : e.message || 'сеть не отвечает'; }
  if (!cat) {
    state.keyInfo = null; state.keyFail = { at: Date.now(), why: err || 'каталог не пришёл' }; save();
    render();
    if (box) box.innerHTML = '<div class="keybad">✗ ' + esc(err || 'каталог не пришёл') + '</div><div class="muted">Агент всё равно отвечает: бесплатные ходы работают без ключа. 10 минут ключ трогаться не будет.</div>';
    return;
  }
  const live = await callModel('reason', 'Ответь ровно одно слово: живой', '', { timeout: 15000, min: 2, allowKey: true, strict: true });
  if (live) delete state.keyFail;
  state.keyInfo = { free: cat.length, ms: Date.now() - t0, ok: !!live, when: Date.now() }; save(); render();
  if (box) box.innerHTML = (live ? '<div class="keyok">✓ Ключ живой · топ-модель ответила за ' + ((Date.now() - t0) / 1000).toFixed(1) + ' с</div>'
      : '<div class="keybad">✗ Каталог пришёл (' + cat.length + ' free-моделей), но ответ не пришёл</div>') +
    '<div class="muted">В каталоге ключа: <b>' + cat.length + '</b> бесплатных моделей. Примеры: ' + esc(cat.slice(0, 3).join(', ')) + '</div>' +
    '<div class="muted">Режим переключается сам: есть ключ — топ-модель, ключ подвёл — бесплатный ход. Ответ не пропадёт.</div>';
}
/* --- взять топ-бесплатную модель из каталога ключа: quality-апгрейд без денег --- */
async function loadTurbo() {
  const k = (state.settings.key || '').trim(); if (!k) return toast('Сначала ключ');
  try {
    const r = await req('https://openrouter.ai/api/v1/models', { timeout: 12000, headers: { Authorization: 'Bearer ' + k } });
    const j = r.ok ? await r.json() : null;
    const free = ((j && j.data) || []).map(m => m.id).filter(x => x && x.endsWith(':free'));
    state.turboModels = free.slice(0, 3); save();
    toast('Подключено free-топ: ' + state.turboModels.length + ' ' + pl(state.turboModels.length, ['модель', 'модели', 'моделей'])); render();
  } catch (e) { toast('Каталог не пришёл: ' + (e.message || 'сеть')); }
}

async function callModel(key, task, ctx = '', opt = {}) {
  const spec = { ...POOL[key], task };
  const r = await modelText(task, ctx, { ...opt, spec });
  return r ? r.text : null;
}
/* --- стриминг: буквы идут вживую, как у меня в Арене --- */
async function callModelStream(key, task, ctx, onDelta, timeout = 26000) {
  const spec = { ...POOL[key], task };
  const model = activeKeys(spec)[0];
  const msgs = buildMessages(spec, ctx);
  try {
    if (!state.settings.key) throw new Error('free');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    const r = await fetch(OR, {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.settings.key, 'HTTP-Referer': location.origin, 'X-Title': 'ПУЛЬС' },
      body: JSON.stringify({ model, messages: msgs, stream: true }),
    });
    if (!r.ok || !r.body) throw new Error('http');
    const rd = r.body.getReader(); const dec = new TextDecoder();
    let buf = '', full = '';
    while (true) {
      const { done, value } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop();
      for (const line of lines) {
        const s = line.trim();
        if (!s.startsWith('data:')) continue;
        const p = s.slice(5).trim();
        if (p === '[DONE]') continue;
        try { const j = JSON.parse(p); const d = j.choices?.[0]?.delta?.content || ''; if (d) { full += d; onDelta(d); } } catch (e) {}
      }
    }
    clearTimeout(timer);
    if (full.trim()) { state.stats.models++; state.lastBrain = 'OpenRouter · ' + model; save(); return full.trim(); }
  } catch (e) {}
  // без ключа: гонка бесплатных ходов, буквы идут как только ответ пришёл
  const r = await modelText(task, ctx, { spec, timeout, deadline: timeout - 2000, wait: 9000 });
  if (r && r.text) { state.lastBrain = r.lane + ' · ' + r.model; save(); onDelta(r.text); return r.text; }
  return null;
}

/* прокси-цепочка с автоматами: дохлый канал не трогаем 5 минут */
/* прокси-цепочка с автоматами: дохлый канал не трогаем 5 минут.
   corsproxy.io и CodeTabs убраны из цепочки: первый с ноября 2026 требует API-ключ на любой
   не-localhost origin (401 «A valid API key is required»), второй закрыт серединой 2026.
   Оставлены те, что отвечают из браузера без ключа: Jina (готовый markdown, но 20 RPM на IP —
   а мобильные сети отдают один IP на тысячи абонентов), cors.dev (raw HTML, без ключа,
   ~600 RPM на IP), Corsfix (60 RPM), AllOrigins (часто лежит, поэтому последним). */
const PROXIES = [
  { id: 'jina', label: 'Jina', cap: 14000, md: true, rate: 3, make: u => 'https://r.jina.ai/' + u },
  { id: 'corsdev', label: 'cors.dev', cap: 11000, make: u => 'https://proxy.cors.dev/' + u },
  { id: 'corsfix', label: 'Corsfix', cap: 9000, make: u => 'https://proxy.corsfix.com/?' + u },
  { id: 'allorigins', label: 'AllOrigins', cap: 9000, make: u => 'https://api.allorigins.win/raw?url=' + enc(u) },
];
/* прокси могут вернуть 200 с текстом своей ошибки — статус сам по себе ничего не значит */
const DEADISH = /keyless_legacy_url|A valid API key is required|method_not_allowed|per ip rate limit|too many requests|are you a robot|attention required|access denied|authenticationrequired|запросов в минуту/i;
function looksDead(t) {
  const str = String(t || '');
  return str.length < 900 && DEADISH.test(str.slice(0, 700));
}
/* бережём общий на IP бюджет Jina: сами прощупывания не должны съедать его у ответа */
const spent = {};
function budgetOk(x) {
  if (!x.rate) return true;
  const now = Date.now();
  spent[x.id] = (spent[x.id] || []).filter(t => now - t < 60000);
  return spent[x.id].length < x.rate;
}
function spendNow(x) { if (x.rate) (spent[x.id] = spent[x.id] || []).push(Date.now()); }
const trips = {};
const alive = id => !trips[id] || !trips[id].until || Date.now() > trips[id].until;
function mark(id, ok) {
  if (ok) { delete trips[id]; return; }
  const t = trips[id] || { n: 0 };
  t.n = (t.n || 0) + 1;
  if (t.n >= 2) t.until = Date.now() + 5 * 60 * 1000;
  trips[id] = t;
}
let lastChannel = '';
function tripped() {
  const now = Date.now();
  return PROXIES.filter(p => trips[p.id] && trips[p.id].until && now < trips[p.id].until).map(p => p.label);
}
/* канал наказываем только за сетевой сбой; «пусто» — не повод его выключать */
async function viaProxy(url, timeout = 12000, minLen = 200) {
  const until = Date.now() + timeout;
  for (const x of PROXIES) {
    if (!alive(x.id) || !budgetOk(x)) continue;
    const left = until - Date.now();
    if (left < 1500) break;
    let t = '';
    try {
      t = await tget(x.make(url), { timeout: Math.min(left, x.cap) });
    } catch (e) { mark(x.id, false); continue; }
    if (looksDead(t)) { mark(x.id, false); continue; }
    if (t && t.length > minLen) { mark(x.id, true); spendNow(x); lastChannel = x.label; return t; }
  }
  return '';
}
/* только «сырые» прокси: для GET-эндпоинта хода нам нужен текст ответа, а не отрендеренная страница */
async function rawProxy(url, timeout = 9000, minLen = 12) {
  const until = Date.now() + timeout;
  for (const x of PROXIES) {
    if (x.md || !alive(x.id) || !budgetOk(x)) continue;
    const left = until - Date.now();
    if (left < 1200) break;
    let t = '';
    try { t = await tget(x.make(url), { timeout: left }); } catch (e) { continue; }
    const str = String(t || '').trim();
    if (str.length > minLen && !looksDead(str) && !/^<(!doctype|html)/i.test(str)) { spendNow(x); lastChannel = x.label; return str; }
  }
  return '';
}

const stripHtml = t => String(t).replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<[^>]+>/g, ' ').replace(/[ \t]{2,}/g, ' ').replace(/\n{2,}/g, '\n').trim();

/* имя предмета из вопроса: «Сравни Comet и Dia» -> ['Comet','Dia'] */
const STOPEN = new Set(['The','This','That','What','Why','How','Compare','Best','Top','And','Or','Of','Is','Are','vs',
  'Что','Как','Почему','Кто','Этот','Она','Они','Это','Один','Москва','Завтра','Сегодня','Вчера','Привет']);
function entities(q) {
  const raw = String(q || '').match(/«[^»]{2,40}»|["'`][A-Za-zА-Яа-я0-9 .-]{2,40}["'`]|[A-Z][A-Za-z0-9+._-]{1,24}/g) || [];
  const out = [];
  for (let w of raw) {
    w = w.replace(/[«»]/g, '');
    if (STOPEN.has(w) || out.some(o => o.toLowerCase() === w.toLowerCase())) continue;
    out.push(w);
  }
  return out.slice(0, 3);
}
/* чистим запрос для поисковика: «сравни X и Y: что лучше» -> «X Y сравнение» */
function cleanQuery(q) {
  let t = String(q || '').toLowerCase()
    .replace(/^(сравни|сравнить|сравнение|что|кто|как|почему|зачем|объясни|расскажи|покажи|найди|скажи|мне|пожалуйста)[\s:,-]*/g, '')
    .replace(/\b(что лучше|что выбрать|чем отличается|в чём разница|лучше всего|и почему|на 3 дня|сегодня)|лучше\b/gi, ' ')
    .replace(/^(в|на|для|о|об|про)\s+/i, '')
    .replace(/\s{2,}/g, ' ').trim().replace(/[?:.,;]+$/, '');
  return (t || String(q || '')).slice(0, 70);
}

/* ============================================================
   ИНСТРУМЕНТЫ — настоящие, живые, без ключей
   Каждый возвращает {ok, text, items, sources}
   ============================================================ */
const R = (text, extra = {}) => ({ ok: true, text, ...extra });

/* ============================================================
   ССЫЛКИ ИЗ СТРАНИЦ — Jina отдаёт markdown, cors.dev/AllOrigins — сырой HTML.
   Раньше парсился только markdown, поэтому живой прокси давал пустой поиск.
   ============================================================ */
const JUNKURL = /duckduckgo\.|bing\.com\/|microsoft|jina\.ai|marginalia|google\.|yandex\.|apps\.apple\.com\/app\/\S*$|\.(png|jpg|jpeg|css|svg|ico|pdf|zip)$/i;
const JUNKTXT = /skip to|explore|log in|sign in|sign up|privacy|terms of|help center|navigation|главная|войти|регистрац|промокод|coupon|discount|softonic|скачать apk/i;
function normUrl(href, base) {
  let u = '';
  try { u = new URL(href, base).href; } catch (e) { return ''; }
  const du = u.match(/[?&]uddg=([^&]+)/);           // редирект-ссылки DuckDuckGo
  if (du) { try { u = decodeURIComponent(du[1]); } catch (e) {} }
  return /^https?:\/\//i.test(u) ? u : '';
}
function mdLinks(t) {
  const out = [];
  const re = /\[([^\]]{7,130})\]\((https?:\/\/[^)\s]+)\)/g;
  let m;
  while ((m = re.exec(t))) {
    const url = normUrl(m[2], 'https://jina.ai/'), title = m[1].trim();
    if (!url || title.length < 12 || JUNKURL.test(url) || JUNKTXT.test(title)) continue;
    out.push({ title: title.slice(0, 120), snippet: '', url });
    if (out.length >= 12) break;
  }
  return out;
}
function htmlLinks(html, base) {
  let doc;
  try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch (e) { return []; }
  const out = [], seen = new Set();
  const hot = [...doc.querySelectorAll('a.result__a, a.result-link, h2 a, h3 a, a[class*="title"]')];
  for (const a of hot.concat([...doc.querySelectorAll('a[href]')])) {
    if (out.length >= 12) break;
    const href = a.getAttribute('href') || '';
    if (!href || href.charAt() === '#' || /^javascript:/i.test(href)) continue;
    const url = normUrl(href, base);
    if (!url || host(url) === host(base) || JUNKURL.test(url)) continue;
    const title = (a.textContent || '').replace(/\s+/g, ' ').trim();
    if (title.length < 14 || JUNKTXT.test(title) || seen.has(url)) continue;
    seen.add(url);
    let sn = '';
    const box = a.closest ? (a.closest('li,div,article') || a.parentElement) : null;
    if (box) {
      const s2 = box.querySelector('[class*="snippet"],[class*="desc"],.s');
      sn = (s2 ? s2.textContent : '').replace(/\s+/g, ' ').trim();
    }
    out.push({ title: title.slice(0, 120), snippet: sn.slice(0, 220), url });
  }
  return out;
}
function pickItems(items) {
  const byHost = {};
  return (items || []).filter(x => x && x.url)
    .filter(x => (byHost[host(x.url)] = (byHost[host(x.url)] || 0) + 1) <= 2).slice(0, 5);
}
function fromItems(items, via) {
  const text = items.map((x, i) => `[${i + 1}] ${x.title}${x.snippet ? ' — ' + x.snippet.slice(0, 170) : ''} — ${x.url}`).join('\n');
  return R(text, { items, sources: items.map(x => ({ title: x.title.slice(0, 60), url: x.url })), via });
}

/* ============================================================
   СПРАВОЧНИКИ — CORS открыт, ключа нет ни у кого. Это подстраховка
   точности на случай, когда Jina в 429, а прокси лежат: ссылки настоящие.
   ============================================================ */
async function kbSearch(q, timeout = 6000) {
  const words = cleanQuery(q);
  const tech = /код|функц|скрипт|ошибк|баг|python|javascript|typescript|react|node|sql|regex|api|алгоритм|библиотек|npm|docker|linux|сервер/i.test(q);
  const sci = /исслед|наук|теори|метод|стать|paper|медицин|биолог|физик|хим|астроном|вакцин|болезн|лечен|клинич|эколог|истор/i.test(q);
  const media = /приложен|программ|игра|фил|мульт|сериал|актёр|режис|музык|grup|album|книг|автор|писател|подкаст/i.test(q);
  const jobs = [];
  if (tech) jobs.push(['Stack Overflow', async () => {
    const j = await jget('https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&site=stackoverflow&pagesize=4&q=' + enc(words), { timeout });
    return (j.items || []).filter(x => x.title).map(x => ({ title: x.title, snippet: (x.tags || []).slice(0, 4).join(', ') + (x.score ? ' · +' + x.score : ''), url: x.link }));
  }]);
  if (sci) jobs.push(['OpenAlex', async () => {
    const j = await jget('https://api.openalex.org/works?search=' + enc(words) + '&per-page=4&select=display_name,doi,publication_year,cited_by_count', { timeout });
    return (j.results || []).filter(x => x.display_name).map(x => ({
      title: x.display_name, snippet: (x.publication_year || '') + (x.cited_by_count ? ' · цит. ' + x.cited_by_count : ''),
      url: x.doi ? 'https://doi.org/' + String(x.doi).replace(/^https?:\/\/doi\.org\//, '') : 'https://openalex.org/works?search=' + enc(x.display_name),
    }));
  }]);
  if (media) jobs.push(['iTunes', async () => {
    const j = await jget('https://itunes.apple.com/search?term=' + enc(words) + '&limit=4&entity=software,app,musicTrack,movie', { timeout });
    return (j.results || []).filter(x => x.trackName && x.trackViewUrl).map(x => ({
      title: x.trackName, snippet: [x.artistName || x.primaryGenreName, (x.userRatingCount ? 'оценок ' + x.userRatingCount : '')].filter(Boolean).join(', '),
      url: x.trackViewUrl,
    }));
  }]);
  if (media || !tech) jobs.push(['Open Library', async () => {
    const j = await jget('https://openlibrary.org/search.json?q=' + enc(words) + '&limit=4&fields=title,author_name,key,first_publish_year', { timeout });
    return (j.docs || []).filter(x => x.title && x.key).map(x => ({
      title: x.title, snippet: ((x.author_name || [])[0] || '') + (x.first_publish_year ? ' · ' + x.first_publish_year : ''),
      url: 'https://openlibrary.org' + x.key,
    }));
  }]);
  const res = await Promise.all(jobs.map(async ([label, fn]) => {
    try { return [label, (await fn()) || []]; } catch (e) { return [label, []]; }
  }));
  const items = [];
  for (const [label, list] of res) {
    for (const x of list.slice(0, 3)) {
      if (x.url && !items.some(i => i.url === x.url)) items.push(Object.assign({ from: label }, x));
    }
  }
  const picked = pickItems(items);
  if (picked.length < 1) return { ok: false, text: 'справочники молчат' };
  return fromItems(picked, picked.map(x => x.from).filter((v, i, a) => a.indexOf(v) === i).join(' + '));
}
/* второй рендерер страниц: Firecrawl без ключа умеет POST, если GET-цепочка пуста */
async function tryFirecrawl(u, timeout = 9000) {
  try {
    const r = await req('https://api.firecrawl.dev/v2/scrape', {
      method: 'POST', timeout, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: u, formats: ['markdown'] }),
    });
    if (!r.ok) return '';
    const j = await r.json();
    const t = (j && j.data && (j.data.markdown || j.data.html)) || '';
    return looksDead(t) ? '' : String(t);
  } catch (e) { return ''; }
}

const TOOLS = {
  /* --- поиск по Википедии: лучший бесплатный источник фактов --- */
  wiki: {
    icon: '📚', name: 'wiki', args: 'запрос',
    async run(q) {
      const out = [];
      let why = '';
      const ents = entities(q);
      const words = cleanQuery(q);
      const needles = ents.length ? ents : [words];
      for (const lang of ['ru', 'en']) {
        try {
          const queries = ents.length ? ents.map(e => e + ' ' + (lang === 'ru' ? 'браузер программа сервис' : 'browser app')) : [words];
          for (const one of queries.slice(0, 2)) {
          const j = await jget(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc(one)}&srlimit=3&format=json&origin=*&srprop=snippet`);
          for (const it of j?.query?.search || []) {
            out.push({
              title: it.title,
              snippet: String(it.snippet || '').replace(/<[^>]+>/g, ''),
              url: `https://${lang}.wikipedia.org/wiki/${enc(it.title.replace(/ /g, '_'))}`,
            });
          }
          }
          if (out.length >= 3) break;
        } catch (e) { why = e.name === 'AbortError' ? 'таймаут' : e.message || 'сбой'; }
      }
      // запасной факт-канал: мгновенные ответы DuckDuckGo (CORS открыт, без ключа)
      if (!out.length) {
        try {
          const j = await jget(`https://api.duckduckgo.com/?q=${enc(needles[0])}&format=json&no_html=1&skip_disambig=1&no_redirect=1`);
          if (j && (j.AbstractText || j.Answer)) {
            out.push({ title: j.Heading || q, snippet: j.AbstractText || String(j.Answer), url: j.AbstractURL || 'https://duckduckgo.com/' });
          }
          for (const t of (j?.RelatedTopics || []).slice(0, 3)) {
            if (t && t.Text && t.FirstURL) out.push({ title: String(t.Text).split(' - ')[0].slice(0, 70), snippet: String(t.Text).slice(0, 220), url: t.FirstURL });
          }
        } catch (e) { why += ' / ddg: ' + (e.message || 'сбой'); }
      }
      if (!out.length) return { ok: false, text: ents.length ? 'в справочниках нет статей про ' + ents.join(' / ') : 'это не справочный вопрос — идём через веб' + (why ? ' (' + why + ')' : '') };
      return R(out.map((x, i) => `[${i + 1}] ${x.title}: ${x.snippet}`).join('\n'),
        { items: out, sources: out.map(x => ({ title: x.title, url: x.url })) });
    },
  },

    /* --- чтение любого URL: markdown от Jina или сырой HTML через cors.dev, текст вытаскиваем сами --- */
  read: {
    icon: '📄', name: 'read', args: 'url',
    async run(url) {
      const u = /^https?:\/\//i.test(url) ? url : 'https://' + url;
      let txt = await viaProxy(u, 15000, 150);
      if (!txt) txt = await tryFirecrawl(u);
      if (/<[a-z!]/i.test(txt)) txt = stripHtml(txt).replace(/\s+/g, ' ');
      txt = String(txt || '').trim();
      if (txt.length < 120) return { ok: false, text: 'Страница не читается: ' + host(u) + (tripped().length ? ' (прокси: ' + tripped().join(', ') + ' — лежат)' : '') };
      return R(txt.slice(0, 4000), { sources: [{ title: host(u), url: u }], items: [{ title: host(u), snippet: txt.slice(0, 260), url: u }], via: lastChannel });
    },
  },

  /* --- веб-поиск: любой живой канал, а не только Jina; отдаёт реальные ссылки --- */
  web: {
    icon: '🔍', name: 'web', args: 'запрос',
    async run(q) {
      const deadline = Date.now() + 14000;      // суммарно не больше 14 секунд
      const words = cleanQuery(q);
      const engines = [
        { label: 'DDG', url: 'https://html.duckduckgo.com/html/?q=' + enc(words) },
        { label: 'DDG-lite', url: 'https://lite.duckduckgo.com/lite/?q=' + enc(words) },
        { label: 'Mojeek', url: 'https://www.mojeek.com/search?q=' + enc(words) },
        { label: 'Marginalia', url: 'https://search.marginalia.nu/search?query=' + enc(q) },
      ];
      let best = null, tried = 0;
      for (const en of engines) {
        if (tried >= 7 || Date.now() > deadline - 2500) break;
        for (const x of PROXIES) {
          if (tried >= 7 || Date.now() > deadline - 2500) break;
          if (!alive(x.id) || !budgetOk(x)) continue;
          const left = Math.min(deadline - Date.now(), x.cap);
          if (left < 2200) continue;
          tried++;
          let t = '';
          try { t = await tget(x.make(en.url), { timeout: left }); }
          catch (e) { mark(x.id, false); continue; }
          if (!t) continue;
          if (looksDead(t)) { mark(x.id, false); continue; }
          mark(x.id, true); spendNow(x);
          const items = pickItems(/<[a-z!]/i.test(t) ? htmlLinks(t, en.url) : mdLinks(t));
          const uniq = new Set(items.map(i => host(i.url))).size;
          if (items.length >= 2 && uniq >= 2) return fromItems(items, x.label + ' · ' + en.label);
          if (!best || items.length > best.items.length) best = { items, via: x.label + ' · ' + en.label };
        }
      }
      if (best && best.items.length >= 2) return fromItems(best.items, best.via);
      const kb = await kbSearch(q, Math.max(2500, Math.min(6000, deadline - Date.now())));
      if (kb.ok) return kb;
      return best && best.items.length ? fromItems(best.items, best.via) : { ok: false, text: 'веб-поиск не отдал результатов' };
    },
  },

  /* --- справочники без ключей: то, что остаётся живым при мёртвых прокси --- */
  kb: {
    icon: '📖', name: 'kb', args: 'запрос',
    async run(q) { return kbSearch(q, 7000); },
  },

  /* --- погода: open-meteo, бесплатно, без ключа, живые данные --- */
  weather: {
    icon: '🌤', name: 'weather', args: 'город',
    async run(city) {
      // пользователь пишет в любом падеже: «погода в Москве», «в Казани»
      const raw = String(city || '').replace(/^(в|для|про|на)\s+/i, '').trim();
      const ALIAS = { спб: 'Санкт-Петербург', питер: 'Санкт-Петербург', мск: 'Москва', екб: 'Екатеринбург', нск: 'Новосибирск', кдн: 'Краснодар', нн: 'Нижний Новгород', уфа: 'Уфа', крм: 'Крым' };
      const low = raw.toLowerCase();
      const forms = Object.keys(ALIAS).some(a => low === a || low.startsWith(a + ' ')) ? [ALIAS[low.split(' ')[0]] || raw, raw] : [raw];
      const cut = [
        ['е', ['а', 'я', '']], ['и', ['ь', 'я', '']], ['у', ['', 'а']], ['ам', ['а']], ['ях', ['']], ['ов', ['']],
      ];
      for (const [end, alt] of cut) if (raw.toLowerCase().endsWith(end)) for (const a of alt) forms.push(raw.slice(0, raw.length - end.length) + a);
      let g = null, tried = [];
      for (const f of [...new Set(forms)].slice(0, 4)) {
        if (!f) continue;
        tried.push(f);
        try {
          const geo = await jget(`https://geocoding-api.open-meteo.com/v1/search?name=${enc(f)}&count=1&language=ru&format=json`);
          g = geo?.results?.[0];
          if (g) break;
        } catch (e) {}
      }
      if (!g) return { ok: false, text: 'город не опознан: ' + tried.join(', ') };
      let f;
      try { f = await jget(`https://api.open-meteo.com/v1/forecast?latitude=${g.latitude}&longitude=${g.longitude}&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3&format=json`); } catch (e) { return { ok: false, text: 'Прогноз не пришёл' }; }
      const c = f.current || {};
      const d = (f.daily?.time || []).map((day, i) => `${day}: ${Math.round(f.daily.temperature_2m_max[i])}° / ${Math.round(f.daily.temperature_2m_min[i])}°, осадки ${f.daily.precipitation_probability_max?.[i] ?? 0}%`);
      const text = `${g.name}${g.country ? ', ' + g.country : ''}: ${Math.round(c.temperature_2m)}° (ощущается ${Math.round(c.apparent_temperature)}°), влажность ${c.relative_humidity_2m}%, ветер ${Math.round(c.wind_speed_10m)} км/ч\nПо дням:\n` + d.join('\n');
      return R(text, { sources: [{ title: 'open-meteo.com', url: 'https://open-meteo.com/' }] });
    },
  },

  /* --- курсы крипты: coingecko, без ключа --- */
  crypto: {
    icon: '💱', name: 'crypto', args: 'монета',
    async run(q) {
      const MAP = { btc: 'bitcoin', биткоин: 'bitcoin', bitcoin: 'bitcoin', eth: 'ethereum', эфириум: 'ethereum', ethereum: 'ethereum', эфир: 'ethereum', sol: 'solana', solana: 'solana', ton: 'the-open-network', xmr: 'monero', doge: 'dogecoin' };
      const s = String(q).toLowerCase();
      const ids = Object.keys(MAP).filter(k => s.includes(k)).map(k => MAP[k]);
      const list = ids.length ? [...new Set(ids)] : ['bitcoin', 'ethereum', 'solana', 'the-open-network'];
      let j;
      try { j = await jget(`https://api.coingecko.com/api/v3/simple/price?ids=${list.join(',')}&vs_currencies=usd,rub&include_24hr_change=true`); } catch (e) { return { ok: false, text: 'CoinGecko недоступен' }; }
      if (!j || !Object.keys(j).length) return { ok: false, text: 'Данных нет' };
      const names = { bitcoin: 'Bitcoin', ethereum: 'Ethereum', solana: 'Solana', 'the-open-network': 'TON', dogecoin: 'Dogecoin', monero: 'Monero' };
      const lines = Object.entries(j).map(([k, v]) => `${names[k] || k}: $${num(v.usd, v.usd < 1 ? 4 : 0)} · ${num(v.rub)} ₽ · 24ч ${v.usd_24h_change >= 0 ? '+' : ''}${num(v.usd_24h_change, 2)}%`);
      return R(lines.join('\n'), { sources: [{ title: 'coingecko.com', url: 'https://www.coingecko.com/' }] });
    },
  },

  /* --- код и библиотеки: живой GitHub --- */
  github: {
    icon: '🐙', name: 'github', args: 'запрос',
    async run(q) {
      let j;
      try { j = await jget(`https://api.github.com/search/repositories?q=${enc(q)}&sort=stars&order=desc&per_page=5`); } catch (e) { return { ok: false, text: 'GitHub недоступен' }; }
      const items = (j?.items || []).map(x => ({ title: x.full_name, snippet: `${x.stargazers_count}★ · ${x.description || 'без описания'}`, url: x.html_url }));
      if (!items.length) return { ok: false, text: 'Ничего не нашёл на GitHub' };
      return R(items.map((x, i) => `[${i + 1}] ${x.title}: ${x.snippet}`).join('\n'), { items, sources: items.map(x => ({ title: x.title, url: x.url })) });
    },
  },

  /* --- что обсуждают: Hacker News --- */
  hn: {
    icon: '🗣', name: 'hn', args: 'тема',
    async run(q) {
      let j;
      try { j = await jget(`https://hn.algolia.com/api/v1/search?query=${enc(q)}&tags=story&hitsPerPage=5`); } catch (e) { return { ok: false, text: 'HN недоступен' }; }
      const items = (j?.hits || []).filter(h => h.title).map(h => ({ title: h.title, snippet: `${h.points} очков, ${h.num_comments} комментариев`, url: h.url || `https://news.ycombinator.com/item?id=${h.objectID}` }));
      if (!items.length) return { ok: false, text: 'На HN пусто по этой теме' };
      return R(items.map((x, i) => `[${i + 1}] ${x.title} — ${x.snippet}`).join('\n'), { items, sources: items.map(x => ({ title: host(x.url), url: x.url })) });
    },
  },

  /* --- новости: Google News RSS через прокси, реально свежие --- */
  news: {
    icon: '📰', name: 'news', args: 'тема',
    async run(q) {
      const url = `https://news.google.com/rss/search?q=${enc(q + ' when:14d')}&hl=ru&gl=RU&ceid=RU:ru`;
      let xml = await viaProxy(url, 13000, 120);
      if (xml && !xml.includes('<item')) xml = stripHtml(xml);
      if (!xml || !xml.includes('<item')) return { ok: false, text: 'Новости не пришли' };
      const items = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].slice(0, 6).map(m => {
        const b = m[1];
        const t = (b.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/) || [])[1] || '';
        const l = (b.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
        const d = (b.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || [])[1] || '';
        return { title: t.trim(), snippet: d.trim(), url: l.trim() };
      }).filter(x => x.title);
      if (!items.length) {
        const re = /\[([^\]]{10,140})\]\((https?:\/\/[^)\s]+)\)/g;
        let m;
        while ((m = re.exec(xml))) {
          const url = m[2];
          if (/news\.google|google\.com\/$|\.(png|jpg|css|svg|ico)/i.test(url)) continue;
          const title = m[1].trim();
          if (title.length < 12 || /google|помощь|услов/i.test(title)) continue;
          items.push({ title, snippet: 'через reader', url });
          if (items.length >= 6) break;
        }
      }
      if (!items.length) return { ok: false, text: 'Новости не распались' };
      return R(items.map((x, i) => `[${i + 1}] ${x.title} (${x.snippet})`).join('\n'), { items, sources: items.map(x => ({ title: host(x.url) || 'news.google.com', url: x.url })) });
    },
  },

  /* --- калькулятор: честная математика, не на глаз --- */
  calc: {
    icon: '🧮', name: 'calc', args: 'числа или текст',
    run(expr) {
      const raw = String(expr).replace(/\u00a0/g, ' ');
      const N = '(\\d+(?:[.,]\\d+)?)';
      const rx = t => new RegExp(t, 'i');
      let clean = '', how = '';
      const pct = raw.match(rx(N + '\\s*%[^%]{0,24}?' + N));
      if (pct) { clean = '(' + pct[1].replace(',', '.') + '/100)*(' + pct[2].replace(',', '.') + ')'; how = 'процент от числа'; }
      else {
        const ops = [
          ['разность', N + '\\s*(?:минус|вычести|отнять|-)\\s*' + N, '-'],
          ['произведение', N + '\\s*(?:умножить на|умножить|перемножить|в квадрате|\\*|x)\\s*' + N, '*'],
          ['частное', N + '\\s*(?:разделить|раздели|делим на|поделить|/)\\s*' + N, '/'],
          ['сумма', N + '\\s*(?:плюс|и|прибавить|\\+)\\s*' + N, '+'],
        ];
        for (const [name, pat, sign] of ops) {
          const m = raw.match(rx(pat));
          if (m) { clean = m[1].replace(',', '.') + sign + '(' + m[2].replace(',', '.') + ')'; how = name; break; }
        }
        if (!clean) {
          const sq = raw.match(rx(N + '\\s*(?:в квадрате|квадрат)'));
          const perc = raw.match(rx('(?:процент|percent)\\s*(?:из|от)\\s*' + N + '\\s*(?:годов|в год|годовых)'));
          if (sq) { clean = sq[1].replace(',', '.') + '**2'; how = 'квадрат'; }
          else if (perc) { clean = perc[1].replace(',', '.') + '/100'; how = 'доля в десятичном виде'; }
          else clean = (raw.match(/[-+*/()\d.,%\s]{3,}/g) || ['']).join('').replace(/[^0-9+\-*/().%\s]/g, '');
        }
      }
      clean = clean.replace(/\s+/g, '').replace(/(\d+(?:\.\d+)?)%/g, '($1/100)').replace(/(\d)\.(\d)$/, '$1.$2');
      if ((clean.match(/\d/g) || []).length < 2 && !/\*\*/.test(clean)) return { ok: false, text: 'Не вижу, что считать: нужно выражение или два числа' };
      try {
        const v = Function('"use strict";return (' + clean + ')')();
        if (typeof v !== 'number' || !isFinite(v)) return { ok: false, text: 'Не число' };
        return R((how ? how + ' · ' : '') + clean + ' = ' + num(v, 6), { calc: { clean, value: v } });
      } catch (e) { return { ok: false, text: 'Не смог разобрать выражение' }; }
    },
  },

  /* --- запуск JavaScript прямо в браузере --- */
  js: {
    icon: '▶️', name: 'js', args: 'код',
    run(code) {
      const logs = [];
      const con = { log: (...a) => logs.push(a.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' ')), error: (...a) => logs.push('⚠ ' + a.join(' ')), warn: (...a) => logs.push('• ' + a.join(' ')) };
      try {
        const res = Function('console', '"use strict";' + code)({ ...con });
        const out = logs.join('\n') + (res !== undefined ? `\n→ ${typeof res === 'object' ? JSON.stringify(res) : res}` : '');
        return R((out || '(без вывода)').slice(0, 1500), { code });
      } catch (e) { return { ok: false, text: 'Исключение: ' + e.message, code }; }
    },
  },

  /* --- дата и время: без гадания --- */
  time: {
    icon: '🕒', name: 'time', args: 'пусто или "до 2027-01-01"',
    run(arg) {
      const now = new Date();
      let text = `Сейчас ${now.toLocaleString('ru-RU')} (${Intl.DateTimeFormat().resolvedOptions().timeZone})`;
      const m = String(arg || '').match(/(\d{4})-(\d{2})-(\d{2})/);
      if (m) {
        const t = new Date(+m[1], +m[2] - 1, +m[3]);
        const days = Math.round((t - now) / 86400000);
        text += `. До ${t.toLocaleDateString('ru-RU')} ${days > 0 ? days + ' дн.' : days < 0 ? -days + ' дн. назад' : 'сегодня'}`;
      }
      return R(text);
    },
  },

  /* --- картинки: бесплатная генерация --- */
  image: {
    icon: '🎨', name: 'image', args: 'описание',
    run(p) {
      const q = String(p || '').trim();
      if (!q) return { ok: false, text: 'Нужно описание картинки' };
      const url = `https://image.pollinations.ai/prompt/${enc(q)}?width=768&height=512&nologo=true&seed=${Math.floor(Math.random() * 99999)}`;
      return R('Картинка готова', { image: { url, prompt: q }, sources: [{ title: 'pollinations.ai', url: 'https://pollinations.ai/' }] });
    },
  },

  /* --- пишет код моделью и тут же исполняет его в браузере --- */
  build: {
    icon: '⚡', name: 'build', args: 'задача кодом',
    async run(q) {
      const txt = await callModel('coder', 'Напиши решение на JavaScript: одна функция и сразу её вызов через console.log. Только один ```блок кода, без пояснений. Задача: ' + q, ctxFromMemory(), { timeout: 22000 });
      if (!txt) return { ok: false, text: 'модель не дала код' };
      const code = ((txt.match(/```(?:javascript|js)?\n?([\s\S]*?)```/) || [null, txt])[1] || '').trim();
      if (!code) return { ok: false, text: 'код не извлёкся' };
      const res = TOOLS.js.run(code);
      return R('код:\n' + code.slice(0, 900) + '\n\nвывод: ' + res.text, { code, out: res.text, ranOk: res.ok });
    },
  },

  /* --- память --- */
  remember: {
    icon: '🧷', name: 'remember', args: 'факт',
    run(t) {
      const text = String(t || '').trim();
      if (!text) return { ok: false, text: 'Пусто' };
      state.memory.unshift({ id: uid(), text, tag: 'память' });
      state.memory = state.memory.slice(0, 60); save();
      return R('Записал в память: ' + text);
    },
  },

  /* --- файл: реальная отдача документа --- */
  file: {
    icon: '💾', name: 'file', args: 'текст',
    run(t) {
      const text = String(t || '').trim();
      if (!text) return { ok: false, text: 'Нечего сохранять' };
      return R('Файл готов к скачиванию', { file: { name: 'puls-' + Date.now() + '.md', text } });
    },
  },
};

/* ============================================================
   ПЛАНИРОВЩИК: сам решает, кого звать и что дёргать
   ============================================================ */
const URLRE = /https?:\/\/[^\s"')<>]+|[a-z0-9-]+\.(com|org|net|io|ai|ru|dev|app|me)\/\S*/i;
/* \b в JS не понимает кириллицу — своя граница слова через \p{L} */
const W = (...ws) => new RegExp('(?:^|[^\\p{L}\\p{N}])(?:' + ws.join('|') + ')(?![\\p{L}\\p{N}])', 'iu');

const ROUTES = [
  { id: 'read', test: q => URLRE.test(q), steps: [{ tool: 'read', arg: q => (q.match(URLRE) || [q])[0] }], keys: ['researcher', 'reason'], label: 'читаю страницу' },
  { id: 'image', test: q => /нарисуй|картинк|изображени|логотип|постер|обои|wallpaper/i.test(q), steps: [{ tool: 'image', arg: q => q.replace(/.*(нарисуй|сгенерируй|создай|покажи мне|покажи)/i, '').replace(/^[\s,:-]*(картинк[уой]?|изображени[её]|обои)[\s,:-]*/i, '').trim() || q }], keys: ['writer'], label: 'генерирую картинку' },
  { id: 'remember', test: q => /^(запомни|запиши|не забудь|имей в виду)/i.test(q), steps: [{ tool: 'remember', arg: q => q.replace(/^(запомни|запиши|не забудь|имей в виду)[\s:,-]*/i, '') }], keys: ['writer'], label: 'кладу в память' },
  { id: 'weather', test: q => /погод|температур|дождь|дожд[ея]|снег|жарко|холодно|градус|прогноз|метео/i.test(q), steps: [{ tool: 'time' }, { tool: 'weather', arg: q => (q.match(/(?:в|для|про)\s+([А-ЯЁа-яё\w-]+)/) || [null, ''])[1] || 'Москва' }], keys: ['researcher', 'reason'], label: 'живая погода' },
  { id: 'crypto', test: q => /битко|эфир|крипт|монет|курс[ыа]?\s+(валют|битко|крипт)|рынок/i.test(q) || W('eth', 'ton', 'sol', 'btc', 'bitcoin', 'ethereum', 'solana').test(q), steps: [{ tool: 'crypto' }, { tool: 'news', arg: q => 'crypto market ' + (q.match(/биткоин|bitcoin|эфир|ethereum|solana|ton/i) || [''])[0] }], keys: ['researcher', 'reason'], label: 'курсы и новости рынка' },
  { id: 'news', test: q => /новост|что случилось|последн\w+ (новост|событ)|свеж|дайджест/i.test(q), steps: [{ tool: 'time' }, { tool: 'news' }, { tool: 'wiki', arg: q => q.replace(/.*(новост[аи]?|дайджест|последн[ие]х?\s+новост[аи]?)\s*(про|о)?\s*/i, '').slice(0, 50) || 'artificial intelligence' }], keys: ['researcher', 'reason'], label: 'свежие источники' },
  { id: 'hn', test: q => /hacker news|что обсужда|комментатор|реддит|reddit/i.test(q) || W('hn').test(q), steps: [{ tool: 'hn' }, { tool: 'wiki', arg: q => q.replace(/.*(что обсуждают|hacker news|hn|про|о том)/i, '').slice(0, 50) || 'artificial intelligence' }], keys: ['reason', 'researcher'], label: 'что говорит инженерное сообщество' },
  { id: 'github', test: q => /github|гитхаб|репозитори|библиотек|пакет|звёзд|исходник|open source|фреймворк|скачать/i.test(q) || W('npm').test(q), steps: [{ tool: 'github', arg: q => q.replace(/.*(найди|топ|лучши\w+|каки\w+|покажи)/i, '').replace(/\bна (github|гитхаб)\b/gi, '').replace(/(топ |лучши\w+ )/i, '').replace(/\bдля\b/g, ' ').replace(/\b(библиотек|библиотеки|пакет\w*|инструмент\w*)\b/gi, '$1').trim() || q }], keys: ['coder', 'reason'], label: 'ищу реальные репозитории' },
  { id: 'build', test: q => /запусти|выполни|исполни|проверь код|протестиру|покажи вывод/i.test(q), steps: [{ tool: 'build' }], keys: ['coder', 'reason'], label: 'пишу код и исполняю его' },
  { id: 'code', test: q => (/функц|скрипт|javascript|typescript|python|sql|regex|алгоритм|баг|ошибк|класс/i.test(q) || W('код', 'api', 'метод').test(q)) && !/объясни|как работает|что такое|простыми словами|почему|почему/i.test(q), steps: [{ tool: 'github', arg: q => q.slice(0, 60) }, { tool: 'kb', arg: q => q.slice(0, 70), label: 'справочники' }], keys: ['coder', 'reason'], label: 'код + существующие решения' },
  { id: 'compare', test: q => /сравн|что лучше|рейтинг|выбрать|дешевле|чем отличается/i.test(q) || W('vs', 'топ', 'или').test(q), steps: [{ tool: 'wiki', arg: q => entsArg(q) }, { tool: 'web', arg: q => entWords(q) }], keys: ['reason', 'researcher'], label: 'сравниваю по источникам' },
  { id: 'math', test: q => /\d\s*[-+*/]\s*\d|посчитай|сколько будет|процент|\d+\s*%|\d+\s*(usd|\$|€|₽)/i.test(q), steps: [{ tool: 'calc' }], keys: ['reason'], label: 'считаю точно' },
  { id: 'research', test: q => /как работает|почему|зачем|объясни|что такое|кто такой|история|наука|технолог|из чего|чем отличается/i.test(q), steps: [{ tool: 'wiki' }, { tool: 'web', arg: q => entWords(q) }], keys: ['reason', 'researcher'], label: 'факты из источников' },
  { id: 'default', test: () => true, steps: [{ tool: 'wiki', arg: q => entsArg(q) }, { tool: 'web', arg: q => entWords(q) }], keys: ['reason', 'writer'], label: 'думаю' },
];

/* для маршрутов: wiki берём только если в вопросе есть имя, иначе шаг пропускаем */
const entsArg = q => entities(q).join(', ');
const entWords = q => { const e = entities(q); return e.length ? e.join(' vs ') + ' ' + cleanQuery(q).slice(0, 28) : cleanQuery(q); };

function classify(q) {
  for (const r of ROUTES) if (r.test(q)) return r;
  return ROUTES[ROUTES.length - 1];
}

const SMALLTALK = /^(привет|здравств|хай|ку|доброе утро|добрый день|добрый вечер|спасибо|что умеешь|кто ты|помощь|help)(?![\p{L}])/iu;

/* --- план: сначала правило, потом модель уточняет аргументы --- */
async function makePlan(q) {
  const route = classify(q);
  const plan = [{ tool: 'time', silent: true }];
  for (const st of route.steps) {
    if (st.tool === 'time') continue;
    plan.push({ tool: st.tool, silent: !!st.silent, arg: typeof st.arg === 'function' ? st.arg(q) : q });
  }
  // модель может добавить второй угол атаки — это уже настоящий агент
  if (state.settings.deep && !state.sideNope && netPenalty < 3 && laneQueue(9000).ready.length && !['read', 'math', 'image', 'remember', 'build', 'weather', 'crypto'].includes(route.id) && q.length > 24) {
    const hint = await callModel('reason',
      `Вопрос: ${q}\nУже будут вызваны инструменты: ${plan.map(p => p.tool).join(', ')}.\nЕсли нужен ещё ОДИН вызов из этого списка: wiki, news, hn, github, crypto, weather, web, read — верни строку "tool|аргумент". Если не нужен — верни "нет". Только одна строка.`,
      '', { timeout: 11000, deadline: 11000, min: 2, nowait: true });
    const m = (hint || '').match(/(wiki|news|hn|github|crypto|weather|web|read|kb)\s*\|\s*(.+)/i);
    if (m && !plan.some(p => p.tool === m[1].toLowerCase())) plan.push({ tool: m[1].toLowerCase(), arg: m[2].trim().slice(0, 80) });
  }
  return { route, plan: plan.slice(0, 5) };
}

/* ============================================================
   СБОР ДАННЫХ — цикл агента с живым трейсом
   ============================================================ */
async function gather(q, plan, onEvent) {
  const evidence = [];
  for (const step of plan) {
    if (abort) break;
    if (netPenalty >= 5 && !['time', 'calc', 'js', 'remember', 'file', 'image'].includes(step.tool)) break;
    if (['web', 'read', 'news'].includes(step.tool) && tripped().length >= 2) {
      onEvent({ icon: TOOLS[step.tool].icon, name: step.tool, arg: String(step.arg || '').slice(0, 70), status: 'fail', ms: 0, note: 'канал чтения лежат — пропускаю' });
      continue;
    }
    const tool = TOOLS[step.tool];
    if (!tool) continue;
    if (step.arg === '' ) { onEvent({ icon: tool.icon, name: tool.name, arg: '', status: 'fail', ms: 0, note: 'шаг не нужен для этого вопроса' }); continue; }
    const t0 = Date.now();
    if (!step.silent) onEvent({ id: step.tool + uid(), icon: tool.icon, name: tool.name, arg: String(step.arg || '').slice(0, 70), status: 'run' });
    let res;
    const local = ['time', 'calc', 'js', 'image', 'remember', 'file'].includes(step.tool);
    try { res = await tool.run(step.arg || q); } catch (e) { res = { ok: false, text: local ? 'ошибка инструмента' : 'сбой сети' }; }
    if (!res.ok && !local) netPenalty++;
    const ms = Date.now() - t0;
    state.stats.tools++;
    if (res?.ok) {
      evidence.push({
        tool: tool.name, text: res.text, sources: res.sources || [], items: res.items || [],
        image: res.image, file: res.file, code: res.code, out: res.out, ranOk: res.ranOk,
      });
      if (step.silent) continue;
      onEvent({ icon: tool.icon, name: tool.name, arg: String(step.arg || '').slice(0, 70), status: 'ok', ms, note: (res.sources?.length ? res.sources.length + ' ист.' : 'ok') });
    } else if (!step.silent) {
      onEvent({ icon: tool.icon, name: tool.name, arg: String(step.arg || '').slice(0, 70), status: 'fail', ms, note: res?.text || 'нет данных' });
    }
  }
  state.stats.evidence += evidence.length;
  return evidence;
}

function evidenceBlock(ev) {
  const today = new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  if (!ev.length) return 'СЕГОДНЯ: ' + today;
  const parts = ev.map((e, i) => `--- ${e.tool} ---\n${e.text.slice(0, 1600)}`);
  const refs = [];
  ev.forEach(e => e.sources.forEach(s => { if (!refs.some(r => r.url === s.url)) refs.push(s); }));
  const refList = refs.slice(0, 8).map((s, i) => `[${i + 1}] ${s.title} — ${s.url}`).join('\n');
  const ran = ev.some(e => e.out);
  return `СЕГОДНЯ: ${today}.\nДАННЫЕ, СОБРАННЫЕ ИНСТРУМЕНТАМИ (единственный источник правды, не выдумывай сверх них):\n${parts.join('\n\n')}\n\nИСТОЧНИКИ:\n${refList}` +
    (ran ? `\n\nВАЖНО: блок «вывод» — результат РЕАЛЬНОГО исполнения кода в браузере. Если твои ожидания расходятся с ним, прав вывод, а не ты.` : '');
}

/* ============================================================
   КОНСИЛИУМ + самопроверка
   ============================================================ */
function overlap(a, b) {
  const w = s => new Set(String(s).toLowerCase().replace(/[^\wа-яё\s]/gi, ' ').split(/\s+/).filter(x => x.length > 4));
  const A = w(a), B = w(b);
  if (!A.size || !B.size) return 0;
  let c = 0; A.forEach(x => { if (B.has(x)) c++; });
  return Math.round(c / Math.min(A.size, B.size) * 100);
}

async function councilRun(q, ev, route, onEvent, onDelta) {
  const ctx = [evidenceBlock(ev), ctxFromMemory()].filter(Boolean).join('\n\n');
  let keys = route.keys.length ? route.keys : ['reason'];
  if (!state.settings.deep) keys = keys.slice(0, 1);
  const sourcesCount = ev.reduce((n, e) => n + (e.sources ? e.sources.length : 0), 0);
  const task = `Вопрос: ${q}\n\nИсточников данных: ${sourcesCount}. Сначала вывод в 1-2 строки, затем детали. Ссылки на данные помечай [1], [2]. Не добавляй фактов, которых нет в данных — если чего-то не знаешь, так и напиши.`;

  const t0 = Date.now();
  onEvent({ icon: '🧠', name: keys.length > 1 ? 'Консилиум' : POOL[keys[0]].label, status: 'run', arg: keys.map(k => POOL[k].icon + POOL[k].label).join(' + ') });

  let main = null;
  if (onDelta) {
    main = await callModelStream(keys[0], task, ctx, onDelta).catch(() => null);
    if (!main) main = await callModel(keys[0], task, ctx);
  } else {
    main = await callModel(keys[0], task, ctx);
  }
  // второй голос — только если главный ход реально ответил и бюджет ещё жив:
  // иначе это параллельный выстрел вхолостую по дневным лимитам
  const win = (state.lastBrain || '').split(' · ')[0];
  const only = LANES.find(l => l.label === win);
  const rest = [];
  if (only && main && main.length < 700) {
    for (const k of keys.slice(1)) {
      const t = await callModel(k, task, ctx, { lane: only.id, timeout: 9000, deadline: 9000, nowait: true }).catch(() => null);
      rest.push(t);
      break;                                  // одного подтверждения достаточно
    }
  } else { keys.slice(1).forEach(() => rest.push(null)); }
  const answers = [];
  if (main) answers.push({ key: keys[0], text: main });
  keys.slice(1).forEach((k, i) => { if (rest[i]) answers.push({ key: k, text: rest[i] }); });

  if (!answers.length && state.settings.deep) {
    // последний шанс: ждём освободившийся слот самого быстрого хода, а не сдаёмся
    const free = Math.max(0, ...LANES.map(l => (laneGap[l.id] || 0) + Math.min(l.gap, 12000) - Date.now()));
    if (free <= 13000) {
      for (const k of ['reason', 'researcher', 'writer', 'coder']) {
        const t = await callModel(k, task, ctx, { timeout: 15000, deadline: 15000, wait: 12000 }).catch(() => null);
        if (t) { answers.push({ key: k, text: t }); if (onDelta) onDelta(t); break; }
      }
    }
  }
  if (answers.length) state.sideNope = false;
  const who = state.lastBrain || 'ходы молчат';
  onEvent({ icon: '🧠', name: keys.length > 1 ? 'Консилиум' : POOL[keys[0]].label, status: answers.length ? 'ok' : 'fail', ms: Date.now() - t0,
    note: answers.length ? who + ' · ' + answers.length + ' голос' + (answers.length === 1 ? '' : 'а') : who + (lastModelError ? ' — ' + lastModelError : '') });
  return answers;
}

async function verify(q, draft, ev, answersCount) {
  if (!state.settings.deep || !ev.length || draft.length < 130) return null;
  if (!state.settings.key && answersCount < 2) return null; // сверка вторым проходом — только с ключом или вторым голосом
  const v = await callModel('reason',
    `Проверь черновик строго по данным. Отметь ТОЛЬКО: 1) утверждения, которых нет в данных, 2) противоречия с выводом инструментов. Формат: по строчке, без пояснений. Если всё подтверждается — верни одно слово ЧИСТО.\n\nЧЕРНОВИК:\n${draft.slice(0, 1200)}\n\nДАННЫЕ:\n${evidenceBlock(ev).slice(0, 1500)}`,
    '', { timeout: 12000 });
  if (!v || /ЧИСТО/i.test(v) && v.length < 40) return null;
  return v.split('\n').filter(x => x.trim() && !/ЧИСТО/i.test(x)).slice(0, 3).map(x => x.replace(/^[-*\d.)\s]+/, '')).filter(Boolean);
}

function ctxFromMemory() {
  if (!state.memory.length) return '';
  return 'ПАМЯТЬ О ПОЛЬЗОВАТЕЛЕ: ' + state.memory.slice(0, 8).map(m => m.text).join('; ');
}

/* ============================================================
   ОФЛАЙН-ДВИЖОК — чтобы демо никогда не было пустым
   ============================================================ */
function localBrain(q) {
  const s = q.toLowerCase();
  if (/^(привет|здравств|хай|добрый|ку)(?![\p{L}])/iu.test(s))
    return { html: `Привет 👋 Я ПУЛЬС. У меня <b>${Object.keys(TOOLS).length} настоящих инструментов</b>: поиск в Википедии, чтение любого сайта, погода, курсы крипты, GitHub, Hacker News, новости, калькулятор, написание и запуск JavaScript, генерация картинок, память и файлы. Плюс консилиум моделей, которые сверяют друг друга.`, src: [] };
  if (/кто ты|что умеешь|помощь|команды/.test(s))
    return { html: `<b>Что я делаю по-настоящему (${Object.keys(TOOLS).length} инструментов):</b><ul>
      <li>📚 ищу факты в Википедии и даю ссылки</li><li>📄 читаю любой URL, который ты вставишь</li>
      <li>🌤 погода через open-meteo (живые цифры)</li><li>💱 курсы крипты через CoinGecko</li>
      <li>🐙 ищу библиотеки на GitHub по звёздам</li><li>🗣 смотрю, что обсуждают на Hacker News</li>
      <li>📰 новости через Google News RSS</li><li>🧮 считаю математику, а не на глаз</li>
      <li>▶️ исполняю JavaScript прямо здесь и показываю вывод</li><li>🎨 генерирую картинки</li></ul>
      Сеть сейчас недоступна — это ответы моего внутреннего движка.`, src: [] };
  if (/код|javascript|функц|парс|api/i.test(s))
    return { html: `<b>Вот рабочий код (офлайн-заготовка):</b><pre>function parseCSV(text) {
  return text.trim().split(/\\r?\\n/).map(line =&gt; {
    const cells = line.match(/("[^"]*"|[^,]+)/g) || [];
    return cells.map(c =&gt; c.replace(/^"|"$/g, '').trim());
  });
}
parseCSV('a,b\\n1,"2,5"'); // [['a','b'],['1','2,5']]</pre>
Напиши «запусти» — исполню его прямо тут.`, src: [] };
  return { html: `<b>${esc(q.trim())}</b><br><br>Сеть сейчас недоступна, поэтому живые источники не пришли. Я не буду выдумывать факты. Попробуй ещё раз, когда появится интернет, — агент пройдётся по Википедии, новостям и HN и даст ответ со ссылками.`, src: [] };
}

const mdLite = t => esc(t)
  .replace(/```(\w*)\n?([\s\S]*?)```/g, (m, l, code) => `<pre>${code.trim()}</pre>`)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/^\s*[-*]\s+(.+)$/gm, '• $1')
  .replace(/\[(\d)\]/g, '<sup class="ref">$1</sup>')
  .replace(/\n{2,}/g, '<br><br>')
  .replace(/\n/g, '<br>');

/* ============================================================
   ЖИВОЙ ОТВЕТ: состояние → DOM. Никаких потерянных ответов.
   ============================================================ */
function traceHTML(rows) {
  if (!rows || !rows.length) return '';
  return `<div class="trace">${rows.map(r => `
    <div class="tool ${r.status}"><i>${r.icon}</i><div class="tinfo"><b>${esc(r.name)}</b><span>${esc(r.arg || '')}${r.note ? ' · ' + esc(r.note) : ''}</span></div><em>${r.status === 'run' ? '…' : r.status === 'ok' ? (r.ms / 1000).toFixed(1) + 'с' : '—'}</em></div>`).join('')}</div>`;
}
function citesHTML(sources) {
  if (!state.settings.citations || !sources || !sources.length) return '';
  return `<div class="cites">${sources.slice(0, 8).map((s, i) =>
    `<a class="cite" href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)}"><i>${i + 1}</i><small>${esc(host(s.url))}</small></a>`).join('')}</div>`;
}
function actionsHTML(id, hasCode) {
  return `<div class="acts">
    ${hasCode ? `<button onclick="runInline('${id}')">▶ запустить код</button>` : ''}
    <button onclick="speakMsg('${id}')">🔊 озвучить</button>
    <button onclick="copyMsg('${id}')">📋 копировать</button>
    <button onclick="saveMsg('${id}')">💾 в файл</button>
    <button onclick="deeper('${id}')">🔬 глубже</button>
  </div>`;
}
function badgesHTML(m) {
  const b = (m.badges || []).map(x => `<span>${x.icon} ${x.label}</span>`).join('');
  if (!b && !m.ms && m.consensus == null) return '';
  return `<div class="badges">${b}${m.consensus != null ? `<span class="cons">совпадение ${m.consensus}%</span>` : ''}<span class="cons">${((m.ms || 0) / 1000).toFixed(1)} с</span>${m.offline ? '<span class="cons">локально</span>' : ''}</div>`;
}
function aiMsgHTML(m) {
  if (m.live) {
    return `<div class="stage"><span class="pulse-dot"></span><span class="stage-text">${esc(m.stage || 'закладываю план…')}</span></div>` +
      traceHTML(m.traceRows) +
      `<div class="answer">${m.streamHtml || ''}${m.streaming ? '<span class="caret"></span>' : ''}</div>` +
      `<div class="stoprow"><button class="chip" onclick="stopAgent()">✕ остановить</button></div>`;
  }
  const tr = traceHTML((m.trace || []).map(t => ({ icon: t.s === 'fail' ? '⚠' : '✓', name: t.n, arg: t.arg, note: t.note, status: t.s === 'ok' ? 'ok' : 'fail', ms: 0 })));
  const hasCode = (m.raw && m.raw.indexOf('\u0060\u0060\u0060') >= 0) || !!m.codeRun;
  const run = m.runResult ? `<div class="runout"><b>${m.runResult.ok ? '▶ вывод' : '⚠ ошибка'}</b><pre>${esc(m.runResult.text)}</pre></div>` : '';
  return badgesHTML(m) + tr + (m.imageHtml || '') + m.html + run + citesHTML(m.sources) + actionsHTML(m.id, hasCode);
}
function msgHTML(m) {
  return m.role === 'user' ? `<div class="msg user">${esc(m.text)}</div>` : `<div class="msg ai${m.live ? ' live' : ''}" id="m-${m.id}">${aiMsgHTML(m)}</div>`;
}
let paintQueued = null;
function repaint(id, force) {
  const el = document.getElementById('m-' + id);
  const m = byId(id);
  if (!m) { render(); return; }
  if (!el) return;                      // сообщения нет на экране — обновим при входе в чат
  el.className = 'msg ai' + (m.live ? ' live' : '');
  if (!force) {
    if (paintQueued === id) return;
    paintQueued = id;
    setTimeout(() => {
      paintQueued = null;
      const n = document.getElementById('m-' + id), mm = byId(id);
      if (n && mm) { n.innerHTML = aiMsgHTML(mm); scrollChat(); }
    }, 110);
    return;
  }
  el.className = 'msg ai' + (m.live ? ' live' : '');
  el.innerHTML = aiMsgHTML(m);
  scrollChat();
}
async function runInline(id) {
  const m = byId(id); if (!m) return;
  const code = m.codeRun ? m.codeRun.code : (((m.raw || '').match(/```(?:javascript|js)?\n?([\s\S]*?)```/) || [null, ''])[1] || '').trim();
  if (!code) return toast('В ответе нет кода');
  m.runResult = { ok: true, text: 'думаю…' }; repaint(id, true);
  await sleep(30);
  m.runResult = TOOLS.js.run(code);
  m.runResult.text = String(m.runResult.text || '(без вывода)').slice(0, 900);
  repaint(id, true); haptic(10);
}
function collectSources(ev) {
  const out = [], perHost = {};
  ev.forEach(e => (e.sources || []).forEach(s => {
    if (!s.url || out.some(o => o.url === s.url)) return;
    const h = host(s.url);
    if ((perHost[h] || 0) >= 2) return;          // не заспамливаем чипы одним сайтом
    perHost[h] = (perHost[h] || 0) + 1; out.push(s);
  }));
  return out;
}

/* --- главный вход: любой вопрос проходит через агент --- */
async function runQuestion(q, m) {
  const t0 = Date.now();
  lastModelError = ''; reopened = false; Object.keys(laneNotes).forEach(k => delete laneNotes[k]);
  const setStage = txt => { m.stage = txt; repaint(m.id); };

  if (SMALLTALK.test(q.trim())) {
    setStage('отвечаю сам, без сети');
    await sleep(240);
    const lb = localBrain(q);
    Object.assign(m, { live: false, html: lb.html, raw: String(lb.html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), sources: [], badges: [{ icon: '◉', label: 'ПУЛЬС' }], consensus: null, ms: Date.now() - t0, trace: [], tools: 0, offline: false });
    repaint(m.id, true);
    return;
  }
  if (navigator.onLine === false) {
    setStage('офлайн — включаю внутренний движок');
    await sleep(350);
    Object.assign(m, finishLocal(q, [], t0));
    return;
  }

  setStage('🧭 строю план: какие инструменты нужны…');
  const { route, plan } = await makePlan(q);
  m.plan = { route: route.id, steps: plan.map(p => p.tool) };
  setStage('🛠 ' + route.label + ' → ' + plan.map(p => (TOOLS[p.tool] || {}).name).filter(Boolean).join(', '));
  await sleep(200);

  m.traceRows = [];
  const onEvent = e => {
    const rows = m.traceRows;
    if (e.status === 'run') rows.push({ ...e, ms: 0 });
    else { const i = rows.findIndex(r => r.name === e.name && r.status === 'run'); if (i >= 0) rows[i] = { ...rows[i], ...e }; else rows.push(e); }
    repaint(m.id);
  };

  const ev = await gather(q, plan, onEvent);

  // читаем одну лучшую найденную страницу целиком — как делает Perplexity из выдачи берём одну живую ссылку и читаем целиком
  if (state.settings.deep && netPenalty < 3 && !abort) {
    const cand = ev.flatMap(e => e.items || []).map(i => i.url).filter(u => u && !/wikipedia|news\.google/.test(u));
    const already = ev.some(e => e.tool === 'read');
    if (cand.length && !already) {
      const t0 = Date.now();
      onEvent({ icon: '📄', name: 'read', arg: host(cand[0]), status: 'run' });
      const page = await TOOLS.read.run(cand[0]).catch(() => null);
      if (page && page.ok) {
        ev.push({ tool: 'read', text: page.text, sources: page.sources, items: [] });
        onEvent({ icon: '📄', name: 'read', arg: host(cand[0]), status: 'ok', ms: Date.now() - t0, note: page.text.length + ' знаков' });
      } else {
        onEvent({ icon: '📄', name: 'read', arg: host(cand[0]), status: 'fail', ms: Date.now() - t0, note: 'страница не отдалась' });
      }
    }
  }

  const sources = collectSources(ev);
  const keepTrace = () => ({ trace: (m.traceRows || []).map(r => ({ n: r.name, s: r.status === 'fail' ? 'fail' : 'ok', arg: r.arg, note: r.note, ms: r.ms })) });
  if (abort) { m.live = false; m.html = '<div class="muted">Остановлено.</div>'; m.raw = ''; repaint(m.id, true); return; }

  setStage(ev.length ? '🧠 сверяю данные, созываю консилиум…' : '⚠️ сеть не отдала данные — отвечаю своим движком');

  if (!ev.length) { Object.assign(m, finishLocal(q, sources, t0), keepTrace()); return; }

  m.streaming = true; m.streamHtml = '';
  let streamed = '';
  const answers = await councilRun(q, ev, route, onEvent, d => {
    streamed += d;
    m.streamHtml = mdLite(streamed);
    repaint(m.id);
  });
  m.streaming = false;

  if (!answers.length) {
    const raw = rawEvidence(q, ev, sources, m);
    if (raw) {
      Object.assign(m, raw, keepTrace(), { ms: Date.now() - t0, tools: ev.length, offline: true, consensus: null,
      badges: [{ icon: '📥', label: 'выжимка из данных' }] });
      repaint(m.id, true);
      return;
    }
    Object.assign(m, finishLocal(q, sources, t0), keepTrace()); return;
  }

  const base = answers[0], others = answers.slice(1);
  const consensus = others.length ? Math.max(20, overlap(base.text, others[0].text)) : null;
  const notes = await verify(q, base.text, ev, answers.length);

  const imageHtml = ev.filter(e => e.image).map(e => `<div class="shot"><img src="${esc(e.image.url)}" alt="${esc(e.image.prompt)}" loading="lazy"><span>🎨 ${esc(e.image.prompt).slice(0, 70)}</span></div>`).join('');
  let html = mdLite(base.text);
  if (others.length) html += `<div class="others"><div class="others-head">Голоса консилиума (${others.length})</div>` +
    others.map(o => `<details><summary>${POOL[o.key].icon} ${POOL[o.key].label} — ${POOL[o.key].role}</summary><div class="other-body">${mdLite(o.text)}</div></details>`).join('') + '</div>';
  if (notes && notes.length) html += `<div class="check"><b>🔍 самопроверка нашла спорное</b><ul>${notes.map(n => '<li>' + esc(n) + '</li>').join('')}</ul></div>`;

  const built = ev.find(e => e.code && e.out);
  Object.assign(m, {
    live: false, html, raw: base.text, sources, imageHtml,
    codeRun: built ? { code: built.code, out: built.out } : null,
    runResult: built ? { ok: built.ranOk, text: String(built.out).slice(0, 600) } : null,
    badges: answers.map(a => POOL[a.key]), consensus, ms: Date.now() - t0,
    trace: m.traceRows.map(r => ({ n: r.name, s: r.status === 'fail' ? 'fail' : 'ok', arg: r.arg, note: r.note, ms: r.ms })),
    tools: ev.length, offline: false,
  });
  repaint(m.id, true);
}
function whyLine(m) {
  const bad = (m.trace || []).filter(t => t.s === 'fail');
  const bits = [];
  if (bad.length) bits.push('инструменты: ' + bad.map(t => t.n + (t.note ? ' (' + t.note + ')' : '')).join(', '));
  if (lastModelError) bits.push('ходы: ' + lastModelError);
  if (laneWait > 3) bits.push('у бесплатных ходов пауза по IP (Pollinations — ~1 запрос в 45с и ~100 ответов в сутки): ближайший слот через ' + laneWait + 'с');
  if (!bits.length) bits.push('сеть не отдала ни данных, ни ответа модели');
  return '<div class="why">⚠ почему без нейросетевого вывода · ' + esc(bits.join(' · ')) + '</div>';
}

/* --- если модели молчат: сами собираем связную выжимку из добытых данных --- */
function dedupSent(t) {                       // модельная/читальная выдача любит повторять одни и те же фразы
  const seen = new Set();
  return String(t).split(/(?<=[.!?]) /).filter(x => { const k = x.toLowerCase().replace(/[^\wа-яё]+/gi, '').slice(0, 60); if (!k || seen.has(k)) return false; seen.add(k); return true; }).join(' ');
}
function digest(q, ev, sources) {
  const refOf = url => { const i = (sources || []).findIndex(x => x.url === url); return i >= 0 ? (i + 1) : null; };
  const clean = t => String(t).replace(/<[^>]+>/g, ' ').replace(/\[(\d+)\]\([^)]+\)/g, '$1').replace(/\s+/g, ' ').trim();
  const parts = [], seenT = new Set();
  // ключ — только сам текст пункта: «read: Title...» и «read: Comet делает...» — это один и тот же факт
  const add = x => {
    const t = x.replace(/<sup[^>]*>\d+<\/sup>/g, '').replace(/<[^>]+>/g, '').replace(/^[•\s]*/, '');
    const k = t.toLowerCase().replace(/[^\wа-яё]+/gi, '').slice(0, 64);
    if (!k || seenT.has(k)) return; seenT.add(k); parts.push(x);
  };
  for (const e of ev) {
    if (e.tool === 'time') continue;
    if (e.out !== undefined && e.code) { add('• <b>Код исполнен в браузере</b>, вывод: <code>' + esc(String(e.out).slice(0, 160)) + '</code>'); continue; }
    if (e.image) continue;
    if (e.items && e.items.length) {
      for (const it of e.items.slice(0, 4)) {
        const n = refOf(it.url);
        const t = clean(it.title || '').slice(0, 88) || host(it.url || '');
        if (!t) continue;
        add('• ' + esc(t) + (it.snippet ? ' — ' + esc(clean(it.snippet).slice(0, 130)) : '') + (n ? ' <sup class="ref">' + n + '</sup>' : ''));
      }
      if (parts.length) continue;
    }
    const sents = dedupSent(clean(e.text)).split(/(?<=[.!?]) /).filter(x => x.length > 40).slice(0, 3);
    const n = e.sources && e.sources[0] ? refOf(e.sources[0].url) : null;
    if (sents.length) parts.push('• <b>' + esc(e.tool) + ':</b> ' + esc(sents.join(' ')).slice(0, 300) + (n ? '<sup class="ref">' + n + '</sup>' : ''));
  }
  return parts.slice(0, 7).join('<br>');
}
/* если данные есть, а модели не ответили — показываем то, что реально добыли инструменты */
function rawEvidence(q, ev, sources, m) {
  const useful = ev.filter(e => e.tool !== 'time' && String(e.text).length > 20);
  if (!useful.length) return null;
  const blocks = useful.map(e => `<div class="rawblk"><b>${esc(e.tool)}</b><pre>${esc(String(e.text).slice(0, 600))}</pre></div>`).join('');
  const built = ev.find(e => e.code);
  const dg = digest(q, useful, sources);
  const html = (dg ? '<b>Выжимка из того, что агент добыл сам:</b><p class="dig">' + dg + '</p>' : '<b>Данные, которые агент достал сам:</b>')
    + (dg ? '<details class="rawmore"><summary>сырые данные (${useful.length} блока)</summary>' + blocks + '</details>' : blocks)
    + whyLine({ trace: (m && m.traceRows || []).map(r => ({ n: r.name, s: r.status, note: r.note })) });
  const text = (dg ? dg.replace(/<sup class="ref">(\d+)<\/sup>/g, ' [$1]').replace(/<\/sup>•/g, '</sup>\n•').replace(/<br>/g, '\n').replace(/<[^>]+>/g, '') + '\n\n' : '') + useful.map(e => e.tool + ': ' + String(e.text).replace(/\s+/g, ' ')).join('\n').slice(0, 1200);
  return {
    live: false, html, raw: text, sources: sources || [],
    codeRun: built ? { code: built.code, out: built.out } : null,
    runResult: built ? { ok: built.ranOk, text: String(built.out).slice(0, 600) } : null,
  };
}
function finishLocal(q, sources, t0) {
  const lb = localBrain(q);
  const why = lastModelError || (navigator.onLine === false ? 'нет сети' : '');
  return { live: false, why, html: lb.html + (why ? '<div class="why">⚠ ' + esc(why) + '</div>' : ''), raw: String(lb.html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(), sources: sources || [], badges: [], consensus: null, ms: Date.now() - (t0 || Date.now()), trace: [], tools: 0, offline: true };
}

/* ============================================================
   ЭКРАНЫ
   ============================================================ */
const APPS = [
  { k: 'gmail', icon: '✉️', name: 'Почта', tool: 'read', q: 'Собери письма-задачи и предложи ответы' },
  { k: 'calendar', icon: '📅', name: 'Календарь', tool: 'time', q: 'Сколько дней до конца квартала и что успеть' },
  { k: 'github', icon: '🐙', name: 'GitHub', tool: 'github', q: 'Найди топ библиотек для работы с LLM на Python' },
  { k: 'news', icon: '📰', name: 'Новости', tool: 'news', q: 'Главные новости про AI за 2 недели' },
  { k: 'markets', icon: '💱', name: 'Рынки', tool: 'crypto', q: 'Курс биткоина и что происходит на рынке' },
  { k: 'weather', icon: '🌤', name: 'Погода', tool: 'weather', q: 'Погода в Москве на 3 дня' },
  { k: 'research', icon: '📚', name: 'Исследование', tool: 'wiki', q: 'Как работает квантовый компьютер — простыми словами' },
  { k: 'code', icon: '▶️', name: 'Код и запуск', tool: 'js', q: 'Напиши и запусти функцию, которая считает дни до Нового года' },
  { k: 'browser', icon: '📄', name: 'Читать сайты', tool: 'read', q: 'Вставь ссылку — я прочитаю страницу и сделаю выжимку' },
  { k: 'image', icon: '🎨', name: 'Картинки', tool: 'image', q: 'Нарисуй неоновый ночной Токио под дождём' },
];

function render() {
  $$('.bnav button').forEach(b => b.classList.toggle('on', b.dataset.id === view));
  const map = { home: vHome, chat: vChat, agent: vAgent, eco: vEco, me: vMe };
  $('#mainInner').innerHTML = `<div class="view">${(map[view] || vHome)()}</div>`;
  afterRender();
}

function vHome() {
  const h = new Date().getHours();
  const greet = h < 6 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  const live = ['weather', 'crypto', 'github', 'news', 'wiki'];
  return `
  <div class="hero">
    <div class="orb"></div>
    <h1>${greet}.<br>Я <em>ПУЛЬС</em></h1>
    <p>Агент, который сам составляет план, вызывает инструменты и отвечает со ссылками. Не болтовня — данные.</p>
    <div class="badge">${online ? '● ' + live.length + ' живых источников на связи' : '○ офлайн: внутренний движок'}${state.lastBrain ? ' · мозг: ' + esc(state.lastBrain.split(' · ')[0]) : ''}${state.settings.key ? ' · turbo' : ''}</div>
  </div>

  <div class="stats">
    <div class="stat"><b>${state.stats.asks}</b><span>${pl(state.stats.asks, ['вопрос', 'вопроса', 'вопросов'])}</span></div>
    <div class="stat"><b>${state.stats.tools}</b><span>${pl(state.stats.tools, ['вызов API', 'вызова API', 'вызовов API'])}</span></div>
    <div class="stat"><b>${state.stats.models}</b><span>${pl(state.stats.models, ['ответ моделей', 'ответа моделей', 'ответов моделей'])}</span></div>
  </div>

  <div class="h2">⚡️ Живые проверки <small>данные приходят из сети</small></div>
  <div class="grid2">
    <div class="tile" onclick="ask('Погода в Москве на 3 дня')"><div class="ico">🌤</div><b>Погода</b><p>open-meteo, по часам</p></div>
    <div class="tile" onclick="ask('Курс биткоина и что на рынке')"><div class="ico">💱</div><b>Курсы</b><p>CoinGecko в реальном времени</p></div>
    <div class="tile" onclick="ask('Найди на GitHub топ библиотек для LLM')"><div class="ico">🐙</div><b>GitHub</b><p>репозитории по звёздам</p></div>
    <div class="tile" onclick="ask('Главные новости про AI за 2 недели')"><div class="ico">📰</div><b>Новости</b><p>Google News RSS</p></div>
    <div class="tile" onclick="ask('Сравни Perplexity Comet и Dia: что лучше и почему')"><div class="ico">⚖️</div><b>Сравнение</b><p>2 источника + консилиум</p></div>
    <div class="tile" onclick="ask('Напиши и запусти на JavaScript функцию сортировки с тестом')"><div class="ico">▶️</div><b>Код + запуск</b><p>исполняется в браузере</p></div>
  </div>

  <div class="h2">🧠 Мозг <small>${state.settings.key ? 'turbo-контур' : 'бесплатный контур'}</small></div>
  <div class="card council-strip">
    ${Object.entries(POOL).map(([k, v]) => `<div class="spec"><div class="spec-ic">${v.icon}</div><div><b>${v.label}</b><span>${v.role}</span><span class="mono">${esc((state.settings.brain === 'turbo' && state.settings.key ? v.turbo : v.free)[0])}</span></div></div>`).join('')}
  </div>
  <div class="muted" style="margin:8px 2px 0;font-size:11px">Роутер зовёт 1–3 специалиста по типу задачи и сверяет ответы.${state.lastBrain ? ' Последний ответ собрал ход <b>' + esc(state.lastBrain) + '</b>.' : ''}</div>

  <div class="h2">🧰 Инструменты агента</div>
  <div class="card toolgrid">
    ${Object.values(TOOLS).map(t => `<div class="tg"><span>${t.icon}</span><b>${t.name}</b><small>${t.args}</small></div>`).join('')}
  </div>

  ${state.thread.length ? `<div class="h2">Продолжить <small onclick="go('chat')">весь чат</small></div>
  ${state.thread.filter(m => m.role === 'ai').slice(-2).reverse().map(m => `<div class="agent-card" onclick="go('chat')"><div class="ic">✦</div><div><b>${esc((m.raw || 'ответ').slice(0, 54))}…</b><p>${m.tools || 0} ${pl(m.tools || 0, ['инструмент', 'инструмента', 'инструментов'])} · ${(m.ms || 0) / 1000 | 0} с · ${(m.sources || []).length} ${pl((m.sources || []).length, ['источник', 'источника', 'источников'])}</p></div></div>`).join('')}` : ''}

  <p class="muted" style="text-align:center;padding:16px 20px 0">Без ключей и без выбора модели.<br>На экране «Я» можно включить turbo-мозг — тогда ответит топ-модель.</p>`;
}

function vChat() {
  return `
  <div class="h2">✦ Агент <small onclick="clearChat()">очистить</small></div>
  <div class="chatbox" id="chatbox">${chatHTML()}</div>`;
}
function chatHTML() {
  if (!state.thread.length)
    return `<div class="msg ai"><b>Задай что угодно.</b><br><br>Я составлю план, схожу в реальные источники, посчитаю, могу исполнить код и нарисовать картинку — и отвечу со ссылками [1] [2].<div class="row" style="margin-top:10px"><button class="chip" onclick="ask('Погода в Санкт-Петербурге на 3 дня')">🌤 погода СПб</button><button class="chip" onclick="ask('Что нового у нейросетей за 2 недели?')">📰 новости AI</button><button class="chip" onclick="ask('Посчитай 18.5% от 240000')">🧮 математика</button></div></div>`;
  return state.thread.map(msgHTML).join('');
}
function clearChat() { state.thread = []; save(); render(); toast('Чат очищен'); }
function scrollChat() { const m = $('#main'); if (m) m.scrollTop = m.scrollHeight; }

/* ---------- действия над ответом ---------- */
const byId = id => state.thread.find(m => m.id === id);
function copyMsg(id) { const m = byId(id); if (!m) return; navigator.clipboard?.writeText(m.raw || '').then(() => toast('Скопировано')).catch(() => toast('Не вышло')); }
function saveMsg(id) {
  const m = byId(id); if (!m) return;
  const body = `# ПУЛЬС — ${new Date().toLocaleString('ru-RU')}\n\n## Вопрос\n${m.q}\n\n## Ответ\n${m.raw}\n\n## Источники\n${(m.sources || []).map((s, i) => `${i + 1}. ${s.title} — ${s.url}`).join('\n')}\n`;
  download('puls-' + Date.now() + '.md', body); toast('Файл скачан 💾');
}
function download(name, text) {
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  } catch (e) { toast('Файл не собрать'); }
}
function speakMsg(id) {
  const m = byId(id); if (!m) return;
  const SR = window.speechSynthesis;
  if (!SR) return toast('Нет озвучки');
  SR.cancel();
  const u = new SpeechSynthesisUtterance(String(m.raw || '').slice(0, 700));
  u.lang = 'ru-RU'; u.rate = 1.05; SR.speak(u); toast('🔊 читаю…');
}
async function deeper(id) {
  const m = byId(id); if (!m) return;
  await ask('Разбери глубже: ' + (m.q || '').slice(0, 120) + ' — больше цифр, примеров и источников');
}

/* ============================================================
   АГЕНТ: готовые миссии (настоящие, с реальными данными)
   ============================================================ */
const MISSIONS = [
  { id: 'brief', icon: '🌅', name: 'Утренний брифинг', desc: 'Погода + новости + курсы за 20 секунд',
    q: 'Сделай утренний брифинг: погода в Москве на сегодня, главные новости про технологии за неделю, курс биткоина. Коротко, пунктами, со ссылками.' },
  { id: 'research', icon: '🔬', name: 'Ресёрч темы', desc: 'Википедия + HN + консилиум',
    q: 'Исследуй тему: AI-агенты в браузере (Perplexity Comet, Dia, OpenAI Atlas). Что умеют, цены, чем отличаются, что выбрать. Дай источники.' },
  { id: 'code', icon: '💻', name: 'Код + запуск', desc: 'Пишет и исполняет прямо тут',
    q: 'Напиши на JavaScript функцию, которая считает дни до Нового года, и запусти её с выводом результата. Покажи ответ инструмента.' },
  { id: 'monitor', icon: '📉', name: 'Следить за рынком', desc: 'CoinGecko + свежие новости',
    q: 'Текущие курсы bitcoin, ethereum, solana и ton, плюс новости рынка за 2 недели. Выведи таблицей и добавь вывод: risk-on или risk-off.' },
  { id: 'reader', icon: '📄', name: 'Прочитать сайт', desc: 'Вставь URL — дам выжимку', q: '' },
  { id: 'art', icon: '🎨', name: 'Картинка', desc: 'Генерация по описанию',
    q: 'Нарисуй неоновый ночной Токио под дождём, отражения на асфальте, кинематографично.' },
];

function vAgent() {
  return `
  <div class="hero" style="padding:18px"><div class="orb"></div>
    <h1 style="font-size:21px">🤖 <em>Миссии</em></h1>
    <p>Каждая миссия — это реальный вызов инструментов: план, сеть, данные, сверка моделей, отчёт со ссылками.</p>
  </div>

  <div class="h2">Своя задача</div>
  <div class="card">
    <textarea class="field" id="taskInput" rows="2" style="margin-top:0" placeholder="Например: проверь цены на билеты Москва—Сочи в июле и сделай план на 3 дня"></textarea>
    <button class="btn wide" style="margin-top:10px" onclick="runTaskInput()">🚀 Выполнить</button>
    <div class="row" style="margin-top:9px">
      <button class="chip" onclick="fillTask('Что обсуждают на Hacker News про OpenRouter')">HN про OpenRouter</button>
      <button class="chip" onclick="fillTask('Сколько будет 7% от 1 250 000 и сколько это в месяц за 12 месяцев')">Финансы</button>
      <button class="chip" onclick="fillTask('Найди лучший JSON-парсер на GitHub и покажи пример')">GitHub-поиск</button>
    </div>
  </div>

  <div id="agentRun"></div>

  ${state.runs.length ? `<div class="h2">История задач <small onclick="clearRuns()">очистить</small></div>
  <div class="card">${state.runs.map(r => `<div class="run-row"><div class="run-ic">${r.icon}</div><div><b>${esc(r.title)}</b><span>${esc(r.when)} · ${r.note}</span></div></div>`).join('')}</div>` : ''}

  <div class="h2">Миссии в один тап</div>
  ${MISSIONS.map(m => `<div class="agent-card" onclick="runMission('${m.id}')"><div class="ic">${m.icon}</div><div><b>${esc(m.name)}</b><p>${esc(m.desc)}</p></div></div>`).join('')}`;
}
function fillTask(t) { const el = $('#taskInput'); if (el) { el.value = t; el.focus(); } }
function clearRuns() { state.runs = []; save(); render(); }
function runTaskInput() { const v = ($('#taskInput').value || '').trim(); if (!v) return toast('Опиши задачу'); ask(v); }
function runMission(id) {
  const m = MISSIONS.find(x => x.id === id); if (!m) return;
  if (id === 'reader') { const url = $('#addr') ? $('#addr').value.trim() : ''; if (url) return ask('Прочитай и сделай выжимку: ' + url); view = 'chat'; render(); return toast('Вставь ссылку в верхнюю строку'); }
  ask(m.q);
}

/* ============================================================
   ЭКОСИСТЕМА / ДИАГНОСТИКА
   ============================================================ */
function vEco() {
  return `
  <div class="h2">🧰 Экосистема</div>
  <div class="card"><p style="font-size:12.5px;color:var(--muted);margin:0">Тап по приложению отправляет агенту реальную задачу. Ниже — диагностика: какие бесплатные источники отвечают с твоего телефона.</p></div>
  ${APPS.map(a => `<div class="agent-card" onclick="ask('${esc(a.q).replace(/'/g, '')}')"><div class="ic">${a.icon}</div><div><b>${esc(a.name)}</b><p>${esc(a.q)}</p></div></div>`).join('')}

  <div class="h2">🩺 Диагностика сети <small onclick="checkNet()">проверить</small></div>
  ${tripped().length ? `<div class="card" style="margin-bottom:10px;font-size:12px;color:#ffcf7a">⏱ Агент сам выключил: ${tripped().join(', ')} — следующие 5 минут он их не дёргает, чтобы не тормозить ответ.</div>` : ''}
  <div class="card" id="netbox">${(state.net || []).length ? netHTML(state.net) : '<div class="muted">Нажми «проверить» — агент прощупает каждый источник и покажет задержку.</div>'}</div>

  <div class="h2">🔌 Ходы моделей <small onclick="probeUI()">прощупать</small> <small onclick="PULS.reset()">разблокировать</small></div>
  <div class="card">
    <div class="muted" style="margin:0 0 6px;font-size:11.5px">Один провайдер не имеет права молчать: ПУЛЬС держит 5 бесплатных ходов и перебирает их сам. У Pollinations с конца 2026 анонимный лимит жёсткий — ~1 запрос в 45 секунд и ~100 ответов в сутки на IP, поэтому агент параллельно зовёт другие ходы и бережёт слоты.</div>
    <div id="lanebox">${(state.lanes || []).length ? lanesHTML(state.lanes) : '<div class="muted">Нажми «прощупать» — агент проверит каждый ход.</div>'}</div>
    ${state.sideNope ? '<div class="netnote" style="color:#ffcf7a">Лимиты съедены — агент берёт один ответ вместо трёх и не дёргает ходы зря. Обновление страницы сбрасывает штрафы.</div>' : ''}
  </div>

  <div class="h2">🧠 Как это устроено</div>
  <div class="card steps-explain">
    <div><b>1. План.</b> Роутер по вопросу решает, какие инструменты нужны. Модель может добавить второй угол атаки.</div>
    <div><b>2. Добыча.</b> Вызовы идут параллельно, в трейсе видно каждый: аргумент, статус, длительность.</div>
    <div><b>3. Консилиум.</b> 2–3 модели отвечают по собранным данным. Берётся полный ответ, остальные — в раскрывашках.</div>
    <div><b>4. Сверка.</b> Отдельный проход ищет утверждения без опоры в данных и показывает их тебе.</div>
    <div><b>5. Источники.</b> Ответ содержит [1] [2] со ссылками, а не «по моему мнению».</div>
  </div>`;
}
async function probeUI() {
  const box = $('#lanebox'); if (box) box.innerHTML = '<div class="muted">Проверяю ходы…</div>';
  const res = await probeLanes();
  const b2 = $('#lanebox'); if (b2) b2.innerHTML = lanesHTML(res);
  toast('Ходы: ' + res.filter(r => r.ok).length + ' из ' + res.length + ' отвечают');
}
/* тикающий счётчик слотов: видно, через сколько секунд ход снова можно звать */
setInterval(() => {
  if (view !== 'eco') return;
  const box = $('#lanebox'); if (!box || !state.lanes) return;
  box.innerHTML = lanesHTML(state.lanes);
}, 1000);
function row(r) {
  return `<div class="pingrow ${r.ok ? (r.slow ? 'slow' : 'ok') : 'bad'}"><span>${r.icon}</span><b>${esc(r.name)}</b><div class="bar"><i style="width:${r.ok ? Math.max(10, Math.min(100, 130 - r.ms / 40)) : 100}%"></i></div><em>${r.ok ? r.ms + ' мс' : (r.why || 'нет')}</em></div>`;
}
function netHTML(rows) {
  const main = rows.filter(r => !r.backup), back = rows.filter(r => r.backup);
  const good = main.filter(r => r.ok).length;
  const backGood = back.filter(r => r.ok).length;
  const cls = good === main.length ? 'ok' : good >= main.length - 2 ? 'mid' : 'bad';
  const head = good === main.length
    ? (good === 1 ? '✅ Единственный рабочий канал жив' : `✅ Все ${good} рабочих каналов живы`)
    : `${good} из ${main.length} рабочих каналов ${good === 1 ? 'отвечает' : 'отвечают'}`;
  const miss = main.filter(r => !r.ok).map(r => r.name).join(', ');
  const slow = main.filter(r => r.slow).map(r => r.name).join(', ');
  return `<div class="netsum ${cls}">${head}</div>` +
    (miss ? `<div class="netnote">не отвечают: ${esc(miss)} — агент их пропустит</div>` : '') +
    (slow ? `<div class="netnote">тормозят: ${esc(slow)}</div>` : '') +
    main.map(row).join('') +
    `<div class="netcap">запасные каналы чтения — нужны, только если Jina ляжет</div>` +
    back.map(row).join('') +
    `<div class="netnote">${backGood ? backGood + ' из ' + back.length + ' ' + (backGood === 1 ? 'жив' : 'живы') : 'оба лежат — на качество ответов не влияет'}</div>`;
}
/* чем модель отвечает — дешёвая проверка без жратвы дневного лимита */
async function probeLanes() {
  const res = await Promise.all(LANES.map(async l => {
    const t0 = Date.now();
    const url = l.list;
    try {
      const r = await req(url, { timeout: 8000 });
      const ms = Date.now() - t0;
      if (r.ok) {
        const j = await r.json().catch(() => null);
        const arr = Array.isArray(j) ? j : (j && (j.data || j.models)) || [];
        const names = arr.map(m => (typeof m === 'string' ? m : (m.name || m.id))).filter(Boolean);
        const anon = arr.filter(m => m && m.tier === 'anonymous').map(m => m.name || m.id).filter(Boolean);
        return { id: l.id, label: l.label, ok: true, ms, models: names.length, anon: anon.length ? anon.slice(0, 4) : (l.id === 'pollinations' ? null : names.slice(0, 3)) };
      }
      return { id: l.id, label: l.label, ok: false, ms, note: r.status === 401 ? 'список закрыт ключом — сам запрос всё равно может пройти' : 'HTTP ' + r.status };
    } catch (e) { return { id: l.id, label: l.label, ok: false, ms: Date.now() - t0, note: e.name === 'AbortError' ? 'таймаут' : 'браузер не пустил (CORS) или сети нет' }; }
  }));
  state.lanes = res; save();
  return res;
}
function laneCounts() {
  return LANES.map(l => ({
    id: l.id, label: l.label, live: laneLive(l.id), total: l.models.length,
    paused: laneBad[l.id] && Date.now() < laneBad[l.id] ? Math.ceil((laneBad[l.id] - Date.now()) / 1000) : 0,
    slot: laneGap[l.id] ? Math.max(0, Math.ceil((laneGap[l.id] + l.gap - Date.now()) / 1000)) : 0,
    note: laneNotes[l.id] || '',
  }));
}
function lanesHTML(rows) {
  if (!rows || !rows.length) return '<div class="muted">Нажми «проверить».</div>';
  return rows.map(r => `<div class="pingrow ${r.ok ? 'ok' : 'bad'}"><span>🧠</span><b>${esc(r.label)}</b><div class="bar"><i style="width:${r.ok ? Math.max(12, Math.min(100, 130 - r.ms / 60)) : 100}%"></i></div><em>${r.ok ? r.ms + ' мс · ' + (r.models || 0) + ' м.' : 'нет'}</em></div>
    ${r.ok && r.anon ? `<div class="netnote">анонимно: ${esc(r.anon.join(', '))}</div>` : ''}${!r.ok && r.note ? `<div class="netnote">${esc(r.note)}</div>` : ''}${laneBad[r.id] && Date.now() < laneBad[r.id] ? `<div class="netnote" style="color:#ffcf7a">агент отдыхает от него ещё ${Math.ceil((laneBad[r.id] - Date.now()) / 1000)}с: ${esc(laneNotes[r.id] || '')}</div>` : ''}`).join('');
}

async function checkNet() {
  if (view !== 'eco') { view = 'eco'; render(); }
  const box = $('#netbox'); if (!box) return;
  box.innerHTML = '<div class="muted">Прощупываю каналы…</div>';
  const list = [
    { name: 'Wikipedia', icon: '📚', fast: 1200, fn: () => jget('https://ru.wikipedia.org/w/api.php?action=query&meta=siteinfo&format=json&origin=*', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'Pollinations AI', icon: '🧠', fast: 1500, fn: () => jget('https://text.pollinations.ai/models', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'Open-Meteo', icon: '🌤', fast: 1200, fn: () => jget('https://api.open-meteo.com/v1/forecast?latitude=55&longitude=37&current=temperature_2m', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'CoinGecko', icon: '💱', fast: 1500, fn: () => jget('https://api.coingecko.com/api/v3/search?query=bitcoin', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'GitHub API', icon: '🐙', fast: 1500, fn: () => jget('https://api.github.com/rate_limit', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'Hacker News', icon: '🗣', fast: 2000, fn: () => jget('https://hn.algolia.com/api/v1/search?query=ai&hitsPerPage=1', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'Stack Overflow API', icon: '💬', fast: 2000, fn: () => jget('https://api.stackexchange.com/2.3/questions?site=stackoverflow&pagesize=1&order=desc&sort=activity', { timeout: 9000 }).then(() => 'ответ') },
    { name: 'Веб-поиск (цепочка)', icon: '🔍', fast: 5000, fn: () => viaProxy('https://html.duckduckgo.com/html/?q=ai+browser', 15000, 200) },
    { name: 'Jina Reader', icon: '📄', fast: 2500, fn: () => tget('https://r.jina.ai/https://example.com', { timeout: 12000 }) },
    { name: 'cors.dev прокси', icon: '🔀', fast: 2500, fn: () => tget('https://proxy.cors.dev/https://example.com', { timeout: 9000 }) },
    { name: 'Corsfix прокси', icon: '🔀', backup: true, fast: 2500, fn: () => tget('https://proxy.corsfix.com/?https://example.com', { timeout: 8000 }) },
    { name: 'AllOrigins прокси', icon: '🔁', backup: true, fast: 2500, fn: () => tget('https://api.allorigins.win/raw?url=' + enc('https://example.com'), { timeout: 8000 }) },
    { name: 'OpenAlex (наука)', icon: '🎓', backup: true, fast: 2500, fn: () => jget('https://api.openalex.org/works?per-page=1&search=ai', { timeout: 8000 }).then(() => 'ответ') },
  ];
  const res = await Promise.all(list.map(async x => {
    const t0 = Date.now();
    try { const v = await x.fn(); const ms = Date.now() - t0; return { name: x.name, icon: x.icon, backup: !!x.backup, ok: !!(v && String(v).length > 3), ms, why: '', slow: ms > (x.fast || 2000) }; }
    catch (e) { return { name: x.name, icon: x.icon, backup: !!x.backup, ok: false, ms: Date.now() - t0, why: String((e && e.message) || '').slice(0, 16), slow: false }; }
  }));
  state.net = res; save();
  const nb = $('#netbox'); if (nb) nb.innerHTML = netHTML(res);
  probeLanes().then(rows => { const b = $('#lanebox'); if (b) b.innerHTML = lanesHTML(rows); });
  const good = res.filter(r => r.ok).length;
  toast(good + ' из ' + res.length + ' ' + pl(res.length, ['источника', 'источников', 'источников']) + ' ' + (good === 1 ? 'отвечает' : 'отвечают'));
}

/* ============================================================
   Я: память, режимы, turbo-ключ (опция)
   ============================================================ */
function vMe() {
  const st = state.settings;

  return `
  <div class="hero" style="padding:16px"><div class="orb"></div>
    <h1 style="font-size:20px">☺ <em>Я и настройки</em></h1>
    <p>Всё хранится локально в телефоне. Ничего не уходит на сервер, кроме запросов к открытым API.</p>
  </div>

  <div class="h2">Режимы</div>
  <div class="card">
    <div class="switchrow"><div><b>🧠 Консилиум и самопроверка</b><span>несколько моделей + сверка с данными</span></div><button class="sw ${st.deep ? 'on' : ''}" onclick="setSetting('deep', ${!st.deep})">${st.deep ? 'вкл' : 'выкл'}</button></div>
    <div class="switchrow"><div><b>🔗 Показывать источники</b><span>ссылки [1] [2] под ответом</span></div><button class="sw ${st.citations ? 'on' : ''}" onclick="setSetting('citations', ${!st.citations})">${st.citations ? 'вкл' : 'выкл'}</button></div>
    <div class="switchrow"><div><b>🔊 Озвучивать ответы</b><span>кнопка «озвучить» в каждом ответе</span></div><button class="sw ${st.voice ? 'on' : ''}" onclick="setSetting('voice', ${!st.voice})">${st.voice ? 'вкл' : 'выкл'}</button></div>
  </div>

  <div class="h2">Мозг <small>ключ не обязателен</small></div>
  <div class="card">
    <div class="brainstat ${st.key && state.keyInfo && state.keyInfo.ok ? 'ok' : ''}">
      <div><b>${st.key && state.keyInfo && state.keyInfo.ok ? '⚡ топ-модели + бесплатная страховка'
        : (st.key && state.keyFail) ? '🪶 ключ отказал — работают бесплатные ходы'
        : '🪶 ' + LANES.length + ' ' + pl(LANES.length, ['бесплатный ход', 'бесплатных хода', 'бесплатных ходов'])}</b>
      <span>${st.key && state.keyInfo && state.keyInfo.ok ? 'если ключ подведёт — агент сам уйдёт в бесплатные ходы, ответ не пропадёт' : 'агент перебирает их гонкой, ключ не нужен вообще'}</span></div>
      <div class="cnt"><b>${todayUsage().total}</b><span>${pl(todayUsage().total, ['ответ моделей', 'ответа моделей', 'ответов моделей'])} сегодня</span></div>
    </div>
    <input class="field" id="keyInput" style="margin-top:11px" type="password" inputmode="text" placeholder="sk-or-v1-… — вставь ключ, если хочешь максимум" value="${esc(st.key)}">
    <div class="row" style="margin-top:9px">
      <button class="chip" onclick="saveKey()">💾 сохранить и проверить</button>
      <button class="chip" onclick="checkKey()">🔍 проверить ключ</button>
      <button class="chip" onclick="loadTurbo()">✨ взять free-топ</button>
      <button class="chip ${st.brain === 'free' ? 'on' : ''}" onclick="setBrain('free')">🪶 только бесплатные</button>
    </div>
    <div id="keybox" class="keybox">${esc(keyNote || '')}${state.keyInfo ? (state.keyInfo.ok ? '<div class="keyok">✓ проверен · free-моделей в каталоге: ' + state.keyInfo.free + ' · последний ответ ' + ((state.keyInfo.ms || 0) / 1000).toFixed(1) + ' с</div>' : '<div class="keybad">✗ последняя проверка: ключ не ответил</div>') : (st.key ? '<div class="muted">Ключ вставлен, но ещё не проверен — нажми «проверить».</div>' : '')}</div>
    <details class="howto"><summary>🔑 Как взять ключ за минуту (бесплатно, без карты)</summary>
      <ol>
        <li>Открой <a href="https://openrouter.ai/register" target="_blank" rel="noopener">openrouter.ai/register</a> и войди через GitHub или Google — один тап.</li>
        <li>На <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a> нажми <b>Create Key</b>, скопируй значение <span class="mono">sk-or-v1-…</span>.</li>
        <li>Вставь сюда и жми «сохранить и проверить» — агент сам находит топ-модели и бесплатные free-версии, платить не нужно.</li>
      </ol>
      <div class="muted">Без ключа всё работает: просто ответы пишут бесплатные открытые модели. Ключ делает ответы сильнее, но ничего не разблокирует — без него агент работает целиком.</div>
    </details>
    <div class="muted" style="margin-top:8px">Сейчас: ${st.key ? (state.keyFail ? 'ключ есть, но отказывает · ' + LANES.length + ' бесплатных ходов подстрахуют' : 'ключ задан · топ-модели + ' + LANES.length + ' бесплатных ходов') : 'без ключа · ' + LANES.length + ' бесплатных ходов'}${state.lastBrain ? ' · последний мозг: ' + esc(state.lastBrain) : ''}</div>
  </div>

  <div class="h2">🧷 Память <small>${state.memory.length}</small></div>
  <div class="card">
    <input class="field" id="memInput" style="margin-top:0" placeholder="Например: я в Белостоке, аллергия на орехи">
    <button class="btn wide" style="margin-top:9px" onclick="addMem()">Запомнить</button>
    ${state.memory.slice(0, 12).map(m => `<div class="mem"><span>${esc(m.text)}</span><i onclick="delMem('${m.id}')">✕</i></div>`).join('') || '<div class="muted">Пока пусто</div>'}
  </div>

  <div class="h2">Статистика</div>
  <div class="stats">
    <div class="stat"><b>${state.stats.asks}</b><span>${pl(state.stats.asks, ['вопрос', 'вопроса', 'вопросов'])}</span></div>
    <div class="stat"><b>${state.stats.tools}</b><span>${pl(state.stats.tools, ['API-вызов', 'API-вызова', 'API-вызовов'])}</span></div>
    <div class="stat"><b>${state.stats.evidence}</b><span>${pl(state.stats.evidence, ['порция данных', 'порции данных', 'порций данных'])}</span></div>
    <div class="stat"><b>${state.stats.models}</b><span>${pl(state.stats.models, ['ответ ИИ', 'ответа ИИ', 'ответов ИИ'])}</span></div>
  </div>

  <div class="row" style="margin-top:14px">
    <button class="btn ghost" onclick="exportChat()">⤓ Весь чат в файл</button>
    <button class="btn ghost" onclick="resetAll()">⟲ Сброс</button>
  </div>
  <p class="muted" style="text-align:center;padding:14px 0">ПУЛЬС v5 · ${online ? 'сеть есть' : 'офлайн'}</p>`;
}
function setSetting(k, v) { state.settings[k] = v; save(); haptic(); render(); toast('Готово'); }
function setBrain(v) {
  state.settings.brain = v; save(); render();
  toast(v === 'free' ? '🪶 только бесплатные ходы' : state.settings.key ? '⚡ топ-модели + страховка бесплатными ходами' : '⚡ turbo включён, но ключа нет — работают бесплатные ходы');
}
function saveKey() {
  const el = $('#keyInput'); if (!el) return;
  state.settings.key = el.value.trim(); state.keyInfo = null; delete state.keyFail; save();
  toast(state.settings.key ? '🔑 Сохраняю и проверяю ключ…' : 'Ключ убран · работают бесплатные ходы');
  if (state.settings.key) state.settings.brain = 'auto';
  render();
  if (state.settings.key) checkKey();
}
function addMem() {
  const el = $('#memInput'); const v = (el?.value || '').trim(); if (!v) return;
  TOOLS.remember.run(v); render(); toast('Запомнил ✅');
}
function delMem(id) { state.memory = state.memory.filter(m => m.id !== id); save(); render(); }
function exportChat() {
  const body = state.thread.map(m => m.role === 'user' ? `\n## ${m.text}\n` : `\n${m.raw || ''}\n\nИсточники: ${(m.sources || []).map(s => s.url).join(' , ')}\n`).join('\n');
  if (!body.trim()) return toast('Чат пуст');
  download('puls-chat-' + Date.now() + '.md', '# Мой диалог с ПУЛЬС\n' + body); toast('Скачал ⤓');
}
function resetAll() { localStorage.removeItem(LS); location.reload(); }

/* ============================================================
   ОТПРАВКА ВОПРОСА
   ============================================================ */
async function ask(text) {
  const q = String(text || '').trim(); if (!q) return;
  if (running) return toast('Агент уже думает — нажми ✕, чтобы остановить');
  running = true; abort = false; netPenalty = 0;

  const id = uid();
  state.thread.push({ role: 'user', text: q });
  state.thread.push({ id, role: 'ai', live: true, q, stage: 'закладываю план…', traceRows: [] });
  state.stats.asks++; save();
  if (view !== 'chat') view = 'chat';
  render(); scrollChat(); haptic(14);
  setSendState(true);

  const m = byId(id);
  try {
    await runQuestion(q, m);
    if (m.live) { Object.assign(m, finishLocal(q, [], Date.now())); }
    if (!m.live && m.raw) {
      state.runs.unshift({ icon: '✦', title: q.slice(0, 48), when: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }), note: (m.tools || 0) + ' инстр. · ' + (m.sources || []).length + ' ист.' });
      state.runs = state.runs.slice(0, 8);
    }
    save();
  } catch (e) {
    Object.assign(m, finishLocal(q, [], Date.now()));
    m.html += '<div class="muted" style="margin-top:8px">сбой: ' + esc(e.message) + '</div>';
    save();
  } finally {
    running = false;
    setSendState(false);
    repaint(id, true);
    scrollChat();
  }
}
function stopAgent() { abort = true; toast('Останавливаю…'); }
function setSendState(busy) {
  const b = $('#sendBtn'); if (!b) return;
  b.textContent = busy ? '✕' : '➤';
  b.classList.toggle('busy', !!busy);
}

/* ============================================================
   СТАРТ
   ============================================================ */
function afterRender() {
  const ta = $('#input');
  if (ta && !ta.dataset.bound) {
    ta.dataset.bound = '1';
    ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 104) + 'px'; });
    ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  }
}
function send() {
  const ta = $('#input'); if (!ta) return;
  const v = ta.value.trim(); if (!v) return;
  ta.value = ''; ta.style.height = 'auto';
  ask(v);
}
function doSearch() {
  const v = ($('#addr')?.value || '').trim(); if (!v) return;
  $('#addr').value = '';
  ask(v);
}
function voice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('Браузер не слушает голос — набери текстом');
  const r = new SR(); r.lang = 'ru-RU'; r.interimResults = false;
  toast('🎤 Говори…', 5000);
  r.onresult = e => ask(e.results[0][0].transcript);
  r.onerror = () => toast('Не расслышал');
  r.start();
}
function haptic(ms = 8) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} }
function toast(text, ms = 2300) {
  const box = $('#toasts'); if (!box) return;
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text; box.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = '.3s'; setTimeout(() => t.remove(), 320); }, ms);
}

function splash() {
  const el = document.createElement('div');
  el.className = 'splash';
  el.innerHTML = `
    <div class="big">◉</div>
    <h1>ПУЛЬС<br><em>агент, а не чат-бот</em></h1>
    <p>План → инструменты → данные → консилиум моделей → ответ со ссылками.</p>
    <div class="feat">
      <div><span>📚</span>Википедия и новости: реальные источники</div>
      <div><span>🌤</span>Погода, курсы, GitHub, HN — живые API</div>
      <div><span>▶️</span>JavaScript исполняется прямо в браузере</div>
      <div><span>🧠</span>Несколько моделей сверяют ответы</div>
    </div>
    <button class="btn wide" style="padding:15px" onclick="startApp()">Войти 🚀</button>`;
  el.style.position = 'fixed';
  document.body.appendChild(el);
}
function startApp() {
  state.onboarded = true; save();
  const el = $('.splash');
  if (el) { el.style.transition = '.4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 400); }
  view = 'home'; render(); haptic(20);
}
function init() {
  if (booted) return;
  booted = true;
  if (!$('#mainInner')) $('#main')?.insertAdjacentHTML('beforeend', '<div id="mainInner"></div>');
  $$('.bnav button').forEach(b => b.onclick = () => go(b.dataset.id));
  $('#sendBtn') && ($('#sendBtn').onclick = () => { if (running) { abort = true; toast('Останавливаю…'); return; } send(); });
  $('#goBtn') && ($('#goBtn').onclick = doSearch);
  $('#micBtn') && ($('#micBtn').onclick = voice);
  $('#addr')?.addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  window.addEventListener('online', () => { online = true; render(); });
  window.addEventListener('offline', () => { online = false; render(); });
  probeCatalog(); probeLanes();
  if (!state.onboarded) splash(); else render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
function go(v) { view = v; render(); haptic(); }
document.addEventListener('DOMContentLoaded', init);

/* отладочный вход: в консоли браузера можно тыкать в движок руками */
window.PULS = {
  state, TOOLS, POOL, ROUTES,
  ask, go, stop: () => { abort = true; },
  plan: q => makePlan(q),
  modelText, laneQueue, laneAsk, LANES, laneNotes, laneBad, laneGap, entities, cleanQuery, entsArg, entWords,
  laneCounts, reset: laneReset, checkKey, loadTurbo, todayUsage,
  ask2: async q => { const m = { id: uid(), role: 'ai', live: true, q, stage: '', traceRows: [] }; state.thread.push(m); await runQuestion(q, m); return m; },
  net: () => checkNet(),
};
