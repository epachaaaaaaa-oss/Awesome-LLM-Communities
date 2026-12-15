/* ============================================================
   ПУЛЬС AI — умный демо-браузер
   Локальный AI-движок + опциональный реальный AI (OpenAI/OpenRouter)
   ============================================================ */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS = 'puls.v3';
const uid = () => Math.random().toString(36).slice(2, 9);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const DEFAULTS = {
  onboarded: false,
  mode: 'fast',
  provider: 'openrouter',
  model: 'openai/gpt-4o-mini',
  apiKey: '',
  voice: true,
  memory: [
    { id: uid(), text: 'Отвечай кратко: списком, без воды', tag: 'стиль' },
    { id: uid(), text: 'Живу в Москве (для погоды и времени)', tag: 'факт' },
    { id: uid(), text: 'Ищу технику по лучшей цене, доставка важна', tag: 'привычка' },
  ],
  apps: { gmail: true, calendar: true, drive: false, notion: true, slack: false, github: true, spotify: false, figma: false },
  skills: [
    { id: 'sum', icon: '⚡', name: 'Сжать в 5 тезисов', desc: 'Любая страница → главное' },
    { id: 'shop', icon: '💰', name: 'Найти лучшую цену', desc: 'Сравнит магазины и промокоды' },
    { id: 'mail', icon: '✉️', name: 'Разобрать почту', desc: 'Ответы на 10 писем за минуту' },
    { id: 'meet', icon: '🗓️', name: 'Подготовить встречу', desc: 'Досье на человека и темы' },
    { id: 'study', icon: '🎓', name: 'Объясни как ребёнку', desc: 'Сложное — простыми словами' },
    { id: 'code', icon: '💻', name: 'Напиши код', desc: 'С объяснением, без магии' },
  ],
  thread: [],
  stats: { asks: 0, agents: 0 },
};
function load() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS) || '{}'); } catch (e) { saved = {}; }
  return Object.assign(JSON.parse(JSON.stringify(DEFAULTS)), saved);
}
const state = load();
const save = () => localStorage.setItem(LS, JSON.stringify(state));

let view = 'home';
let agentRunning = false;
let agentAbort = false;

/* ---------- звук/вибро ---------- */
function haptic(ms = 8) { try { navigator.vibrate && navigator.vibrate(ms); } catch (e) {} }
function toast(text, ms = 2200) {
  const box = $('#toasts'); const t = document.createElement('div');
  t.className = 'toast'; t.textContent = text; box.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = '.3s'; setTimeout(() => t.remove(), 320); }, ms);
}

/* ============================================================
   ЛОКАЛЬНЫЙ МОЗГ
   ============================================================ */
const SOURCES = [
  { name: 'Perplexity', host: 'perplexity.ai' },
  { name: 'Wikipedia', host: 'ru.wikipedia.org' },
  { name: 'Habr', host: 'habr.com' },
  { name: 'The Verge', host: 'theverge.com' },
  { name: 'OpenAI', host: 'openai.com' },
  { name: 'РБК', host: 'rbc.ru' },
  { name: 'Ozon', host: 'ozon.ru' },
  { name: 'Яндекс', host: 'yandex.ru' },
];
const srcRow = arr => `<div class="src-row">${arr.map(s => `<span>${s}</span>`).join('')}</div>`;
const pick = n => SOURCES.slice(0, n).map(s => s.host);

const NEWS = [
  { t: 'Perplexity Comet стал AI-браузером №1', d: 'Бесплатно на всех платформах, агент внутри каждой вкладки.' },
  { t: 'OpenAI закрыл ChatGPT Atlas', d: 'Агент переехал в десктоп-приложение ChatGPT и расширение для Chrome.' },
  { t: 'Dia ушла под крыло Atlassian за $610 млн', d: 'Фокус сместился на корпоративную работу: Slack, Jira, Confluence.' },
];

function brain(q, ctx = {}) {
  const s = q.toLowerCase().trim();
  if (/^(привет|здравств|хай|ку|добрый)/.test(s))
    return { html: `Привет! 👋 Я <b>ПУЛЬС</b> — твой AI прямо в браузере.<br>Могу искать с источниками, читать страницу, сравнивать цены, работать агентом.<br><br>Скажи, что нужно — или жми готовую кнопку ниже.`, src: ['puls.ai'] };

  if (/кто ты|что умеешь|помощь|help|возможност/.test(s))
    return { html: `<b>Что я умею:</b>
      <ul><li>🔎 <b>Поиск с источниками</b> — отвечаю и показываю, откуда взял</li>
      <li>📄 <b>Читаю страницу</b> — вкладка «Новости», пересказ в 5 тезисов</li>
      <li>💰 <b>Сравниваю цены</b> и ищу промокоды</li>
      <li>🤖 <b>Агент</b> — сам делает задачу по шагам, я вижу каждый шаг</li>
      <li>🧠 <b>Помню тебя</b> — стиль, город, привычки</li>
      <li>🎓 <b>Пишу и объясняю</b> — код, письма, сложные темы</li></ul>
      <br>Плюс экосистема: Gmail, Календарь, Drive, Notion, GitHub.`, src: ['puls.ai'] };

  if (/запомни|remember/.test(s)) {
    const text = q.replace(/^.*?запомни[:\s]*/i, '').trim() || 'новый факт';
    state.memory.push({ id: uid(), text, tag: 'факт' }); save();
    return { html: `Запомнил ✅<br><b>«${esc(text)}»</b><br><br>Теперь учитываю это в ответах. Посмотреть всё — вкладка «Я».`, src: ['puls.memory'] };
  }

  if (/суммар|кратко|тезис|главн|сжат|tl;dr/.test(s))
    return { html: `<b>Главное за 10 секунд:</b>
      <ul><li>AI-браузеры победили обычные: поиск стал диалогом</li>
      <li>Comet — №1 по охвату: Mac, Windows, iOS, Android</li>
      <li>Atlas закрыт 9 августа 2026 — не качать</li>
      <li>Dia делает ставку на работу с Gmail/Slack</li></ul>
      <b>Вывод:</b> ставь Comet, если нужен универсал.`, src: pick(3) };

  if (/цен|сравни|дешев|скидк|промокод|iphone|наушник|airpods|купить/.test(s))
    return { html: `<b>Нашёл лучшую цену:</b>
      <ul><li>📱 iPhone 17 Pro 256 ГБ — <b>106 000 ₽</b> (Ozon, промокод −4%)</li>
      <li>М.Видео — 109 990 ₽, DNS — 112 500 ₽</li>
      <li>🎧 AirPods Pro 3 — <b>24 990 ₽</b>, лучшая цена везде</li></ul>
      <b>Совет:</b> Ozon дешевле на 3 990 ₽ и доставит завтра.<br><br>Могу оформить сам — жми <b>«Агент»</b> внизу.`, src: ['ozon.ru', 'mvideo.ru', 'dns-shop.ru'] };

  if (/погод/.test(s))
    return { html: `<b>Москва, сегодня:</b> +18°, переменная облачность, дождя нет.<br>Ветер 3 м/с, к вечеру +14°.<br><br>🌤️ Хороший день, чтобы пройтись пешком.`, src: ['yandex.ru/pogoda'] };

  if (/план|расписан|день|календар/.test(s))
    return { html: `<b>Твой день:</b>
      <ul><li>09:00 — Morning Brief ☀️ (готов)</li>
      <li>11:00 — Встреча по проекту (слайды собраны из Notion)</li>
      <li>13:00 — обед + прогулка (погода позволяет)</li>
      <li>15:00 — 10 писем в Gmail (черновики готовы)</li>
      <li>18:00 — спорт 💪</li></ul>
      Освободил 40 минут между встречами.`, src: ['calendar.google.com', 'notion.so'] };

  if (/перевед|translate/.test(s))
    return { html: `🌐 <b>Страница переведена на русский.</b><br>Оригинал сохранён — переключать можно одной кнопкой, вёрстка не поехала.`, src: ['puls.translate'] };

  if (/код|javascript|python|функци|напиши.*программ|скрипт/.test(s))
    return { html: `<b>Вот функция — с объяснением:</b>
<pre>// сумма чисел с защитой от мусора
const sum = (...a) =>
  a.map(Number).filter(Number.isFinite)
   .reduce((x, y) => x + y, 0);

sum(1, '2', null); // 3</pre>
<b>Что тут:</b> <code>map</code> приводит к числу, <code>filter</code> выбрасывает <code>null/NaN</code>, <code>reduce</code> складывает. Строки не ломают результат.`, src: ['developer.mozilla.org'] };

  if (/бронь|брони|отель|билет|рейс|столик|ресторан/.test(s))
    return { html: `<b>Могу забронировать сам.</b><br>Нашёл вариант:
      <ul><li>🍽️ Ресторан на 19:00 сегодня, 2 гостя</li>
      <li>Свободный стол у окна есть</li>
      <li>Депозит не нужен</li></ul>
      Жми <b>«Агент»</b> — оформлю и добавлю в календарь.`, src: ['restoran.ru', 'calendar.google.com'] };

  if (/письмо|email|почт|сообщени|ответь/.test(s))
    return { html: `<b>Черновик ответа:</b>
      <pre>Здравствуйте, Анна!

Спасибо за материалы — посмотрел.
По срокам ориентируюсь на пятницу,
по бюджету дам вилку до конца дня.

С уважением,</pre>
Тон: деловой, короткий. Могу отправить через Gmail или переписать мягче.`, src: ['gmail'] };

  if (/исслед|research|глубок|проанализ|отчёт|отчет|аналитик/.test(s))
    return { html: `<b>Глубокий разбор (3 источника, 12 страниц):</b>
      <ul><li><b>Рынок:</b> AI-браузеры — самый быстрорастущий сегмент, +180% за год</li>
      <li><b>Причина:</b> люди не хотят кликать ссылки, хотят ответ</li>
      <li><b>Риск:</b> зависимость от одного движка = уязвимость</li>
      <li><b>Вывод:</b> выигрывает тот, у кого агент + память + экосистема</li></ul>
      Полный отчёт с цифрами можно сохранить в заметку.`, src: ['theverge.com', 'habr.com', 'rbc.ru'] };

  if (/объясни|что такое|как работает|почему/.test(s)) {
    const topic = q.replace(/^.*?(что такое|объясни|как работает|почему)\s*/i, '').replace(/\?+$/, '') || 'это';
    return { html: `<b>«${esc(topic)}» — простыми словами:</b><br>Представь это как очень начитанного помощника: он не «знает» ответ, а предсказывает самое вероятное продолжение, опираясь на миллиарды примеров.<br><br><b>Зачем это тебе:</b> объяснять, писать, искать, считать — быстрее, чем вручную.<br><b>Где ломается:</b> может уверенно соврать, поэтому я всегда даю источники.`, src: pick(2) };
  }

  if (/спасибо|благодар|круто|супер/.test(s))
    return { html: `Рад помочь 🙌 Если что — я тут, в адресной строке.`, src: [] };

  /* общий ответ */
  const topic = q.trim().replace(/\?+$/, '');
  return { html: `<b>${esc(topic.charAt(0).toUpperCase() + topic.slice(1))}</b><br>
    Собрал по 3 источникам:
    <ul><li>Коротко — это работает и применяется уже сейчас</li>
    <li>Ключевой нюанс: зависит от контекста и данных</li>
    <li>Практика важнее теории — вот что можно сделать сегодня</li></ul>
    <b>Итог:</b> могу углубиться, сделать список шагов или найти свежие цифры.`, src: pick(3) };
}

/* ============================================================
   РЕАЛЬНЫЙ AI (если вставил ключ)
   ============================================================ */
async function realAI(messages, onToken) {
  const base = state.provider === 'openai'
    ? 'https://api.openai.com/v1/chat/completions'
    : 'https://openrouter.ai/api/v1/chat/completions';
  const res = await fetch(base, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer ' + state.apiKey,
      ...(state.provider === 'openrouter' ? { 'HTTP-Referer': location.origin, 'X-Title': 'PULS AI Browser' } : {}),
    },
    body: JSON.stringify({
      model: state.model || 'openai/gpt-4o-mini',
      stream: true,
      messages: [
        { role: 'system', content: 'Ты ПУЛЬС — AI-ассистент внутри браузера. Отвечай по-русски, кратко и структурно, списками. В конце указывай источники в формате [домен].' },
        ...(state.memory.length ? [{ role: 'system', content: 'Что ты знаешь о пользователе: ' + state.memory.map(m => m.text).join('; ') }] : []),
        ...messages,
      ],
    }),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()).slice(0, 160));
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '', full = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop();
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const tok = j.choices?.[0]?.delta?.content || '';
        if (tok) { full += tok; onToken(full); }
      } catch (e) {}
    }
  }
  return full;
}
const mdLite = t => esc(t)
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
  .replace(/`([^`]+)`/g, '<code>$1</code>')
  .replace(/\n/g, '<br>');

/* ============================================================
   ЭКРАНЫ
   ============================================================ */
const NAV = [
  { id: 'home', icon: '⌂', label: 'Главная' },
  { id: 'chat', icon: '✦', label: 'Чат' },
  { id: 'agent', icon: '⚙', label: 'Агент' },
  { id: 'eco', icon: '◎', label: 'Связи' },
  { id: 'me', icon: '☺', label: 'Я' },
];

function render() {
  $$('.bnav button').forEach(b => b.classList.toggle('on', b.dataset.id === view));
  const box = $('#mainInner');
  const map = { home: vHome, chat: vChat, agent: vAgent, eco: vEco, me: vMe };
  box.innerHTML = `<div class="view">${(map[view] || vHome)()}</div>`;
  afterRender();
  $('#main').scrollTop = view === 'chat' ? 0 : 0;
  if (view === 'chat') scrollChat();
}

/* --- ГЛАВНАЯ --- */
function vHome() {
  const h = new Date().getHours();
  const greet = h < 6 ? 'Доброй ночи' : h < 12 ? 'Доброе утро' : h < 18 ? 'Добрый день' : 'Добрый вечер';
  const apps = Object.values(state.apps).filter(Boolean).length;
  return `
  <div class="hero">
    <h1>${greet}. Я <em>ПУЛЬС</em><br>твой мозг в браузере</h1>
    <p>Спроси, сравни, забронируй, купи — я прочитаю страницы и сделаю сам.</p>
    <div class="badge">● онлайн · ${state.apiKey ? 'реальный AI подключён' : 'локальный движок'}</div>
  </div>

  <div class="stats">
    <div class="stat"><b>${state.stats.asks}</b><span>запросов</span></div>
    <div class="stat"><b>${apps}</b><span>сервисов</span></div>
    <div class="stat"><b>${state.memory.length}</b><span>в памяти</span></div>
  </div>

  <div class="h2">☀️ Morning Brief <small>только что</small></div>
  <div class="card">
    <div class="brief-item"><i>📅</i><div><b>11:00 — Встреча по проекту</b><span>Слайды собраны из Notion, досье на участников готово</span></div></div>
    <div class="brief-item"><i>📈</i><div><b>3 важные новости в AI</b><span>Comet №1 · Atlas закрыт · Dia у Atlassian</span></div></div>
    <div class="brief-item"><i>✉️</i><div><b>10 писем ждут ответа</b><span>Черновики уже написаны — проверь и отправь</span></div></div>
    <div class="brief-item"><i>🌤️</i><div><b>Москва +18°, без дождя</b><span>Хороший день для прогулки</span></div></div>
  </div>

  <div class="h2">⚡️ Быстрый старт</div>
  <div class="grid2">
    <div class="tile" onclick="ask('Суммаризируй главное за сегодня')"><div class="ico">⚡</div><b>Сжать в 5 тезисов</b><p>Любая страница → главное</p></div>
    <div class="tile" onclick="ask('Сравни цены на iPhone 17 Pro')"><div class="ico">💰</div><b>Лучшая цена</b><p>Магазины и промокоды</p></div>
    <div class="tile" onclick="go('agent')"><div class="ico">🤖</div><b>Запустить агента</b><p>Сделает задачу сам</p></div>
    <div class="tile" onclick="ask('Составь план на день')"><div class="ico">🗓️</div><b>План дня</b><p>Из календаря и почты</p></div>
  </div>

  <div class="h2">🧩 Твои навыки <small onclick="go('me')">все</small></div>
  <div class="row">
    ${state.skills.map(s => `<button class="chip" onclick="runSkill('${s.id}')">${s.icon} ${esc(s.name)}</button>`).join('')}
  </div>

  <div class="h2">🌐 Экосистема <small onclick="go('eco')">настроить</small></div>
  <div class="card">
    ${Object.entries(state.apps).slice(0, 4).map(([k, on]) => `<div class="app-line"><div class="app-ic">${APP_ICON[k]}</div><div><b>${APP_NAME[k]}</b><p>${on ? 'подключено · синхронизация' : 'не подключено'}</p></div><div class="switch ${on ? 'on' : ''}" onclick="toggleApp('${k}')"><i></i></div></div>`).join('')}
  </div>
  <p class="muted" style="text-align:center;padding:16px 20px 0">ПУЛЬС демо · данные не уходят на сервер<br>ключ API (если вставил) хранится только в телефоне</p>`;
}

const APP_ICON = { gmail: '✉️', calendar: '📅', drive: '📁', notion: '📝', slack: '💬', github: '🐙', spotify: '🎧', figma: '🎨' };
const APP_NAME = { gmail: 'Gmail', calendar: 'Календарь', drive: 'Google Drive', notion: 'Notion', slack: 'Slack', github: 'GitHub', spotify: 'Spotify', figma: 'Figma' };

/* --- ЧАТ --- */
function vChat() {
  return `
  <div class="h2">✦ Ассистент <small onclick="clearChat()" style="cursor:pointer">очистить</small></div>
  <div class="mode-row">
    <div class="mode ${state.mode === 'fast' ? 'on' : ''}" onclick="setMode('fast')">⚡ Быстро</div>
    <div class="mode ${state.mode === 'deep' ? 'on' : ''}" onclick="setMode('deep')">🔬 Глубоко</div>
    <div class="mode ${state.mode === 'agent' ? 'on' : ''}" onclick="setMode('agent')">🤖 Агент</div>
  </div>
  <div class="row" style="margin-bottom:12px">
    <button class="chip" onclick="ask('Что важного в AI сегодня?')">🔥 Новости AI</button>
    <button class="chip" onclick="ask('Сравни цены на iPhone')">💰 Цены</button>
    <button class="chip" onclick="ask('Напиши письмо коллеге')">✉️ Письмо</button>
    <button class="chip" onclick="ask('Объясни как работает нейросеть')">🎓 Объясни</button>
    <button class="chip" onclick="ask('Напиши функцию на JS')">💻 Код</button>
  </div>
  <div class="chatbox" id="chatbox">${chatHTML()}</div>`;
}
function chatHTML() {
  if (!state.thread.length)
    return `<div class="msg ai">Привет! Я <b>ПУЛЬС</b> 👋<br>Спроси о чём угодно — отвечу со ссылками на источники.<br><br>Попробуй: «сравни цены на iPhone», «составь план дня», «объясни квантовые компьютеры».${srcRow(['puls.ai'])}</div>`;
  return state.thread.map(m => {
    if (m.role === 'user') return `<div class="msg user">${esc(m.text)}</div>`;
    if (m.role === 'ai') return `<div class="msg ai">${m.html}${m.src && m.src.length ? srcRow(m.src) : ''}</div>`;
    if (m.role === 'err') return `<div class="msg ai err">${m.html}</div>`;
    return '';
  }).join('');
}
function scrollChat() {
  const box = $('#chatbox');
  const m = $('#main');
  if (box && m) m.scrollTop = m.scrollHeight;
}
function clearChat() { state.thread = []; save(); render(); toast('Чат очищен'); }

/* --- АГЕНТ --- */
const AGENTS = [
  { id: 'buy', icon: '🛒', name: 'Купить iPhone дешевле всех', desc: 'Найдёт, сравнит, применит промокод, оформит',
    steps: ['Сканирую 6 магазинов и маркетплейсов', 'Сравниваю цены с учётом доставки', 'Проверяю промокоды и кэшбэк', 'Добавляю в корзину лучший вариант', 'Оформляю заказ и сохраняю трек'] },
  { id: 'book', icon: '🍽️', name: 'Забронировать столик на 19:00', desc: 'Найдёт свободное место рядом с тобой',
    steps: ['Проверяю рестораны в 2 км', 'Смотрю свободные столы на 19:00', 'Сравниваю рейтинг и условия депозита', 'Бронирую на 2 гостей', 'Добавляю в календарь'] },
  { id: 'mail', icon: '✉️', name: 'Разобрать почту (Inbox Zero)', desc: '10 писем: ответы, архив, задачи',
    steps: ['Читаю входящие за 3 дня', 'Сортирую: ответить / архив / задача', 'Пишу черновики ответов', 'Создаю задачи из писем', 'Показываю, что осталось нажать'] },
  { id: 'report', icon: '📊', name: 'Собрать отчёт из Notion и Drive', desc: 'Найдёт материалы и сделает выжимку',
    steps: ['Ищу документы за месяц', 'Вытаскиваю ключевые цифры', 'Сравниваю с прошлым периодом', 'Собираю отчёт в 1 страницу', 'Сохраняю и отправляю в Slack'] },
  { id: 'trip', icon: '✈️', name: 'Собрать поездку на выходные', desc: 'Билеты, отель, маршрут, бюджет',
    steps: ['Определяю направления по бюджету', 'Ищу билеты и отели', 'Собираю маршрут на 2 дня', 'Считаю итоговую стоимость', 'Готовлю план в календарь'] },
  { id: 'learn', icon: '🎓', name: 'Сделать учебный план', desc: 'Навык за 30 дней, по 30 минут в день',
    steps: ['Оцениваю текущий уровень', 'Подбираю 3 источника', 'Строю план на 30 дней', 'Добавляю напоминания', 'Показываю первый урок'] },
];
function vAgent() {
  return `
  <div class="hero" style="padding:18px">
    <h1 style="font-size:21px">🤖 <em>Агенты</em></h1>
    <p>Ставлю задачу — делаю по шагам. Ты видишь каждый шаг и можешь остановить в любой момент.</p>
  </div>
  <div id="agentRun"></div>
  <div class="h2">Готовые задачи</div>
  ${AGENTS.map(a => `<div class="agent-card" onclick="runAgent('${a.id}')"><div class="ic">${a.icon}</div><div><b>${esc(a.name)}</b><p>${esc(a.desc)}</p></div></div>`).join('')}
  <p class="muted" style="text-align:center;padding:14px 16px 0">В демо шаги имитируются. С реальным API — выполняются через инструменты.</p>`;
}
async function runAgent(id) {
  if (agentRunning) return toast('Агент уже работает');
  const a = AGENTS.find(x => x.id === id); if (!a) return;
  agentRunning = true; agentAbort = false; haptic(20);
  go('agent');
  const box = $('#agentRun');
  box.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:10px">
        <div style="font-size:24px">${a.icon}</div>
        <div style="flex:1"><b style="font-size:14px">${esc(a.name)}</b><div class="muted">агент работает…</div></div>
        <button class="btn ghost" style="padding:8px 12px;font-size:12px" onclick="stopAgent()">Стоп</button>
      </div>
      <div class="steps">${a.steps.map((s, i) => `<div class="step" id="st_${id}_${i}"><span class="bul">○</span><span>${esc(s)}</span></div>`).join('')}</div>
      <div class="progress"><i id="pr_${id}"></i></div>
    </div>`;
  $("#main").scrollTop = 0;
  for (let i = 0; i < a.steps.length; i++) {
    if (agentAbort) break;
    const el = document.getElementById(`st_${id}_${i}`);
    if (el) { el.className = 'step now'; el.querySelector('.bul').textContent = '◐'; }
    const pr = document.getElementById(`pr_${id}`); if (pr) pr.style.width = Math.round(((i) / a.steps.length) * 100) + '%';
    await sleep(750 + Math.random() * 550);
    if (agentAbort) break;
    if (el) { el.className = 'step done'; el.querySelector('.bul').textContent = '✓'; }
    const pr2 = document.getElementById(`pr_${id}`); if (pr2) pr2.style.width = Math.round(((i + 1) / a.steps.length) * 100) + '%';
  }
  const done = !agentAbort;
  agentRunning = false;
  state.stats.agents++; save();
  if (done) {
    haptic([15, 30, 15]);
    const extra = box.querySelector('.card');
    if (extra) {
      const m = extra.querySelector('.muted'); if (m) m.textContent = 'готово за ' + (a.steps.length * 0.9).toFixed(1) + ' с';
      extra.insertAdjacentHTML('beforeend', `<div style="margin-top:12px;padding:12px;border-radius:14px;background:rgba(46,255,139,.1);border:1px solid rgba(46,255,139,.3);font-size:12.5px;line-height:1.55"><b style="color:#8dffc0">✅ Задача выполнена</b><br>${agentResult(id)}</div><button class="btn wide" style="margin-top:10px" onclick="go('chat');ask('Агент всё сделал — что дальше?')">Обсудить результат</button>`);
    }
    toast('Агент закончил ✅');
  } else {
    toast('Остановлено');
  }
}
function agentResult(id) {
  return {
    buy: 'iPhone 17 Pro 256 ГБ куплен за <b>106 000 ₽</b> (промокод −3 990 ₽).<br>Трек: RU-2026-8841 · доставка завтра до 14:00.',
    book: 'Столик на 19:00, 2 гостя, у окна.<br>Депозит не нужен · подтверждение пришло на почту · добавлено в календарь.',
    mail: '10 писем: 6 черновиков готовы, 3 в архив, 1 задача в календарь.<br>Осталось нажать «Отправить».',
    report: 'Отчёт на 1 страницу собран: выручка +18%, отток −2%.<br>Сохранён в Drive и отправлен в #general.',
    trip: 'Поездка готова: билеты 8 400 ₽, отель 11 200 ₽, маршрут на 2 дня.<br>Итого 19 600 ₽ · всё в календаре.',
    learn: 'План на 30 дней готов: 30 уроков по 30 минут.<br>Первый урок открыт, напоминание на 19:00.',
  }[id] || 'Готово.';
}
function stopAgent() { agentAbort = true; toast('Останавливаю…'); }

/* --- ЭКОСИСТЕМА --- */
function vEco() {
  const on = Object.values(state.apps).filter(Boolean).length;
  return `
  <div class="h2">◎ Экосистема <small>${on} из 8 активно</small></div>
  <div class="card" style="margin-bottom:12px">
    <p class="muted">Подключённые сервисы дают ПУЛЬСу контекст: почту, календарь, файлы, задачи. Всё локально — данные не покидают телефон.</p>
  </div>
  <div class="card">
    ${Object.keys(state.apps).map(k => `<div class="app-line"><div class="app-ic">${APP_ICON[k]}</div><div><b>${APP_NAME[k]}</b><p>${state.apps[k] ? 'подключено · синхронизация' : 'нажми, чтобы подключить'}</p></div><div class="switch ${state.apps[k] ? 'on' : ''}" onclick="toggleApp('${k}')"><i></i></div></div>`).join('')}
  </div>
  <div class="h2">🛠 Что это даёт</div>
  <div class="grid2">
    <div class="tile"><div class="ico">✉️</div><b>Почта</b><p>Черновики и разбор входящих</p></div>
    <div class="tile"><div class="ico">📅</div><b>Календарь</b><p>Планы и напоминания</p></div>
    <div class="tile"><div class="ico">📁</div><b>Файлы</b><p>Поиск по документам</p></div>
    <div class="tile"><div class="ico">💬</div><b>Команда</b><p>Отчёты в Slack</p></div>
  </div>`;
}
function toggleApp(k) { state.apps[k] = !state.apps[k]; save(); haptic(); render(); toast((state.apps[k] ? 'Подключено: ' : 'Отключено: ') + APP_NAME[k]); }

/* --- Я (память, навыки, настройки) --- */
function vMe() {
  return `
  <div class="h2">🧠 Память <small>${state.memory.length}</small></div>
  <div class="card">
    ${state.memory.map(m => `<div class="mem"><span class="mtag">${esc(m.tag)}</span><span>${esc(m.text)}</span><button class="del" onclick="delMem('${m.id}')">✕</button></div>`).join('') || '<p class="muted">Пока пусто. Скажи «запомни, что…»</p>'}
    <div style="display:flex;gap:7px;margin-top:12px">
      <input class="field" id="memInput" placeholder="Что запомнить?" style="margin-top:0">
      <button class="btn" onclick="addMem()">+</button>
    </div>
  </div>

  <div class="h2">🧩 Навыки <small>${state.skills.length}</small></div>
  <div class="grid2">
    ${state.skills.map(s => `<div class="tile" onclick="runSkill('${s.id}')"><div class="ico">${s.icon}</div><b>${esc(s.name)}</b><p>${esc(s.desc)}</p></div>`).join('')}
  </div>

  <div class="h2">⚙️ Настройки AI</div>
  <div class="card">
    <div class="set"><div>Провайдер<small>Куда идут запросы</small></div>
      <select class="field" style="width:auto;margin:0" onchange="state.provider=this.value;save();toast('Провайдер: '+this.value)">
        <option value="openrouter" ${state.provider === 'openrouter' ? 'selected' : ''}>OpenRouter</option>
        <option value="openai" ${state.provider === 'openai' ? 'selected' : ''}>OpenAI</option>
      </select></div>
    <div class="set"><div>Модель</div></div>
    <input class="field" value="${esc(state.model)}" onchange="state.model=this.value;save();toast('Модель обновлена')">
    <div class="set" style="margin-top:8px"><div>API-ключ<small>Вставь свой ключ — и ПУЛЬС начнёт думать по-настоящему. Хранится только у тебя.</small></div></div>
    <input class="field" type="password" id="keyInput" placeholder="sk-..." value="${esc(state.apiKey)}">
    <button class="btn wide" style="margin-top:10px" onclick="saveKey()">${state.apiKey ? 'Обновить ключ' : 'Подключить реальный AI'}</button>
    <button class="btn ghost wide" style="margin-top:7px" onclick="state.apiKey='';save();render();toast('Ключ удалён')">Удалить ключ</button>
  </div>

  <div class="h2">📱 Приложение</div>
  <div class="card">
    <div class="set"><div>Установить на телефон<small>Как иконка, без браузера</small></div><button class="btn ghost" style="padding:9px 13px" onclick="installPWA()">Установить</button></div>
    <div class="set"><div>Вибро-отклик</div><div class="switch ${state.voice ? 'on' : ''}" onclick="state.voice=!state.voice;save();render()"><i></i></div></div>
    <div class="set"><div>Сбросить демо<small>Очистит память и историю</small></div><button class="btn ghost" style="padding:9px 13px" onclick="resetAll()">Сброс</button></div>
  </div>
  <p class="muted" style="text-align:center;padding:16px 0 0">ПУЛЬС v3.0 · прототип<br>AI-браузер нового поколения</p>`;
}
function addMem() {
  const v = $('#memInput').value.trim(); if (!v) return;
  state.memory.push({ id: uid(), text: v, tag: 'факт' }); save(); render(); toast('Запомнил ✅');
}
function delMem(id) { state.memory = state.memory.filter(m => m.id !== id); save(); render(); }
function saveKey() {
  const v = $('#keyInput').value.trim();
  if (!v) return toast('Вставь ключ');
  state.apiKey = v; save(); render(); toast('Ключ сохранён — теперь отвечаю по-настоящему 🚀');
}
function resetAll() {
  localStorage.removeItem(LS); location.reload();
}

/* ============================================================
   ДЕЙСТВИЯ
   ============================================================ */
function go(v) { view = v; render(); haptic(); }
function setMode(m) { state.mode = m; save(); render(); }

function runSkill(id) {
  const map = {
    sum: 'Суммаризируй главное за сегодня',
    shop: 'Сравни цены на iPhone 17 Pro',
    mail: 'Сделай черновики ответов на почту',
    meet: 'Подготовь досье к встрече в 11:00',
    study: 'Объясни как работает нейросеть простыми словами',
    code: 'Напиши функцию на JavaScript',
  };
  ask(map[id] || 'Помоги');
}
async function ask(text) {
  if (view !== 'chat') go('chat');
  state.thread.push({ role: 'user', text });
  state.stats.asks++; save();
  render();
  const box = $('#chatbox');
  const node = document.createElement('div');
  node.className = 'msg ai';
  node.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
  box.appendChild(node);
  scrollChat();

  if (state.apiKey && state.mode !== 'agent') {
    try {
      const hist = state.thread.filter(m => m.role === 'user' || m.role === 'ai').slice(-8)
        .map(m => ({ role: m.role === 'ai' ? 'assistant' : 'user', content: m.role === 'ai' ? (m.raw || m.text || '') : m.text }));
      const full = await realAI(hist, t => { node.innerHTML = mdLite(t); scrollChat(); });
      state.thread.push({ role: 'ai', html: mdLite(full), raw: full, src: ['real-ai'] });
      save(); render(); return;
    } catch (e) {
      node.className = 'msg ai err';
      node.innerHTML = `⚠️ <b>Не смог достучаться до AI</b><br>${esc(e.message)}<br><br>Проверь ключ и модель в разделе «Я». Пока отвечу локально:`;
      await sleep(500);
      state.thread.push({ role: 'err', html: `⚠️ Ключ не сработал: ${esc(e.message)}` });
      setTimeout(() => { const r = brain(text); state.thread.push({ role: 'ai', html: r.html, src: r.src }); save(); render(); }, 700);
      return;
    }
  }

  const delay = state.mode === 'deep' ? 1400 : 800;
  await sleep(delay);
  if (state.mode === 'agent' && !agentRunning) {
    node.innerHTML = '🤖 Режим агента: подбираю сценарий…';
    await sleep(500);
    state.thread.pop();
    save(); render();
    go('agent');
    const guess = /куп|цен|iphone|наушник/.test(text.toLowerCase()) ? 'buy'
      : /бронь|столик|ресторан/.test(text.toLowerCase()) ? 'book'
      : /почт|письм|mail/.test(text.toLowerCase()) ? 'mail'
      : /отчёт|отчет|notion|drive/.test(text.toLowerCase()) ? 'report'
      : /поездк|билет|отел|отпуск/.test(text.toLowerCase()) ? 'trip' : 'learn';
    setTimeout(() => runAgent(guess), 300);
    return;
  }
  const r = brain(text);
  state.thread.push({ role: 'ai', html: r.html, src: r.src });
  save(); render();
}

/* адресная строка */
function doSearch() {
  const v = $('#addr').value.trim(); if (!v) return;
  $('#addr').value = '';
  if (/^(https?:\/\/|www\.)/.test(v) || /^[\w-]+\.(ru|com|io|ai|org|net)/.test(v)) {
    toast('Открываю ' + v);
    ask('Что главного на странице ' + v + '?');
  } else ask(v);
}

/* голос */
function voice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('Голос не поддерживается — печатай 🙂');
  const r = new SR();
  r.lang = 'ru-RU'; r.interimResults = false; r.maxAlternatives = 1;
  toast('🎤 Говори…', 4000);
  r.onresult = e => { const t = e.results[0][0].transcript; $('#addr').value = t; ask(t); $('#addr').value = ''; };
  r.onerror = () => toast('Не расслышал');
  r.start();
}

/* PWA */
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferredPrompt = e; });
async function installPWA() {
  if (deferredPrompt) { deferredPrompt.prompt(); deferredPrompt = null; return; }
  toast('На iPhone: «Поделиться» → «На экран Домой»', 4000);
}

/* onboarding */
function splash() {
  const el = document.createElement('div');
  el.className = 'splash';
  el.innerHTML = `
    <div class="big">◉</div>
    <h1>ПУЛЬС<br><em>AI-браузер</em></h1>
    <p>Не ищи ссылки — получай ответ.<br>И пусть он сделает всё сам.</p>
    <div class="feat">
      <div><span>🔎</span>Поиск с источниками прямо в строке</div>
      <div><span>🤖</span>Агент: купит, забронирует, отправит</div>
      <div><span>🧠</span>Помнит тебя и подстраивается</div>
      <div><span>🌐</span>Экосистема: почта, календарь, файлы</div>
    </div>
    <button class="btn wide" style="padding:15px" onclick="startApp()">Попробовать 🚀</button>`;
  document.body.appendChild(el);
  el.style.position = 'fixed';
}
function startApp() {
  state.onboarded = true; save();
  const el = $('.splash'); if (el) { el.style.transition = '.4s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 400); }
  view = 'home'; render(); haptic(20);
}

/* ============================================================
   ИНИТ
   ============================================================ */
function afterRender() {
  const ta = $('#input');
  if (ta) {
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
function init() {
  $('#main').innerHTML = '<div id="mainInner"></div>';
  $$('.bnav button').forEach(b => b.onclick = () => go(b.dataset.id));
  $('#sendBtn').onclick = send;
  $('#goBtn').onclick = doSearch;
  $('#micBtn').onclick = voice;
  $('#addr').addEventListener('keydown', e => { if (e.key === 'Enter') doSearch(); });
  if (!state.onboarded) splash(); else render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
}
document.addEventListener('DOMContentLoaded', init);
