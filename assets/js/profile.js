/* =========================================================
   ProjectMatch — личный профиль
   Регистрация, вход, редактирование профиля в Supabase
   и список зарегистрированных участников.

   Таблицы и RLS — в supabase/community.sql.
   Публичные настройки — в assets/js/community-config.js.
   ========================================================= */
(function () {
  'use strict';

  var cfg = window.PM_COMMUNITY_CONFIG || {};
  var main = document.getElementById('profile-main');
  var preview = document.getElementById('profile-preview');
  var feedbackEl = document.getElementById('profile-feedback');
  var peopleSection = document.getElementById('profile-people');
  var peopleGrid = document.getElementById('profile-people-grid');
  if (!main || !preview) return;

  var ROLES = [
    'Frontend-разработчик',
    'Backend-разработчик',
    'Дизайнер',
    'Исследователь',
    'Аналитик данных',
    'Организатор проекта',
    'Маркетолог / SMM',
    'Видео и медиа',
    'Робототехник',
    'Био и медицина'
  ];
  var GRADES = ['', '8 класс', '9 класс', '10 класс', '11 класс', 'Колледж / 1–2 курс'];
  var TONES = ['violet', 'lime', 'coral', 'sky'];
  var TONE_TITLES = {
    violet: 'Фиолетовый',
    lime: 'Лаймовый',
    coral: 'Коралловый',
    sky: 'Голубой'
  };
  var EXTENDED_FIELDS = 'id,display_name,bio,role,grade,city,skills,interests,looking_for,tone';
  var BASIC_FIELDS = 'id,display_name,bio';

  var db = null;
  var user = null;
  var current = null;
  var feedbackTimer = null;

  /* ---------------- утилиты ---------------- */

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  }

  function splitList(value) {
    return String(value == null ? '' : value).split(',').map(function (item) {
      return item.trim();
    }).filter(Boolean);
  }

  function toneOf(value) {
    return TONES.indexOf(value) === -1 ? 'violet' : value;
  }

  function feedback(message, type) {
    window.clearTimeout(feedbackTimer);
    feedbackEl.textContent = message || '';
    feedbackEl.className = 'profile-feedback' + (type ? ' is-' + type : '');
    feedbackEl.hidden = !message;
    if (message && type === 'success') {
      feedbackTimer = window.setTimeout(function () { feedbackEl.hidden = true; }, 4200);
    }
  }

  function friendly(message) {
    return window.PM_AUTH_HELP ? window.PM_AUTH_HELP.friendly(message) : String(message || 'Неизвестная ошибка');
  }

  function normalize(data) {
    data = data || {};
    var meta = (user && user.user_metadata) || {};
    return {
      display_name: String(data.display_name || meta.display_name || '').slice(0, 32),
      bio: String(data.bio || '').slice(0, 280),
      role: String(data.role || '').slice(0, 60),
      grade: String(data.grade || '').slice(0, 30),
      city: String(data.city || '').slice(0, 60),
      skills: String(data.skills || '').slice(0, 240),
      interests: String(data.interests || '').slice(0, 240),
      looking_for: String(data.looking_for || '').slice(0, 240),
      tone: toneOf(data.tone)
    };
  }

  function readForm(form) {
    var f = form.elements;
    var tone = form.querySelector('input[name="tone"]:checked');
    return {
      display_name: String(f.display_name.value || '').trim().slice(0, 32),
      bio: String(f.bio.value || '').trim().slice(0, 280),
      role: String(f.role.value || '').slice(0, 60),
      grade: String(f.grade.value || '').slice(0, 30),
      city: String(f.city.value || '').trim().slice(0, 60),
      skills: String(f.skills.value || '').trim().slice(0, 240),
      interests: String(f.interests.value || '').trim().slice(0, 240),
      looking_for: String(f.looking_for.value || '').trim().slice(0, 240),
      tone: toneOf(tone ? tone.value : 'violet')
    };
  }

  function field(label, input, wide) {
    return '<label class="profile-field' + (wide ? ' profile-field--wide' : '') + '">'
      + '<span>' + esc(label) + '</span>' + input + '</label>';
  }

  function options(list, selected) {
    return list.map(function (item) {
      var value = typeof item === 'string' ? item : item.value;
      var label = typeof item === 'string' ? item : item.label;
      return '<option value="' + esc(value) + '"' + (value === selected ? ' selected' : '') + '>'
        + esc(label || 'Не указано') + '</option>';
    }).join('');
  }

  /* ---------------- состояния страницы ---------------- */

  function renderUnavailable() {
    main.innerHTML = '<div class="profile-unavailable">'
      + '<h2>Регистрация ещё не подключена</h2>'
      + '<p>Нужны Project URL и публичный anon/publishable key в '
      + '<code>assets/js/community-config.js</code>.</p></div>';
    preview.innerHTML = '<div class="pp-card pp-card--empty"><p>Профиль появится здесь после подключения Supabase.</p></div>';
  }

  function renderAuth() {
    peopleSection.hidden = true;
    main.innerHTML = '<form class="profile-auth" id="profile-auth-form" novalidate>'
      + '<h2>Вход и регистрация</h2>'
      + '<p class="profile-auth__lead">Создайте аккаунт, чтобы сохранить профиль, навыки и интересы. '
      + 'Участники смогут найти вас в разделе «Люди».</p>'
      + field('Имя для профиля', '<input name="name" maxlength="32" autocomplete="nickname" placeholder="Как к вам обращаться" />')
      + field('Email', '<input name="email" type="email" autocomplete="email" required placeholder="you@example.com" />')
      + field('Пароль', '<input name="password" type="password" minlength="8" autocomplete="current-password" required placeholder="Минимум 8 символов" />')
      + '<div class="profile-auth__actions">'
      + '<button class="btn btn--primary" type="submit">Создать аккаунт</button>'
      + '<button class="btn btn--outline" type="button" id="profile-signin">Войти</button>'
      + '</div>'
      + '<button class="btn btn--outline btn--sm" type="button" id="profile-resend">Отправить письмо ещё раз</button>'
      + '<p class="profile-auth__note">Если сайт попросит, подтвердите почту по ссылке из письма.</p>'
      + '</form>';

    var form = document.getElementById('profile-auth-form');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      signUp(form);
    });
    document.getElementById('profile-signin').addEventListener('click', function () {
      signIn(form);
    });
    document.getElementById('profile-resend').addEventListener('click', function () {
      var email = String(form.elements.email.value || '').trim();
      if (!email) return feedback('Введите email, на который нужно отправить письмо.', 'error');
      feedback('Отправляем письмо…');
      window.PM_AUTH_HELP.resend(db, email).then(function (result) {
        if (result.error) return feedback(friendly(result.error.message), 'error');
        feedback('Письмо отправлено. Проверьте почту и папку «Спам».', 'success');
      });
    });
  }

  function signUp(form) {
    var name = String(form.elements.name.value || '').trim();
    var email = String(form.elements.email.value || '').trim();
    var password = String(form.elements.password.value || '');

    if (name.length < 2) return feedback('Введите имя длиной от 2 символов.', 'error');
    if (!email) return feedback('Укажите email.', 'error');
    if (password.length < 8) return feedback('Пароль должен содержать минимум 8 символов.', 'error');

    feedback('Создаём аккаунт…');
    db.auth.signUp({
      email: email,
      password: password,
      options: {
        data: { display_name: name.slice(0, 32) },
        emailRedirectTo: window.PM_AUTH_HELP ? window.PM_AUTH_HELP.redirectUrl() : window.location.origin + window.location.pathname
      }
    }).then(function (result) {
      if (result.error) return feedback(friendly(result.error.message), 'error');
      if (result.data && result.data.session) {
        user = result.data.user;
        feedback('Аккаунт создан. Заполните профиль.', 'success');
        start();
      } else {
        feedback('Аккаунт создан. Проверьте почту и подтвердите адрес, затем войдите.', 'success');
        form.reset();
      }
    });
  }

  function signIn(form) {
    var email = String(form.elements.email.value || '').trim();
    var password = String(form.elements.password.value || '');
    if (!email || !password) return feedback('Укажите email и пароль.', 'error');

    feedback('Входим…');
    db.auth.signInWithPassword({ email: email, password: password }).then(function (result) {
      if (result.error) return feedback(friendly(result.error.message), 'error');
      user = result.data.user;
      feedback('');
      start();
    });
  }

  function signOut() {
    db.auth.signOut().then(function () {
      user = null;
      current = null;
      feedback('Вы вышли из аккаунта.', 'success');
      start();
    });
  }

  function start() {
    if (!user) {
      current = null;
      renderAuth();
      renderPreview(null);
      return;
    }
    loadOwnProfile();
  }

  function loadOwnProfile() {
    db.from('community_profiles').select('*').eq('id', user.id).maybeSingle().then(function (result) {
      if (result.error) {
        feedback('Не удалось загрузить профиль: ' + result.error.message, 'error');
        current = normalize({});
        renderEditor();
        renderPreview(current);
        return;
      }

      if (result.data) {
        current = normalize(result.data);
        renderEditor();
        renderPreview(current);
        loadMembers();
        return;
      }

      var initial = {
        id: user.id,
        display_name: String((user.user_metadata && user.user_metadata.display_name) || '').slice(0, 32) || 'Участник',
        bio: ''
      };
      db.from('community_profiles').upsert(initial, { onConflict: 'id' }).then(function (saved) {
        if (saved.error) feedback('Не удалось создать профиль: ' + saved.error.message, 'error');
        current = normalize(initial);
        renderEditor();
        renderPreview(current);
        loadMembers();
      });
    });
  }

  /* ---------------- редактор профиля ---------------- */

  function renderEditor() {
    var p = current || normalize({});
    peopleSection.hidden = false;

    main.innerHTML = '<form class="profile-form" id="profile-form" novalidate>'
      + '<div class="profile-form__head">'
      + '<div><h2>Личный профиль</h2>'
      + '<p class="profile-form__account">Аккаунт: ' + esc(user.email || p.display_name) + '</p></div>'
      + '<button class="btn btn--outline btn--sm" type="button" id="profile-signout">Выйти</button>'
      + '</div>'
      + '<p class="profile-form__lead">Эти данные видят другие участники. Email остаётся скрытым.</p>'
      + '<div class="profile-form__grid">'
      + field('Имя', '<input name="display_name" maxlength="32" required value="' + esc(p.display_name) + '" />')
      + field('Роль', '<select name="role">' + options([{ value: '', label: 'Не выбрана' }].concat(ROLES), p.role) + '</select>')
      + field('Класс или курс', '<select name="grade">' + options([{ value: '', label: 'Не указан' }].concat(GRADES.slice(1)), p.grade) + '</select>')
      + field('Город', '<input name="city" maxlength="60" value="' + esc(p.city) + '" placeholder="Например: Алматы" />')
      + field('Навыки через запятую', '<input name="skills" maxlength="240" value="' + esc(p.skills) + '" placeholder="React, Figma, Python" />', true)
      + field('Интересы через запятую', '<input name="interests" maxlength="240" value="' + esc(p.interests) + '" placeholder="Нейросети, эко-tech, игры" />', true)
      + field('Кого ищете в команду', '<input name="looking_for" maxlength="240" value="' + esc(p.looking_for) + '" placeholder="Frontend-разработчик, дизайнер" />', true)
      + field('О себе', '<textarea name="bio" maxlength="280" rows="4" placeholder="Пара строк о себе и своей идее">' + esc(p.bio) + '</textarea><small id="profile-bio-count">' + p.bio.length + '/280</small>', true)
      + '</div>'
      + '<fieldset class="profile-tones"><legend>Цвет аватара</legend>'
      + TONES.map(function (tone) {
        return '<label class="profile-tone" title="' + esc(TONE_TITLES[tone]) + '">'
          + '<input type="radio" name="tone" value="' + tone + '"' + (p.tone === tone ? ' checked' : '') + ' aria-label="' + esc(TONE_TITLES[tone]) + '" />'
          + '<span data-tone="' + tone + '"></span></label>';
      }).join('')
      + '</fieldset>'
      + '<div class="profile-form__actions">'
      + '<button class="btn btn--primary" type="submit">Сохранить профиль</button>'
      + '<a class="btn btn--outline" href="search.html">Перейти к поиску</a>'
      + '</div>'
      + '</form>';

    var form = document.getElementById('profile-form');
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      saveProfile(form);
    });
    form.addEventListener('input', function () { livePreview(form); });
    form.addEventListener('change', function () { livePreview(form); });
    document.getElementById('profile-signout').addEventListener('click', signOut);
    livePreview(form);
  }

  function livePreview(form) {
    var count = document.getElementById('profile-bio-count');
    if (count && form.elements.bio) count.textContent = form.elements.bio.value.length + '/280';
    renderPreview(readForm(form));
  }

  function saveProfile(form) {
    var data = readForm(form);
    if (data.display_name.length < 2) {
      feedback('Имя должно содержать минимум 2 символа.', 'error');
      form.elements.display_name.focus();
      return;
    }
    if (data.bio.length > 280) {
      feedback('Описание короче 280 символов.', 'error');
      form.elements.bio.focus();
      return;
    }

    var payload = {
      id: user.id,
      display_name: data.display_name,
      bio: data.bio,
      role: data.role,
      grade: data.grade,
      city: data.city,
      skills: data.skills,
      interests: data.interests,
      looking_for: data.looking_for,
      tone: data.tone
    };

    feedback('Сохраняем…');
    db.from('community_profiles').upsert(payload, { onConflict: 'id' }).then(function (result) {
      if (!result.error) {
        current = data;
        feedback('Профиль сохранён.', 'success');
        loadMembers();
        return;
      }

      if (/column|schema cache|does not exist/i.test(result.error.message)) {
        saveBaseProfile(data);
        return;
      }

      feedback('Не удалось сохранить: ' + result.error.message, 'error');
    });
  }

  // Старая схема без новых колонок: сохраняем хотя бы имя и описание,
  // чтобы регистрация не заканчивалась ошибкой.
  function saveBaseProfile(data) {
    db.from('community_profiles').upsert({
      id: user.id,
      display_name: data.display_name,
      bio: data.bio
    }, { onConflict: 'id' }).then(function (result) {
      if (result.error) {
        return feedback('Не удалось сохранить: ' + result.error.message, 'error');
      }
      current = data;
      feedback(
        'Имя и описание сохранены. Поля «роль», «класс», «город», «навыки», «интересы» и «кого ищет» '
        + 'начнут сохраняться после обновления базы: владельцу сайта нужно выполнить supabase/community.sql в SQL Editor.',
        'error'
      );
      loadMembers();
    });
  }

  /* ---------------- превью карточки ---------------- */

  function renderPreview(profile) {
    if (!profile || !profile.display_name) {
      preview.innerHTML = '<div class="pp-card pp-card--empty"><p>Заполните профиль — и он появится здесь.</p></div>';
      return;
    }

    var skills = splitList(profile.skills).slice(0, 6);
    var interests = splitList(profile.interests).slice(0, 6);
    var looking = splitList(profile.looking_for).slice(0, 4);
    var meta = [profile.grade, profile.city].filter(Boolean).join(' · ');

    function tags(list, match) {
      if (!list.length) return '';
      return '<div class="tags' + (match ? ' tags--match' : '') + '">' + list.map(function (item) {
        return '<span>' + esc(item) + '</span>';
      }).join('') + '</div>';
    }

    preview.innerHTML = '<article class="pp-card">'
      + '<div class="pp-card__head">'
      + '<span class="avatar" data-tone="' + toneOf(profile.tone) + '" aria-hidden="true">' + esc(initials(profile.display_name)) + '</span>'
      + '<div><p class="pp-card__name">' + esc(profile.display_name) + '</p>'
      + '<p class="pp-card__role">' + esc(profile.role || 'Роль не выбрана') + '</p>'
      + (meta ? '<p class="pp-card__meta">' + esc(meta) + '</p>' : '')
      + '</div></div>'
      + '<p class="pp-card__bio">' + esc(profile.bio || 'Добавьте пару строк о себе.') + '</p>'
      + (skills.length ? '<div class="pp-card__section"><span>Навыки</span>' + tags(skills, false) + '</div>' : '')
      + (interests.length ? '<div class="pp-card__section"><span>Интересы</span>' + tags(interests, true) + '</div>' : '')
      + (looking.length ? '<div class="pp-card__section"><span>Кого ищет</span>' + tags(looking, false) + '</div>' : '')
      + '</article>';
  }

  /* ---------------- участники ---------------- */

  function loadMembers() {
    if (!user) return;
    peopleSection.hidden = false;
    peopleGrid.innerHTML = '<p class="profile-empty">Загружаем участников…</p>';

    db.from('community_profiles').select(EXTENDED_FIELDS).neq('id', user.id)
      .order('display_name').limit(60).then(function (result) {
        if (!result.error) {
          renderMembers(result.data || [], false);
          return;
        }

        if (/column|schema cache|does not exist/i.test(result.error.message)) {
          db.from('community_profiles').select(BASIC_FIELDS).neq('id', user.id)
            .order('display_name').limit(60).then(function (basic) {
              if (basic.error) {
                peopleGrid.innerHTML = '<p class="profile-empty">Не удалось загрузить участников: '
                  + esc(basic.error.message) + '</p>';
                return;
              }
              renderMembers(basic.data || [], true);
            });
          return;
        }

        peopleGrid.innerHTML = '<p class="profile-empty">Не удалось загрузить участников: '
          + esc(result.error.message) + '</p>';
      });
  }

  function renderMembers(list, basic) {
    if (!list.length) {
      peopleGrid.innerHTML = '<p class="profile-empty">Пока других участников нет. '
        + 'Поделитесь ссылкой на сайт — они появятся здесь.</p>';
      return;
    }

    if (basic) {
      feedback('Примените обновлённый supabase/community.sql: расширенные поля профиля пока недоступны.', 'error');
    }

    peopleGrid.innerHTML = list.map(function (person) {
      var skills = splitList(person.skills).slice(0, 5);
      var meta = [person.role, person.grade, person.city].filter(Boolean).join(' · ');
      return '<article class="profile-person">'
        + '<span class="avatar avatar--lg" data-tone="' + toneOf(person.tone) + '" aria-hidden="true">'
        + esc(initials(person.display_name)) + '</span>'
        + '<div class="profile-person__body">'
        + '<h3 class="profile-person__name">' + esc(person.display_name || 'Участник') + '</h3>'
        + '<p class="profile-person__meta">' + esc(meta || 'ProjectMatch') + '</p>'
        + (person.bio ? '<p class="profile-person__bio">' + esc(person.bio) + '</p>' : '')
        + (skills.length ? '<div class="tags profile-person__tags">' + skills.map(function (skill) {
          return '<span>' + esc(skill) + '</span>';
        }).join('') + '</div>' : '')
        + (person.looking_for ? '<p class="profile-person__looking">Ищет: ' + esc(person.looking_for) + '</p>' : '')
        + '</div></article>';
    }).join('');
  }

  /* ---------------- старт ---------------- */

  renderPreview(null);

  if (!window.supabase || !cfg.url || !cfg.anonKey) {
    renderUnavailable();
    return;
  }

  db = window.supabase.createClient(cfg.url, cfg.anonKey);
  // Общий клиент для projects.js, чтобы не создавать вторую сессию.
  window.PM_COMMUNITY_DB = db;

  var startedFor;
  var linkError = window.PM_AUTH_HELP ? window.PM_AUTH_HELP.hashError() : '';

  function startIfChanged() {
    var id = user ? user.id : null;
    if (startedFor !== undefined && startedFor === id) return;
    startedFor = id;
    start();
    if (linkError && !user) feedback(linkError, 'error');
    linkError = '';
  }

  db.auth.getUser().then(function (result) {
    user = (result.data && result.data.user) || null;
    startIfChanged();
  });

  // TOKEN_REFRESHED и повторные события при возврате на вкладку не должны
  // перерисовывать форму и стирать несохранённые правки.
  db.auth.onAuthStateChange(function (_event, session) {
    user = (session && session.user) || null;
    startIfChanged();
  });
})();
