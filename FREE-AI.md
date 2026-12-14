# 🤖 Бесплатные ИИ — личный каталог

Личный список общедоступных ИИ: бесплатные чаты, бесплатные API и открытые модели.
Проверено вручную: **декабрь 2026**. Новые «боевые» находки добавляются **автоматически раз в сутки** (раздел в самом низу).

**Смотреть удобнее на сайте:** https://free-ai-catalog.vercel.app

---

## 💬 Бесплатные чаты

### Без регистрации — открыл и пользуйся

- **Duck.ai** (DuckDuckGo) — [duck.ai](https://duck.ai) — несколько моделей на выбор (GPT-6 Luna, Claude Haiku 5.5, Mistral Small 4, gpt-oss-120b, Gemma 4 31B), полная анонимность, данные не идут на обучение; дневной лимит не публикуется
- **ChatGPT** — [chatgpt.com](https://chatgpt.com) — GPT-6 Luna, текст безлимит, можно без аккаунта (один чат за раз). С аккаунтом: история, 3 загрузки файлов в день, картинки, режим Think
- **Google Gemini** — [gemini.google.com](https://gemini.google.com) — авто-выбор модели (Gemini 4 Hydrogen или лёгкая), лимиты обновляются каждые 5 часов; часть функций без аккаунта, с аккаунтом — история, картинки, Deep Research
- **Microsoft Copilot** — [copilot.microsoft.com](https://copilot.microsoft.com) — можно без аккаунта, веб-поиск с источниками, генерация картинок; лимиты не публикуются
- **Perplexity** — [perplexity.ai](https://www.perplexity.ai) — базовый поиск с цитатами безлимит и без аккаунта; с аккаунтом 3 Pro-поиска в день
- **Proton Lumo** — [lumo.proton.me](https://lumo.proton.me) — гостевой чат без email, приватность без логов
- **Brave Leo** — встроенный в [браузер Brave](https://brave.com) — без аккаунта, модели меняются (Mixtral, Claude, Llama)

### Бесплатно с аккаунтом

- **Claude** — [claude.ai](https://claude.ai) — Sonnet 5.5, roughly 15–40 сообщений на 5 часов, веб-поиск, Artifacts, память, голос
- **DeepSeek** — [chat.deepseek.com](https://chat.deepseek.com) — V4.1 Flash, вообще без пейвола и публичного лимита; данные хранятся в КНР (можно отключить дообучение)
- **Grok** — [grok.com](https://grok.com) — бесплатный быстрый режим, живой поиск по X и вебу; Expert/Heavy только платно
- **Kimi** — [kimi.com](https://www.kimi.com) — дневная квота, сильна в длинных документах и research
- **Le Chat (Mistral)** — [chat.mistral.ai](https://chat.mistral.ai) — бесплатный режим по умолчанию, лимиты низкие
- **Qwen Chat** — [chat.qwen.ai](https://chat.qwen.ai) — бесплатный чат от Alibaba, есть режим thinking
- **HuggingChat** — [huggingface.co/chat](https://huggingface.co/chat) — открытые модели; нужен аккаунт Hugging Face
- **Meta AI** — [meta.ai](https://www.meta.ai) — нужен аккаунт Meta

## 🔌 Бесплатные API

### Постоянный бесплатный tier, карта не нужна

- **Google Gemini API** — [AI Studio](https://aistudio.google.com) — Gemini 4 Hydrogen, 3.8/3.6 Flash, Flash-Lite, TTS/распознавание речи; лимиты видны в AI Studio; доступно в ЕС/Швейцарии/Великобритании
- **Groq** — [console.groq.com](https://console.groq.com) — `api.groq.com/openai/v1`: gpt-oss-120b, gpt-oss-20b, qwen3.8-27b, whisper; 30 запросов/мин, 1000/день, 200k токенов/день; очень быстрый инференс
- **OpenRouter** — [openrouter.ai](https://openrouter.ai) — 25+ моделей с суффиксом `:free`; 20 запросов/мин, 50/день (1000/день после покупки кредитов на $10); карта не нужна; иногда 429 из-за перегрузки провайдеров
- **Cloudflare Workers AI** — [документация](https://developers.cloudflare.com/workers-ai/) — 10 000 Neurons в день, 300 запросов/мин; Llama 3.3 70B, gpt-oss-120b, Qwen3, Kimi K2.5 и другие
- **Mistral API** — [console.mistral.ai](https://console.mistral.ai) — бесплатный tier на модели Mistral; лимиты в консоли; есть переключатель «не обучать на данных»
- **Z.ai (GLM)** — [open.bigmodel.cn](https://open.bigmodel.cn) — GLM-4.7-Flash, GLM-4.5-Flash, GLM-4.6V-Flash бесплатно; лимиты в консоли
- **Cohere** — [dashboard.cohere.com](https://dashboard.cohere.com) — trial-ключи: 1000 вызовов в месяц, модели Command
- **Alibaba Model Studio (Qwen)** — [Model Studio](https://www.alibabacloud.com/en/model-studio) — 1 млн токенов на модель для новых пользователей, действует 90 дней (регион Singapore)
- **Inpherio** — [inpherio.co.uk](https://inpherio.co.uk) — маркетплейс независимых хостов, 17 моделей `:free`, до 100 вызовов в день, нужен только email

### Пробные (с картой или мелким шрифтом)

- **Cerebras** — $5 кредитов на 30 дней после привязки карты; 5 запросов/мин, 1 млн токенов/день (gpt-oss-120b, qwen-3.8-27b)
- **Anthropic API** — небольшие бесплатные кредиты новым организациям (Evaluation tier)

## 🧠 Открытые модели (open weights)

Можно скачать и запускать самому — или подключать через бесплатные API выше.

- **DeepSeek V4.1 Flash** — 552B (16B активных), лицензия MIT, контекст 1M — лучшее соотношение качество/цена на декабрь 2026; есть ещё V4 Pro (1.6T, MIT)
- **Qwen3.8-27B** — плотная 27B, топ среди средних размеров; **Qwen4-35B-A3B** (Apache 2.0, декабрь 2026); максимум линейки — Qwen3.8-2.4T-A95B
- **Gemma 4 31B** — от Google, сильная средняя модель
- **gpt-oss-120b / 20b** — открытые веса от OpenAI, часто бесплатно раздаются через Groq/OpenRouter
- **GLM-5.3** — Z.ai, 753B, контекст 1M
- **Kimi K3.1 Pro** — Moonshot AI, 2.8T (104B активных), лицензия modified MIT
- **Ling 3.2 Flash** — InclusionAI, MIT, 560B (25B активных)
- **Mistral Small 4 / Mistral Large 4** — открытые веса (для коммерческого хостинга нужна лицензия)
- **Nemotron 3.5 Super VL** — NVIDIA, 120B, лицензия OpenMDW
- **Llama 4 Scout** — Meta, 109B (17B активных)
- **Muse Spark Open** — Meta, 816B (42B активных), октябрь 2026
- **Amazon Ergo** (1.1T), **Tencent Hy4** (770B), **MiMo-V2.6-Pro** (Xiaomi, MIT)

Где брать: [Hugging Face](https://huggingface.co/models?pipeline_tag=text-generation&sort=trending). Большие модели (>200B) дома не запустить — для них используйте бесплатные API из раздела выше.

## 🤖 Как работает автообновление

Каждый день в 06:37 UTC GitHub Actions запускает скрипт `scripts/update_free_ai.py`, который:

1. **Собирает** новые находки из публичных источников: Reddit (r/LocalLLaMA, r/ChatGPT, r/ClaudeAI), Hacker News, GitHub (в т.ч. подборку [awesome-free-llm-apis](https://github.com/mnfst/awesome-free-llm-apis))
2. **Фильтрует**: в заголовке должно быть «бесплатно / open source / free tier» и упоминание ИИ-темы; мусор (giveaway, airdrop и т.п.) отсекается
3. **Пропускает только «боевые»**: Reddit ≥ 150 очков, Hacker News ≥ 80, GitHub ≥ 250 звёзд — то, что реально обсуждают
4. **Убирает дубликаты** — уже существующие в этом файле не добавляются повторно
5. **Добавляет** новые пункты в раздел ниже и перегенерирует сайт

Пороги и источники меняются в одном файле: `scripts/update_free_ai.py`.

## 🤖 Автоновые находки

- **China’s open-weights AI strategy is winning** — [открыть](https://werd.io/american-ai-is-locked-down-and-proprietary-its-losing/) · [источник](https://news.ycombinator.com/item?id=48979269), 1243 очков · 2026-12-14
- **Inkling: Our Open-Weights Model** — [открыть](https://thinkingmachines.ai/news/introducing-inkling/) · [источник](https://news.ycombinator.com/item?id=48924912), 1227 очков · 2026-12-14
- **Startup founders urge U.S. government not to shut off Chinese open weight AI** — [открыть](https://www.politico.com/news/2026/07/22/startup-founders-urge-trump-not-to-shut-off-chinese-open-weight-ai-01008992) · [источник](https://news.ycombinator.com/item?id=49023016), 1069 очков · 2026-12-14
- **US govt and frontier AI labs plotting to kill off open-weight AI models?** — [открыть](https://twitter.com/franzbruckhoff/status/2130839147124519241) · [источник](https://news.ycombinator.com/item?id=50847856), 982 очков · 2026-12-14
- **GLM-5.2 is the new leading open weights model on Artificial Analysis** — [открыть](https://artificialanalysis.ai/articles/glm-5-2-is-the-new-leading-open-weights-model-on-the-artificial-analysis-intelligence-index) · [источник](https://news.ycombinator.com/item?id=48567759), 916 очков · 2026-12-14

- **ShaikhWarsi/free-ai-tools — Curated list of free and low cost AI tools, LLM APIs, IDEs, agents, and infrastructure for building real AI apps** — [открыть](https://github.com/ShaikhWarsi/free-ai-tools) · [источник](https://github.com/ShaikhWarsi/free-ai-tools), 1146 очков · 2026-12-14

- **unclecode/crawl4ai — Official Crawl4AI Cloud: a hosted web scraping, extraction, and search API for AI agents. Free API key, 1,000 credits a** — [открыть](https://github.com/unclecode/crawl4ai) · [источник](https://github.com/unclecode/crawl4ai), 88983 очков · 2026-12-14
- **Arthur-Ficial/apfel — The free AI already on your Mac. CLI tool, OpenAI-compatible server, and interactive chat — all on-device via Apple In** — [открыть](https://github.com/Arthur-Ficial/apfel) · [источник](https://github.com/Arthur-Ficial/apfel), 6661 очков · 2026-12-14
- **Natively-AI-assistant/natively-cluely-ai-assistant — Natively: AI meeting assistant, interview copilot and note taker.  Free with your own A** — [открыть](https://github.com/Natively-AI-assistant/natively-cluely-ai-assistant) · [источник](https://github.com/Natively-AI-assistant/natively-cluely-ai-assistant), 3524 очков · 2026-12-14
- **zebbern/no-cost-ai — 80+ free AI services for chat, image, video, voice & APIs (may sometimes include access to lead gen ai models for free)** — [открыть](https://github.com/zebbern/no-cost-ai) · [источник](https://github.com/zebbern/no-cost-ai), 2487 очков · 2026-12-14
- **nejib1/Free-LLM — 82 free LLM API providers & 470+ free models — free AI API keys with rate limits & no-card options, verified daily. Gemini** — [открыть](https://github.com/nejib1/Free-LLM) · [источник](https://github.com/nejib1/Free-LLM), 1328 очков · 2026-12-14
