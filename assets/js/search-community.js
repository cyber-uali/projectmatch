/* =========================================================
   ProjectMatch — зарегистрированные участники в поиске
   Подтягивает профили из Supabase и передаёт их странице
   поиска через window.PM_SEARCH_PAGE.

   Видны только авторизованным: RLS в supabase/community.sql
   разрешает select роли authenticated.
   ========================================================= */
(function () {
  'use strict';

  var cfg = window.PM_COMMUNITY_CONFIG || {};
  var page = window.PM_SEARCH_PAGE;
  var DATA = window.PM_DATA || {};
  if (!page) return;

  var FIELDS = 'id,display_name,bio,role,grade,city,skills,interests,looking_for,tone';
  var BASIC_FIELDS = 'id,display_name,bio';
  var TONES = ['violet', 'lime', 'coral', 'sky'];

  var db = null;
  var user = null;
  var timer = null;

  function splitList(value) {
    return String(value == null ? '' : value).split(',').map(function (item) {
      return item.trim();
    }).filter(Boolean);
  }

  function initials(name) {
    var parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0].charAt(0) + parts[1].charAt(0)).toUpperCase();
  }

  function toneOf(value) {
    return TONES.indexOf(value) === -1 ? 'violet' : value;
  }

  // «Дизайнер» → ключ роли designer, чтобы работали подписи и фильтры.
  function roleKey(label) {
    var roles = DATA.roles || {};
    var text = String(label || '').trim();
    if (!text) return '';
    var low = text.toLowerCase();
    var keys = Object.keys(roles);
    var i;
    var item;

    for (i = 0; i < keys.length; i++) {
      item = roles[keys[i]] || {};
      if (String(item.ru || '').toLowerCase() === low || String(item.kk || '').toLowerCase() === low) {
        return keys[i];
      }
    }
    for (i = 0; i < keys.length; i++) {
      item = roles[keys[i]] || {};
      var ru = String(item.ru || '').toLowerCase();
      if (ru && (ru.indexOf(low) !== -1 || low.indexOf(ru) !== -1)) return keys[i];
    }
    return text;
  }

  function gradeOf(label) {
    var match = String(label || '').match(/(\d{1,2})\s*класс/i);
    return match ? Number(match[1]) : null;
  }

  function mapProfile(row) {
    if (!row || !row.display_name) return null;
    var city = String(row.city || '').trim() || 'Онлайн';
    var gradeLabel = String(row.grade || '').trim();
    return {
      id: row.id,
      community: true,
      isSelf: !!(user && row.id === user.id),
      name: row.display_name,
      initials: initials(row.display_name),
      role: roleKey(row.role),
      grade: gradeOf(gradeLabel),
      gradeText: gradeLabel,
      city: city,
      cityKk: city,
      skills: splitList(row.skills),
      interests: splitList(row.interests),
      lookingFor: splitList(row.looking_for),
      projects: 0,
      capacity: '',
      tone: toneOf(row.tone),
      bio: { ru: row.bio || '', kk: row.bio || '' }
    };
  }

  function apply(rows) {
    var list = rows.map(mapProfile).filter(Boolean).sort(function (a, b) {
      return a.name.localeCompare(b.name, 'ru');
    });
    page.setCommunityProfiles(list);
  }

  function load() {
    if (!user) {
      page.setCommunityProfiles([]);
      page.setCommunityState('auth');
      return;
    }

    page.setCommunityState('');
    db.from('community_profiles').select(FIELDS).order('display_name').limit(200).then(function (result) {
      if (!result.error) {
        apply(result.data || []);
        return;
      }

      if (/column|schema cache|does not exist/i.test(result.error.message)) {
        db.from('community_profiles').select(BASIC_FIELDS).order('display_name').limit(200).then(function (basic) {
          if (basic.error) {
            page.setCommunityProfiles([]);
            page.setCommunityState('error', basic.error.message);
            return;
          }
          apply(basic.data || []);
        });
        return;
      }

      page.setCommunityProfiles([]);
      page.setCommunityState('error', result.error.message);
    });
  }

  function refresh() {
    if (!db) return;
    db.auth.getUser().then(function (result) {
      var next = (result.data && result.data.user) || null;
      var changed = (next && next.id) !== (user && user.id);
      user = next;
      if (changed) load();
      else if (!next) {
        page.setCommunityProfiles([]);
        page.setCommunityState('auth');
      }
    });
  }

  function refreshSoon() {
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, 80);
  }

  if (!window.supabase || !cfg.url || !cfg.anonKey) {
    page.setCommunityState('error', 'Supabase не подключён.');
    return;
  }

  // Один клиент на страницу: community.js создаёт его первым.
  db = window.PM_COMMUNITY_DB || window.supabase.createClient(cfg.url, cfg.anonKey);

  document.addEventListener('pm:auth', refreshSoon);
  db.auth.onAuthStateChange(function () { refreshSoon(); });

  refresh();
})();
