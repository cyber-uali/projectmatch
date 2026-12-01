/* =========================================================
   ProjectMatch — AI-ответы тиммейтов в чате

   Три режима (выбираются автоматически):
     1. proxy — сайт шлёт запрос на Cloudflare Worker, ключ Gemini
        живёт в секрете воркера и нигде не виден посетителям;
     2. key  — ключ введён самим посетителем в настройках чата,
        запрос идёт прямо в Gemini из его браузера;
     3. demo — без ключа: короткие заготовленные реплики от лица
        профиля, чтобы чат работал офлайн и без расходов.

   Публичный API: window.PM_AI
     mode(), config(), setKey(v), setEndpoint(v)
     reply(context) → Promise<{ text, source, error }>
   ========================================================= */
(function () {
  'use strict';

  var KEY_STORAGE = 'pm-ai-key';
  var ENDPOINT_STORAGE = 'pm-ai-endpoint';
  var DEFAULT_MODEL = 'gemini-3.6-flash';
  var API = 'https://generativelanguage.googleapis.com/v1beta/models/';

  var outer = window.PM_AI_CONFIG || {};

  function stored(name) {
    try { return window.localStorage.getItem(name) || ''; } catch (e) { return ''; }
  }

  function save(name, value) {
    try {
      if (value) window.localStorage.setItem(name, value);
      else window.localStorage.removeItem(name);
    } catch (e) { /* приватный режим — просто работаем без сохранения */ }
  }

  function config() {
    return {
      endpoint: outer.endpoint || stored(ENDPOINT_STORAGE),
      key: outer.key || stored(KEY_STORAGE),
      model: outer.model || DEFAULT_MODEL
    };
  }

  function mode() {
    var cfg = config();
    if (cfg.endpoint) return 'proxy';
    if (cfg.key) return 'key';
    return 'demo';
  }

  function cute(text, limit) {
    return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, limit || 300);
  }

  function roleText(ctx) {
    return cute(ctx.roleLabel || (ctx.profile && ctx.profile.role) || 'тиммейт', 80);
  }

  function systemPrompt(ctx) {
    var profile = ctx.profile || {};
    var lang = ctx.lang === 'kk' ? 'казахском' : 'русском';
    var skills = (profile.skills || []).slice(0, 8).join(', ');
    var interests = (profile.interests || []).slice(0, 6).join(', ');
    var bio = cute(ctx.bio || '', 240);

    return [
      'Ты — AI-симуляция вымышленного участника школьного проекта. Общайся естественно, по-дружески и без шаблонных фраз, но не утверждай, что ты настоящий человек.',
      'Если собеседник прямо спрашивает, человек ли ты или AI, честно скажи, что ты AI-симуляция профиля. Не скрывай это и не называйся реальным человеком.',
      'Пиши коротко и по существу: обычно 1–3 предложения. Сначала ответь на вопрос, затем при необходимости задай один уместный уточняющий вопрос. Не повторяй одну и ту же мысль.',
      'Язык ответа — ' + lang + '. Используй разговорный, доброжелательный язык, без канцелярита, подписей и списков, если список не попросили.',
      'Твой профиль: имя ' + cute(profile.name || 'друг', 60) + '; роль ' + roleText(ctx) + '; навыки ' + (skills || 'разные') + '; интересы ' + (interests || 'разные') + '.',
      bio ? 'О себе: ' + bio + '.' : '',
      'Проект: «' + cute(ctx.project && ctx.project.name || 'наш проект', 80) + '».',
      'Отвечай с учётом предыдущих сообщений и названия проекта. Не начинай каждый ответ с приветствия и не навязывай восторг.',
      'Навыки, интересы и био бери только из профиля. Не выдумывай личные истории, расписание, возраст, оценки, контакты, опыт или обещания. Если данных нет — коротко скажи, что в профиле этого не указано.'
    ].filter(Boolean).join('\n');
  }

  function contents(ctx) {
    var history = Array.isArray(ctx.history) ? ctx.history.slice(-10) : [];
    var list = history.map(function (item) {
      return {
        role: item.from === 'them' ? 'model' : 'user',
        parts: [{ text: cute(item.text, 600) }]
      };
    });
    // Последнее сообщение пользователя уже есть в history — не дублируем его.
    var last = list[list.length - 1];
    if (!last || last.role !== 'user' || cute(last.parts[0].text, 600) !== cute(ctx.message, 600)) {
      list.push({ role: 'user', parts: [{ text: cute(ctx.message, 600) }] });
    }
    if (!list.length) list.push({ role: 'user', parts: [{ text: 'Привет!' }] });
    return list;
  }

  function payload(ctx) {
    return {
      model: config().model,
      systemInstruction: { parts: [{ text: systemPrompt(ctx) }] },
      contents: contents(ctx),
      generationConfig: { temperature: 0.72, maxOutputTokens: 420 }
    };
  }

  function extract(data) {
    var text = data && data.text;
    if (!text && data && data.candidates && data.candidates.length) {
      var parts = data.candidates[0].content && data.candidates[0].content.parts;
      if (parts && parts.length) {
        text = parts.filter(function (p) { return !p.thought; })
          .map(function (p) { return p.text || ''; }).join('');
      }
    }
    return cute(text, 800);
  }

  function post(url, body, headers, timeout) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = controller ? window.setTimeout(function () { controller.abort(); }, timeout || 20000) : null;

    var options = {
      method: 'POST',
      headers: headers,
      body: JSON.stringify(body)
    };
    if (controller) options.signal = controller.signal;

    return window.fetch(url, options).then(function (response) {
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return response.json();
    }).then(function (data) {
      if (timer) window.clearTimeout(timer);
      var text = extract(data);
      if (!text) throw new Error('empty response');
      return text;
    }).catch(function (err) {
      if (timer) window.clearTimeout(timer);
      throw err;
    });
  }

  /* ---------------- демо-режим без ключа ---------------- */

  function demoReply(ctx) {
    var text = cute(ctx.message, 200).toLowerCase();
    var profile = ctx.profile || {};
    var kk = ctx.lang === 'kk';
    var skills = (profile.skills || []).slice(0, 4).join(', ');
    if (/ты (человек|реальн)|ты ии|ты ai|бот ли|настоящ(ий|ая)/i.test(text)) {
      return kk ? 'Мен осы профильдің AI-симуляциясымын, нақты адам емеспін. Жоба жайлы сөйлесуге және идеяларды жоспарлауға көмектесе аламын.' : 'Я AI-симуляция этого профиля, не настоящий человек. Могу обсудить проект и помочь продумать следующие шаги.';
    }
    if (/привет|здрав|салем|сәлем|hi|hello/.test(text)) {
      return kk ? 'Сәлем! Жобаға қатысты не талқылағымыз келеді?' : 'Привет! Что обсудим по проекту?';
    }
    if (/спасибо|рахмет|рақмет|thanks/.test(text)) {
      return kk ? 'Оқасы жоқ! Келесі қадамды бірге ойластырайық.' : 'Пожалуйста! Давай подумаем, какой следующий шаг.';
    }
    if (/когда|срок|deadline|қашан|уақыт|сағат/.test(text)) {
      return kk ? 'Бұл профильде бос уақыт кестесі көрсетілмеген. Қай мерзім мен жұмыс ырғағы саған ыңғайлы?' : 'В профиле не указано свободное время, поэтому не хочу его выдумывать. Какой срок и темп работы тебе подходят?';
    }
    if (/дизайн|figma|фигма|макет|ui|код|python|пайтон|js|react|frontend|backend|program|дағды|навык/i.test(text)) {
      return skills
        ? (kk ? 'Профильде көрсетілген дағдылар: ' + skills + '. Осы бағыттың қай бөлігі қазір маңызды?' : 'В профиле указаны навыки: ' + skills + '. Какая часть этой работы сейчас нужнее?')
        : (kk ? 'Бұл профильде дағдылар жазылмаған. Қандай міндетті талқылап көрейік?' : 'В профиле навыки не указаны, поэтому не буду их придумывать. Какую задачу обсудим?');
    }
    if (/план|идея|идеясы|жоспар|что делать|неден|начать|бастау/.test(text)) {
      return kk ? 'Алдымен жобаның мақсатын және кімге көмектесетінін анықтайық. Қандай нәтиже жасағымыз келеді?' : 'Предлагаю начать с цели и того, кому проект поможет. Какой результат мы хотим получить?';
    }
    return kk ? 'Түсіндім. Осы ойдың қай бөлігін бірінші болып нақтылағымыз келеді?' : 'Понял. Какую часть этой идеи лучше прояснить первой?';
  }

  /* ---------------- публичный API ---------------- */

  window.PM_AI = {
    mode: mode,
    config: config,

    setKey: function (value) { save(KEY_STORAGE, cute(value, 200)); },
    setEndpoint: function (value) { save(ENDPOINT_STORAGE, cute(value, 300)); },

    reply: function (ctx) {
      ctx = ctx || {};
      var cfg = config();
      var body = payload(ctx);

      if (!cfg.endpoint && !cfg.key) {
        return Promise.resolve({ text: demoReply(ctx), source: 'demo' });
      }

      var request = cfg.endpoint
        ? post(cfg.endpoint, body, { 'Content-Type': 'application/json' }, 20000)
        : post(API + cfg.model + ':generateContent', body, {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.key
          }, 20000);

      return request.then(function (text) {
        return { text: text, source: 'ai' };
      }).catch(function (err) {
        return {
          text: demoReply(ctx),
          source: 'demo',
          error: (err && err.message) ? err.message : 'AI unavailable'
        };
      });
    }
  };
})();
