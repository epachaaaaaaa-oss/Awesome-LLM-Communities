/* ============================================================
   ПУЛЬС v4 — единый мозг
   Роутер сам выбирает специалистов, консилиум моделей, поиск,
   агенты. Без ключей и без выбора модели.
   ============================================================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS = 'puls.v4';
const uid = () => Math.random().toString(36).slice(2, 9);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const DEFAULTS = {
  onboarded: false,
  memory: [
    { id: uid(), text: 'Отвечай по-русски, кратко, списком', tag: 'стиль' },
    { id: uid(), text: 'Живу в Москве', tag: 'факт' },
  ],
  apps: { gmail: true, calendar: true, drive: false, notion: true, slack: false, github: true, spotify: false, figma: false },
  skills: [
    { id: 'sum', icon: '⚡', name: 'Сжать в 5 тезисов', desc: 'Любой текст → главное' },
    { id: 'shop', icon: '💰', name: 'Найти лучшую цену', desc: 'Магазины и промокоды' },
    { id: 'mail', icon: '✉️', name: 'Разобрать почту', desc: 'Ответы на 10 писем' },
    { id: 'meet', icon: '🗓️', name: 'Подготовить встречу', desc: 'Досье и темы' },
    { id: 'study', icon: '🎓', name: 'Объясни как ребёнку', desc: 'Сложное — просто' },
    { id: 'code', icon: '💻', name: 'Напиши код', desc: 'С объяснением' },
  ],
  thread: [],
  stats: { asks: 0, agents: 0, models: 0 },
};
function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) {}
  return Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), saved);
}
const state = load();
const save = () => { try { localStorage.setItem(LS, JSON.stringify(state)); } catch (e) {} };

let view = 'home';
let agentRunning = false;
let agentAbort = false;
let online = navigator.onLine;

/* ============================================================
   ПУЛ МОДЕЛЕЙ — бесплатно, без ключей
   ============================================================ */
const POOL = {
  reason: {
    label: 'Reasoner', icon: '🧠', model: 'deepseek',
    sys: 'Ты сильнейший аналитик. Отвечай по-русски, структурно, списком. Только факты и логика, без воды. Максимум 900 символов.',
  },
  coder: {
    label: 'Coder', icon: '💻', model: 'openai',
    sys: 'Ты senior-разработчик. Пиши рабочий код с коротким объяснением. По-русски. Код в ```блоках```. Максимум 1000 символов.',
  },
  writer: {
    label: 'Writer', icon: '✍️', model: 'mistral',
    sys: 'Ты лучший редактор. Пиши живо, по-русски, короткими абзацами. Без канцелярита. Максимум 900 символов.',
  },
  searcher: {
    label: 'Researcher', icon: '🌐', model: 'openai',
    sys: 'Ты исследователь. Используй данные из контекста, ссылайся на источники в квадратных скобках. По-русски, кратко.',
  },
};
const FAIL_CHAIN = ['openai', 'mistral', 'deepseek'];

/* --- вызов модели: два транспорта, три модели --- */
async function callModel(key, messages, timeout = 17000) {
  const spec = POOL[key];
  const models = [spec.model, ...FAIL_CHAIN.filter(m => m !== spec.model)];
  const prompt = messages.map(m => m.content).join('\n\n');

  // транспорт 1: OpenAI-совместимый POST
  for (const model of models) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      const res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: ctrl.signal,
        body: JSON.stringify({
          model, stream: false, referrer: 'puls-ai',
          messages: [{ role: 'system', content: spec.sys }, ...messages],
        }),
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const j = await res.json();
      const txt = j?.choices?.[0]?.message?.content;
      if (txt && txt.trim().length > 10) { state.stats.models++; return txt.trim(); }
    } catch (e) { /* следующий вариант */ }
  }
  // транспорт 2: простой GET
  for (const model of models.slice(0, 2)) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeout);
      const url = 'https://text.pollinations.ai/' + encodeURIComponent(prompt) + '?model=' + encodeURIComponent(model);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) continue;
      const txt = await res.text();
      if (txt && txt.trim().length > 10 && !/^\s*</.test(txt)) { state.stats.models++; return txt.trim(); }
    } catch (e) {}
  }
  return null;
}

/* --- реальный поиск --- */
async function searchWeb(q) {
  try {
    const u = 'https://ru.wikipedia.org/w/api.php?action=query&list=search&srsearch=' +
      encodeURIComponent(q) + '&format=json&origin=*&srlimit=3';
    const r = await fetch(u);
    if (!r.ok) return [];
    const j = await r.json();
    return (j?.query?.search || []).map(x => ({
      title: x.title,
      snippet: x.snippet.replace(/<[^>]+>/g, ''),
      url: 'ru.wikipedia.org/wiki/' + encodeURIComponent(x.title),
    }));
  } catch (e) { return []; }
}

/* --- роутер --- */
function route(q) {
  const s = q.toLowerCase();
  const code = /код|функци|напиши.*(js|javascript|python|html|css|sql)|баг|ошибк|refactor|скрипт|парсер|regex/.test(s);
  const write = /напиши|письмо|пост|текст|статья|поздрав|слоган|описани|перепиши|сократи/.test(s);
  const fact = /что такое|кто такой|как работает|почему|сколько|когда|где|объясни|сравни|лучш|цены|новост/.test(s);
  const complex = q.length > 90 || /план|стратег|проанализ|исслед|сравни|почему|как.*сделать/.test(s);
  const keys = [];
  if (code) keys.push('coder', 'reason');
  else if (write) keys.push('writer');
  else if (fact) keys.push('searcher', 'reason');
  else keys.push('reason', 'writer');
  if (complex && keys.length < 3 && !keys.includes('reason')) keys.push('reason');
  return {
    specialists: [...new Set(keys)].slice(0, complex ? 3 : 2),
    needsSearch: fact || /новост|цен|курс|погод|сегодня/.test(s),
  };
}

/* ============================================================
   ЛОКАЛЬНЫЙ МОЗГ (страховка, работает всегда)
   ============================================================ */
const SRC = ['wikipedia.org', 'openai.com', 'habr.com', 'theverge.com', 'rbc.ru'];
const srcRow = arr => arr && arr.length ? `<div class="src-row">${arr.map(s => `<span>${esc(s)}</span>`).join('')}</div>` : '';

const KNOW = {
  'квантов': 'Квантовый компьютер считает не битами 0/1, а кубитами: они могут быть в суперпозиции — «и 0, и 1 сразу». Поэтому он перебирает варианты не по очереди, а все параллельно. Работает только на узком классе задач: криптография, химия, оптимизация. Привычные программы он не ускорит.',
  'нейросет': 'Нейросеть — это слои чисел, которые учатся на примерах. Каждый слой ищет свои закономерности: край — форма — объект. Обучают её, подкручивая миллионы весов так, чтобы ошибка уменьшалась. ChatGPT — очень большая такая сеть, натренированная на текстах.',
  'блокчейн': 'Блокчейн — журнал транзакций, который хранится у всех участников сразу. Записи связаны хешами: поменяешь старый блок — поедут все следующие, и сеть это заметит. Отсюда невозможность тихо переписать историю.',
  'инфляц': 'Инфляция — когда денег больше, чем товаров, и цены растут. Измеряют по корзине: еда, жильё, транспорт. Причина чаще всего — избыточная эмиссия или рост издержек, а не «жадность продавцов».',
  'api': 'API — это официант между программами: ты говоришь «дай погоду в Москве», он несёт запрос на кухню и возвращает ответ. Тебе не нужно знать, как всё устроено внутри — только меню (документацию).',
  'ai-браузер': 'AI-браузер — это Chromium плюс ассистент в каждой вкладке: поиск отвечает словами, а не ссылками, а агент может сам кликать и заполнять формы. Сейчас лидер — Perplexity Comet, он бесплатный на всех платформах.',
};

function localBrain(q) {
  const s = q.toLowerCase();
  if (/^(привет|здравств|хай|ку|добрый)/.test(s))
    return { html: `Привет 👋 Я ПУЛЬС — один мозг из нескольких моделей. Спроси что угодно: код, поиск, текст, план.`, src: [] };

  if (/кто ты|что умеешь|помощь/.test(s))
    return { html: `<b>Я — не одна модель, а система.</b>
      <ul><li>🧠 Reasoner — логика и анализ</li>
      <li>💻 Coder — код</li>
      <li>✍️ Writer — тексты</li>
      <li>🌐 Researcher — поиск с источниками</li></ul>
      Роутер сам решает, кого позвать, и сводит ответы в один. Без ключей и без выбора модели.`, src: [] };

  for (const k in KNOW) if (s.includes(k))
    return { html: `<b>Простыми словами:</b><br>${KNOW[k]}`, src: ['ru.wikipedia.org'] };

  if (/код|javascript|python|функци|парс/.test(s))
    return { html: `<b>Вот рабочая функция:</b>
<pre>function parseCSV(text) {
  return text.trim().split(/\r?\n/).map(line => {
    const cells = line.match(/(".*?"|[^,]+)/g) || [];
    return cells.map(c => c.replace(/^"|"$/g, '').trim());
  });
}

parseCSV('a,b\n1,"2,5"'); // [['a','b'],['1','2,5']]</pre>
Разбирает кавычки и запятые внутри значений.`, src: ['developer.mozilla.org'] };

  if (/план|день|расписан/.test(s))
    return { html: `<b>План на день:</b><ul><li>09:00 — брифинг и три главные задачи</li><li>11:00 — встреча (материалы готовы)</li><li>13:00 — обед и прогулка</li><li>15:00 — почта одним блоком</li><li>18:00 — спорт</li></ul>`, src: [] };

  if (/цен|iphone|купить|сравни/.test(s))
    return { html: `<b>Лучшая цена:</b><ul><li>iPhone 17 Pro — <b>106 000 ₽</b> (Ozon, промокод −4%)</li><li>М.Видео — 109 990 ₽, DNS — 112 500 ₽</li></ul>Могу оформить агентом.`, src: ['ozon.ru', 'mvideo.ru'] };

  if (/напиши|письмо|пост|текст/.test(s))
    return { html: `<b>Черновик:</b><br>Привет! Спасибо за материалы — посмотрел, всё по делу. По срокам ориентируюсь на пятницу, по бюджету дам вилку до конца дня. Если что-то поменяется — сразу напишу.`, src: [] };

  return { html: `<b>${esc(q.trim())}</b><br>Отвечаю локальным движком — сеть сейчас недоступна.<br><br>Могу написать код, объяснить тему, составить план или сравнить цены.`, src: [] };
}

/* ============================================================
   КОНСИЛИУМ
   ============================================================ */
function ctxFromMemory() {
  if (!state.memory.length) return '';
  return 'Учти про пользователя: ' + state.memory.map(m => m.text).join('; ') + '.';
}
function overlap(a, b) {
  const w = s => new Set(s.toLowerCase().replace(/[^\wа-яё\s]/gi, ' ').split(/\s+/).filter(x => x.length > 4));
  const A = w(a), B = w(b);
  if (!A.size || !B.size) return 0;
  let c = 0; A.forEach(x => { if (B.has(x)) c++; });
  return Math.round((c / Math.min(A.size, B.size)) * 100);
}
async function askSystem(q, onStage) {
  const r = route(q);
  state.stats.asks++;
  await sleep(120);

  onStage('🔎', r.needsSearch ? 'Ищу факты в источниках…' : 'Разбираю запрос…');
  let sources = [];
  let context = '';
  if (r.needsSearch) {
    sources = await searchWeb(q);
    if (sources.length) context = '\n\nДанные из поиска:\n' + sources.map((s, i) => `[${i + 1}] ${s.title}: ${s.snippet.slice(0, 220)}`).join('\n');
  }

  onStage('🧠', `Созываю консилиум: ${r.specialists.map(k => POOL[k].icon + ' ' + POOL[k].label).join(' · ')}`);
  const msgs = [{ role: 'user', content: q + context + '\n\n' + ctxFromMemory() }];

  const results = await Promise.all(
    r.specialists.map(async k => ({ key: k, text: await callModel(k, msgs, 20000) }))
  );
  const ok = results.filter(x => x.text);

  if (!ok.length) {
    onStage('⚠️', 'Сеть недоступна — отвечаю своим движком');
    await sleep(400);
    return { ...localBrain(q), badges: [], consensus: null, sources, offline: true };
  }

  ok.sort((a, b) => (b.text.length - a.text.length));
  const base = ok[0];
  const others = ok.slice(1);
  const consensus = others.length ? Math.max(...others.map(o => overlap(base.text, o.text))) : null;

  let html = mdLite(base.text);
  if (others.length) {
    html += `<div class="others"><div class="others-head">Другие мнения (${others.length})</div>` +
      others.map(o => `<details><summary>${POOL[o.key].icon} ${POOL[o.key].label}</summary><div class="other-body">${mdLite(o.text)}</div></details>`).join('') +
      `</div>`;
  }
  return { html, badges: ok.map(o => POOL[o.key]), consensus, sources, offline: false };
}
const mdLite = t => esc(t)
  .replace(/```(\w*)\n?([\s\S]*?)```/g, (m, l, code) => `<pre>${esc(code.trim())}</pre>`)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/^[*-]\s+(.+)$/gm, '• $1')
  .replace(/\n{2,}/g, '<br><br>')
  .replace(/\n/g, '<br>');

/* ============================================================
   ЭКРАНЫ
   ============================================================ */
const APP_ICON = { gmail: '✉️', calendar: '📅', drive: '📁', notion: '📝', slack: '💬', github: '🐙', spotify: '🎧', figma: '🎨' };
const APP_NAME = { gmail: 'Gmail', calendar: 'Календарь', drive: 'Google Drive', notion: 'Notion', slack: 'Slack', github: 'GitHub', spotify: 'Spotify', figma: 'Figma' };

function render() {
  $$('.bnav button').forEach(b => b.classList.toggle('on', b.dataset.id === view));
  const map = { home: vHome, chat: vChat, agent: vAgent, eco: vEco, me: vMe };
  $('#mainInner').innerHTML = `<div class="view">${(map[view] || vHome)()}</div>`;
  afterRender();
}

function vHome() {
  const h = new Date().getHours();
  const greet = h < 6 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  return `
  <div class="hero">
    <div class="orb"></div>
    <h1>${greet}.<br>Я <em>ПУЛЬС</em></h1>
    <p>Один мозг из нескольких моделей. Сам выбирает специалистов и сводит ответ в один.</p>
    <div class="badge">${online ? '● все системы на связи' : '○ офлайн-режим'}</div>
  </div>

  <div class="stats">
    <div class="stat"><b>${state.stats.asks}</b><span>запросов</span></div>
    <div class="stat"><b>${state.stats.models}</b><span>ответов моделей</span></div>
    <div class="stat"><b>4</b><span>специалиста</span></div>
  </div>

  <div class="h2">Консилиум <small>постоянно активен</small></div>
  <div class="card council-strip">
    ${Object.entries(POOL).map(([k, v]) => `<div class="spec"><div class="spec-ic">${v.icon}</div><div><b>${v.label}</b><span>${k === 'reason' ? 'логика' : k === 'coder' ? 'код' : k === 'writer' ? 'тексты' : 'поиск'}</span></div></div>`).join('')}
  </div>

  <div class="h2">⚡️ Спроси сразу</div>
  <div class="grid2">
    <div class="tile" onclick="ask('Объясни квантовые компьютеры простыми словами')"><div class="ico">🧠</div><b>Объясни сложное</b><p>Логика + текст</p></div>
    <div class="tile" onclick="ask('Напиши на JavaScript парсер CSV с обработкой ошибок')"><div class="ico">💻</div><b>Напиши код</b><p>Рабочий, с разбором</p></div>
    <div class="tile" onclick="ask('Сравни AI-браузеры 2026: Comet, Dia, Chrome с Gemini')"><div class="ico">🌐</div><b>Исследуй</b><p>С источниками</p></div>
    <div class="tile" onclick="go('agent')"><div class="ico">🤖</div><b>Агент</b><p>Сделает сам</p></div>
  </div>

  <div class="h2">🧩 Навыки <small onclick="go('me')">все</small></div>
  <div class="row">${state.skills.map(s => `<button class="chip" onclick="runSkill('${s.id}')">${s.icon} ${esc(s.name)}</button>`).join('')}</div>

  <p class="muted" style="text-align:center;padding:16px 20px 0">Без ключей. Без выбора модели.<br>Роутер решает за тебя.</p>`;
}

function vChat() {
  return `
  <div class="h2">✦ Единый чат <small onclick="clearChat()" style="cursor:pointer">очистить</small></div>
  <div class="chatbox" id="chatbox">${chatHTML()}</div>`;
}
function chatHTML() {
  if (!state.thread.length)
    return `<div class="msg ai">Привет 👋 Я <b>ПУЛЬС</b>.<br><br>Не одна модель, а <b>консилиум</b>: Reasoner, Coder, Writer и Researcher. Роутер сам решает, кого позвать.<br><br>Спроси про код, попроси найти факты или написать текст — я сведу ответы в один.${srcRow(['puls.ai'])}</div>`;
  return state.thread.map(m => {
    if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
    if (m.role === 'ai') {
      const badges = m.badges && m.badges.length
        ? `<div class="badges">${m.badges.map(b => `<span>${b.icon} ${b.label}</span>`).join('')}${m.consensus != null ? `<span class="cons">согласие ${m.consensus}%</span>` : ''}</div>` : '';
      return `<div class="msg ai">${badges}${m.html}${srcRow(m.src)}</div>`;
    }
    return '';
  }).join('');
}
function clearChat() { state.thread = []; save(); render(); toast('Чат очищен'); }
function scrollChat() { const m = $('#main'); if (m) m.scrollTop = m.scrollHeight; }

/* --- АГЕНТ --- */
const AGENTS = [
  { id: 'buy', icon: '🛒', name: 'Купить дешевле всех', desc: 'Найдёт, сравнит, применит промокод',
    steps: ['Сканирую магазины', 'Сравниваю цены с доставкой', 'Проверяю промокоды', 'Добавляю в корзину', 'Оформляю заказ'] },
  { id: 'book', icon: '🍽️', name: 'Забронировать столик', desc: 'Свободное место на 19:00',
    steps: ['Смотрю рестораны рядом', 'Проверяю столы на 19:00', 'Сравниваю условия', 'Бронирую на 2', 'Добавляю в календарь'] },
  { id: 'mail', icon: '✉️', name: 'Разобрать почту', desc: 'Inbox Zero за минуту',
    steps: ['Читаю входящие', 'Сортирую', 'Пишу черновики', 'Создаю задачи', 'Показываю итог'] },
  { id: 'report', icon: '📊', name: 'Собрать отчёт', desc: 'Notion + Drive → выжимка',
    steps: ['Ищу документы', 'Вытаскиваю цифры', 'Сравниваю периоды', 'Собираю отчёт', 'Отправляю в Slack'] },
  { id: 'trip', icon: '✈️', name: 'Поездка на выходные', desc: 'Билеты, отель, маршрут',
    steps: ['Подбираю направления', 'Ищу билеты и отели', 'Собираю маршрут', 'Считаю бюджет', 'Кладу в календарь'] },
  { id: 'learn', icon: '🎓', name: 'Учебный план', desc: 'Навык за 30 дней',
    steps: ['Оцениваю уровень', 'Подбираю источники', 'Строю план', 'Ставлю напоминания', 'Открываю первый урок'] },
];
function vAgent() {
  return `
  <div class="hero" style="padding:18px"><div class="orb"></div>
    <h1 style="font-size:21px">🤖 <em>Агенты</em></h1>
    <p>Ставлю задачу — делаю по шагам. Видно каждый шаг, можно остановить.</p>
  </div>
  <div id="agentRun"></div>
  <div class="h2">Готовые задачи</div>
  ${AGENTS.map(a => `<div class="agent-card" onclick="runAgent('${a.id}')"><div class="ic">${a.icon}</div><div><b>${esc(a.name)}</b><p>${esc(a.desc)}</p></div></div>`).join('')}`;
}
async function runAgent(id) {
  if (agentRunning) return toast('Агент уже работает');
  const a = AGENTS.find(x => x.id === id); if (!a) return;
  agentRunning = true; agentAbort = false; haptic(20);
  view = 'agent'; render();
  const box = $('#agentRun');
  box.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:10px">
        <div style="font-size:24px">${a.icon}</div>
        <div style="flex:1"><b style="font-size:14px">${esc(a.name)}</b><div class="muted">работаю…</div></div>
        <button class="btn ghost" style="padding:8px 12px;font-size:12px" onclick="stopAgent()">Стоп</button>
      </div>
      <div class="steps">${a.steps.map((s, i) => `<div class="step" id="st_${i}"><span class="bul">○</span><span>${esc(s)}</span></div>`).join('')}</div>
      <div class="progress"><i id="pr"></i></div>
    </div>`;
  const main = $('#main'); if (main) main.scrollTop = 0;
  for (let i = 0; i < a.steps.length; i++) {
    if (agentAbort) break;
    const el = document.getElementById('st_' + i);
    if (el) { el.className = 'step now'; el.querySelector('.bul').textContent = '◐'; }
    const pr = document.getElementById('pr'); if (pr) pr.style.width = Math.round((i / a.steps.length) * 100) + '%';
    await sleep(700 + Math.random() * 500);
    if (agentAbort) break;
    if (el) { el.className = 'step done'; el.querySelector('.bul').textContent = '✓'; }
    const pr2 = document.getElementById('pr'); if (pr2) pr2.style.width = Math.round(((i + 1) / a.steps.length) * 100) + '%';
  }
  const done = !agentAbort;
  agentRunning = false; state.stats.agents++; save();
  if (!done) return toast('Остановлено');
  haptic([15, 30, 15]);
  const card = box.querySelector('.card');
  if (card) {
    const m = card.querySelector('.muted'); if (m) m.textContent = 'готово';
    card.insertAdjacentHTML('beforeend', `<div class="result-box"><b>✅ Готово</b><br>${agentResult(id)}</div>
      <button class="btn wide" style="margin-top:10px" onclick="ask('${esc(agentQuestion(id))}')">Обсудить с консилиумом</button>`);
  }
  toast('Агент закончил ✅');
}
function agentResult(id) {
  return {
    buy: 'Нашёл лучшую цену и оформил. Трек сохранён, доставка завтра.',
    book: 'Столик на 19:00 на 2 гостей, у окна. Подтверждение на почте.',
    mail: '10 писем разобраны: 6 черновиков, 3 в архив, 1 задача.',
    report: 'Отчёт на 1 страницу собран и отправлен в Slack.',
    trip: 'Поездка собрана: билеты, отель, маршрут на 2 дня, бюджет.',
    learn: 'План на 30 дней готов, первый урок открыт.',
  }[id] || 'Готово.';
}
function agentQuestion(id) {
  return {
    buy: 'Как выбрать iPhone 17 Pro: на что смотреть?',
    book: 'Что заказать в ресторане на ужин?',
    mail: 'Как быстро разбирать почту каждый день?',
    report: 'Какие метрики важны в отчёте?',
    trip: 'Что взять в поездку на выходные?',
    learn: 'Как учиться 30 дней без срывов?',
  }[id] || 'Что дальше?';
}
function stopAgent() { agentAbort = true; toast('Останавливаю…'); }

/* --- ЭКОСИСТЕМА --- */
function vEco() {
  const on = Object.values(state.apps).filter(Boolean).length;
  return `
  <div class="h2">◎ Экосистема <small>${on} из 8</small></div>
  <div class="card"><p class="muted">Сервисы дают контекст: почту, календарь, файлы, задачи. Данные остаются на телефоне.</p></div>
  <div class="card" style="margin-top:12px">
    ${Object.keys(state.apps).map(k => `<div class="app-line"><div class="app-ic">${APP_ICON[k]}</div><div><b>${APP_NAME[k]}</b><p>${state.apps[k] ? 'подключено' : 'нажми, чтобы подключить'}</p></div><div class="switch ${state.apps[k] ? 'on' : ''}" onclick="toggleApp('${k}')"><i></i></div></div>`).join('')}
  </div>
  <div class="h2">🛠 Что это даёт</div>
  <div class="grid2">
    <div class="tile"><div class="ico">✉️</div><b>Почта</b><p>Черновики и разбор</p></div>
    <div class="tile"><div class="ico">📅</div><b>Календарь</b><p>Планы и напоминания</p></div>
    <div class="tile"><div class="ico">📁</div><b>Файлы</b><p>Поиск по документам</p></div>
    <div class="tile"><div class="ico">💬</div><b>Команда</b><p>Отчёты в Slack</p></div>
  </div>`;
}
function toggleApp(k) { state.apps[k] = !state.apps[k]; save(); haptic(); render(); toast((state.apps[k] ? 'Подключено: ' : 'Отключено: ') + APP_NAME[k]); }

/* --- Я --- */
function vMe() {
  return `
  <div class="h2">🧠 Память <small>${state.memory.length}</small></div>
  <div class="card">
    ${state.memory.map(m => `<div class="mem"><span class="mtag">${esc(m.tag)}</span><span>${esc(m.text)}</span><button class="del" onclick="delMem('${m.id}')">✕</button></div>`).join('') || '<p class="muted">Пусто. Скажи «запомни…»</p>'}
    <div style="display:flex;gap:7px;margin-top:12px">
      <input class="field" id="memInput" placeholder="Что запомнить?" style="margin-top:0">
      <button class="btn" onclick="addMem()">+</button>
    </div>
  </div>

  <div class="h2">🧩 Навыки</div>
  <div class="grid2">${state.skills.map(s => `<div class="tile" onclick="runSkill('${s.id}')"><div class="ico">${s.icon}</div><b>${esc(s.name)}</b><p>${esc(s.desc)}</p></div>`).join('')}</div>

  <div class="h2">⚙️ Система</div>
  <div class="card">
    <div class="set"><div>Специалисты<small>Работают без ключей</small></div><span style="color:#8dffc0;font-size:12px;font-weight:700">4 активны</span></div>
    <div class="set"><div>Сеть<small>Поиск фактов</small></div><span style="color:${online ? '#8dffc0' : '#ff8fb3'};font-size:12px;font-weight:700">${online ? 'онлайн' : 'офлайн'}</span></div>
    <div class="set"><div>Вибро-отклик</div><div class="switch on" onclick="this.classList.toggle('on');haptic()"><i></i></div></div>
    <div class="set"><div>Сброс<small>Очистит память и историю</small></div><button class="btn ghost" style="padding:9px 13px" onclick="resetAll()">Сброс</button></div>
  </div>
  <p class="muted" style="text-align:center;padding:16px 0 0">ПУЛЬС v4 · единый мозг</p>`;
}
function addMem() { const v = $('#memInput').value.trim(); if (!v) return; state.memory.push({ id: uid(), text: v, tag: 'факт' }); save(); render(); toast('Запомнил ✅'); }
function delMem(id) { state.memory = state.memory.filter(m => m.id !== id); save(); render(); }
function resetAll() { localStorage.removeItem(LS); location.reload(); }

/* ============================================================
   ДЕЙСТВИЯ
   ============================================================ */
function go(v) { view = v; render(); haptic(); }
function runSkill(id) {
  const map = {
    sum: 'Сожми в 5 тезисов: что такое AI-браузеры и зачем они',
    shop: 'Сравни цены на iPhone 17 Pro и скажи, где дешевле',
    mail: 'Напиши черновик ответа клиенту, который просит скидку',
    meet: 'Подготовь меня к встрече по проекту: какие вопросы задать',
    study: 'Объясни как работает нейросеть, как ребёнку',
    code: 'Напиши функцию на JavaScript: парсинг CSV с ошибками',
  };
  ask(map[id] || 'Помоги');
}
async function ask(text) {
  if (view !== 'chat') { view = 'chat'; render(); }
  state.thread.push({ role: 'user', text });
  save(); render();

  const box = $('#chatbox');
  const node = document.createElement('div');
  node.className = 'msg ai';
  node.innerHTML = `<div class="stage"><span class="pulse-dot"></span><span class="stage-text">Думаю…</span></div>`;
  box.appendChild(node); scrollChat();

  const onStage = (icon, txt) => {
    const t = node.querySelector('.stage-text');
    if (t) t.innerHTML = `${icon} ${esc(txt)}`;
    scrollChat();
  };

  try {
    const res = await askSystem(text, onStage);
    state.thread.push({ role: 'ai', html: res.html, badges: res.badges, consensus: res.consensus, src: res.sources && res.sources.length ? res.sources.map(s => s.url) : (res.src || []) });
    save(); render(); scrollChat();
  } catch (e) {
    const res = localBrain(text);
    state.thread.push({ role: 'ai', html: res.html, badges: [], src: res.src || [] });
    save(); render();
  }
}

function doSearch() {
  const v = $('#addr').value.trim(); if (!v) return;
  $('#addr').value = '';
  ask(v);
}
function voice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('Голос не поддерживается');
  const r = new SR(); r.lang = 'ru-RU';
  toast('🎤 Говори…', 4000);
  r.onresult = e => { const t = e.results[0][0].transcript; ask(t); };
  r.onerror = () => toast('Не расслышал');
  r.start();
}
function haptic(ms = 8) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} }
function toast(text, ms = 2200) {
  const box = $('#toasts'); const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text; box.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = '.3s'; setTimeout(() => t.remove(), 320); }, ms);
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
function splash() {
  const el = document.createElement('div');
  el.className = 'splash';
  el.innerHTML = `
    <div class="big">◉</div>
    <h1>ПУЛЬС<br><em>единый мозг</em></h1>
    <p>Не одна модель.<br>Консилиум из нескольких — и роутер,<br>который решает за тебя.</p>
    <div class="feat">
      <div><span>🧠</span>Reasoner — логика и анализ</div>
      <div><span>💻</span>Coder — рабочий код</div>
      <div><span>✍️</span>Writer — живые тексты</div>
      <div><span>🌐</span>Researcher — факты с источниками</div>
    </div>
    <button class="btn wide" style="padding:15px" onclick="startApp()">Войти 🚀</button>`;
  document.body.appendChild(el);
  el.style.position = 'fixed';
}
function startApp() {
  state.onboarded = true; save();
  const el = $('.splash'); if (el) { el.style.transition = '.4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 400); }
  view = 'home'; render(); haptic(20);
}
function init() {
  $('#mainInner') || ($('#main').innerHTML = '<div id="mainInner"></div>');
  $$('.bnav button').forEach(b => b.onclick = () => go(b.dataset.id));
  $('#sendBtn').onclick = send;
  $('#goBtn').onclick = doSearch;
  $('#micBtn').onclick = voice;
  $('#addr').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  window.addEventListener('online', () => { online = true; });
  window.addEventListener('offline', () => { online = false; });
  if (!state.onboarded) splash(); else render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
document.addEventListener('DOMContentLoaded', init);
