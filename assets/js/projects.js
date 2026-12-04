/* =========================================================
   ProjectMatch — реальные проекты и приглашения (Supabase)

   Таблицы и RLS: supabase/projects.sql.
   Работает на страницах поиска и профиля. Клиент Supabase
   берётся общий (window.PM_COMMUNITY_DB), чтобы не плодить сессии.

   Публичный API:
     window.PM_PROJECTS.listProjects()
     window.PM_PROJECTS.incoming()
     window.PM_PROJECTS.members(projectId)
     window.PM_PROJECTS.createProject(name)
     window.PM_PROJECTS.invite(projectId, userId, message)
     window.PM_PROJECTS.accept(inviteId) / decline(inviteId)
     window.PM_PROJECTS.refresh()
     window.PM_PROJECT_UI.openInvite(profile)
   ========================================================= */
(function () {
  'use strict';

  var cfg = window.PM_COMMUNITY_CONFIG || {};
  if (!window.supabase || !cfg.url || !cfg.anonKey) return;

  var db = window.PM_COMMUNITY_DB || window.supabase.createClient(cfg.url, cfg.anonKey);
  window.PM_COMMUNITY_DB = db;

  var user = null;
  var inviteTarget = null;
  var channel = null;
  var badgeTimer = null;
  var refreshToken = 0;

  function q(id) { return document.getElementById(id); }
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  function when(iso) {
    var date = new Date(iso);
    if (isNaN(date.getTime())) return '';
    return date.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  function toast(message) {
    if (!message) return;
    var host = q('toasts');
    if (!host) {
      host = document.createElement('div');
      host.id = 'pm-toasts';
      host.className = 'pm-toasts';
      host.setAttribute('role', 'status');
      host.setAttribute('aria-live', 'polite');
      document.body.appendChild(host);
    }
    var node = document.createElement('div');
    node.className = 'toast-msg';
    node.textContent = message;
    host.appendChild(node);
    window.setTimeout(function () {
      node.classList.add('is-out');
      window.setTimeout(function () { node.remove(); }, 320);
    }, 3200);
  }

  function notifyChanged() {
    document.dispatchEvent(new CustomEvent('pm:projects'));
  }

  function friendly(error, fallback) {
    var text = (error && error.message) || '';
    if (/duplicate key|unique constraint|23505/i.test(text)) return 'Этот человек уже приглашён в этот проект.';
    if (/уже участвует|уже участник/i.test(text)) return 'Этот человек уже участвует в проекте.';
    if (/violates check constraint/i.test(text)) return 'Проверьте название проекта и сообщение.';
    if (/row-level security|permission denied/i.test(text)) return 'Недостаточно прав. Войдите заново и повторите.';
    if (/Приглашение не найдено|не для вас/.test(text)) return text;
    return fallback || 'Не получилось. Попробуйте ещё раз.';
  }

  /* ---------------- данные ---------------- */

  async function loadNames(ids) {
    var unique = [];
    (ids || []).forEach(function (id) {
      if (id && unique.indexOf(id) === -1) unique.push(id);
    });
    var map = {};
    if (!unique.length) return map;
    var res = await db.from('community_profiles').select('id,display_name').in('id', unique);
    (res.data || []).forEach(function (row) {
      map[row.id] = row.display_name || 'Участник';
    });
    return map;
  }

  async function listProjects() {
    if (!user) return [];
    var res = await db.from('projects')
      .select('id,name,owner_id,created_at,project_members!inner(user_id)')
      .eq('project_members.user_id', user.id)
      .order('created_at', { ascending: false });
    if (res.error) throw res.error;
    return res.data || [];
  }

  async function listMembers(projectIds) {
    var result = {};
    if (!projectIds || !projectIds.length) return result;
    var res = await db.from('project_members')
      .select('project_id,user_id,role')
      .in('project_id', projectIds);
    if (res.error) throw res.error;
    var rows = res.data || [];
    var names = await loadNames(rows.map(function (row) { return row.user_id; }));
    rows.forEach(function (row) {
      if (!result[row.project_id]) result[row.project_id] = [];
      result[row.project_id].push({
        id: row.user_id,
        name: names[row.user_id] || 'Участник',
        role: row.role
      });
    });
    Object.keys(result).forEach(function (id) {
      result[id].sort(function (a, b) {
        if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
        return a.name.localeCompare(b.name, 'ru');
      });
    });
    return result;
  }

  async function incoming() {
    if (!user) return [];
    var res = await db.from('project_invites')
      .select('id,project_id,inviter_id,message,created_at,projects(name)')
      .eq('invitee_id', user.id)
      .eq('status', 'pending')
      .order('created_at', { ascending: false });
    if (res.error) throw res.error;
    var rows = res.data || [];
    var names = await loadNames(rows.map(function (row) { return row.inviter_id; }));
    return rows.map(function (row) {
      return {
        id: row.id,
        projectId: row.project_id,
        projectName: (row.projects && row.projects.name) || 'Проект',
        inviterName: names[row.inviter_id] || 'Участник',
        message: row.message || '',
        createdAt: row.created_at
      };
    });
  }

  async function members(projectId) {
    var map = await listMembers([projectId]);
    return map[projectId] || [];
  }

  async function createProject(name) {
    if (!user) throw new Error('Войдите, чтобы создать проект.');
    var clean = String(name == null ? '' : name).trim().slice(0, 80);
    if (clean.length < 2) throw new Error('Название проекта — минимум 2 символа.');
    var res = await db.from('projects')
      .insert({ name: clean, owner_id: user.id })
      .select('id,name,owner_id,created_at')
      .single();
    if (res.error) throw res.error;
    notifyChanged();
    return res.data;
  }

  async function invite(projectId, userId, message) {
    if (!user) throw new Error('Войдите, чтобы приглашать в проекты.');
    if (!projectId || !userId) throw new Error('Выберите проект.');
    var res = await db.from('project_invites').insert({
      project_id: projectId,
      inviter_id: user.id,
      invitee_id: userId,
      message: String(message == null ? '' : message).trim().slice(0, 500)
    });
    if (res.error) throw res.error;
    notifyChanged();
    return true;
  }

  async function accept(inviteId) {
    var res = await db.rpc('accept_project_invite', { p_invite: inviteId });
    if (res.error) throw res.error;
    notifyChanged();
    return res.data;
  }

  async function decline(inviteId) {
    var res = await db.rpc('decline_project_invite', { p_invite: inviteId });
    if (res.error) throw res.error;
    notifyChanged();
    return true;
  }

  /* ---------------- отрисовка ---------------- */

  function inviteCard(item) {
    return '<article class="pm-invite">'
      + '<div class="pm-invite__main">'
      +   '<p class="pm-invite__project">' + esc(item.projectName) + '</p>'
      +   '<p class="pm-invite__from">от ' + esc(item.inviterName) + ' · ' + esc(when(item.createdAt)) + '</p>'
      +   (item.message ? '<p class="pm-invite__msg">' + esc(item.message) + '</p>' : '')
      + '</div>'
      + '<div class="pm-invite__actions">'
      +   '<button class="btn btn--primary btn--sm" type="button" data-pm-accept="' + esc(item.id) + '">Принять</button>'
      +   '<button class="btn btn--outline btn--sm" type="button" data-pm-decline="' + esc(item.id) + '">Отклонить</button>'
      + '</div>'
      + '</article>';
  }

  function projectCard(project, membersList) {
    var people = (membersList || []).map(function (member) {
      return esc(member.name) + (member.role === 'owner' ? ' (владелец)' : '');
    }).join(', ');
    var self = (membersList || []).filter(function (member) { return member.id === user.id; })[0];
    var role = self && self.role === 'owner' ? '<span class="pm-role">владелец</span>' : '<span class="pm-role pm-role--member">участник</span>';
    return '<article class="pm-project">'
      + '<p class="pm-project__name">' + esc(project.name) + ' ' + role + '</p>'
      + '<p class="pm-project__members">' + (people ? 'Участники: ' + people : 'Вы единственный участник') + '</p>'
      + '</article>';
  }

  async function renderPanel(container) {
    if (!container) return;
    var token = ++refreshToken;
    container.innerHTML = '<p class="pm-muted">Загрузка…</p>';

    var data;
    try {
      data = { invites: await incoming(), projects: await listProjects() };
      data.members = await listMembers(data.projects.map(function (project) { return project.id; }));
    } catch (error) {
      container.innerHTML = '<p class="pm-empty">Не удалось загрузить проекты: ' + esc(error.message || error) + '</p>';
      return;
    }
    if (token !== refreshToken) return;

    var html = '<section class="pm-block">'
      + '<h3 class="pm-block__title">Приглашения в проекты'
      + (data.invites.length ? ' <span class="pm-count">' + data.invites.length + '</span>' : '')
      + '</h3>'
      + (data.invites.length
        ? data.invites.map(inviteCard).join('')
        : '<p class="pm-empty">Пока нет новых приглашений. Когда кто-то позовёт вас в проект, оно появится здесь.</p>')
      + '</section>'
      + '<section class="pm-block">'
      + '<h3 class="pm-block__title">Мои проекты</h3>'
      + (data.projects.length
        ? data.projects.map(function (project) {
            return projectCard(project, data.members[project.id]);
          }).join('')
        : '<p class="pm-empty">Пока нет проектов. Первый проект создаётся при приглашении человека из поиска.</p>')
      + '</section>';

    container.innerHTML = html;
  }

  function containers() {
    return [q('projects-body'), q('project-invites-list')].filter(Boolean);
  }

  async function renderAll() {
    var list = containers();
    for (var i = 0; i < list.length; i++) {
      await renderPanel(list[i]);
    }
  }

  async function refreshBadge() {
    var badge = q('projects-badge');
    var button = q('projects-open');
    if (!badge && !button) return;
    if (!user) {
      if (badge) badge.hidden = true;
      return;
    }
    var res = await db.from('project_invites')
      .select('id', { count: 'exact', head: true })
      .eq('invitee_id', user.id)
      .eq('status', 'pending');
    var count = res.count || 0;
    if (badge) {
      badge.textContent = String(count);
      badge.hidden = count === 0;
    }
    if (button) {
      button.classList.toggle('has-invites', count > 0);
      button.setAttribute('aria-label', count > 0 ? 'Приглашения в проекты: ' + count : 'Приглашения в проекты');
    }
  }

  /* ---------------- приглашение реального человека ---------------- */

  async function openInvite(profile) {
    if (!user) {
      toast('Войдите, чтобы приглашать людей в проекты.');
      var login = q('community-open');
      if (login) login.click();
      return;
    }
    var dialog = q('project-invite-modal');
    if (!dialog || !profile) return;

    inviteTarget = profile;
    var who = q('project-invite-who');
    if (who) who.textContent = profile.name || 'участник';
    var error = q('project-invite-error');
    if (error) { error.hidden = true; error.textContent = ''; }
    var message = q('project-invite-message');
    if (message) message.value = '';
    var nameInput = q('project-invite-name');
    if (nameInput) nameInput.value = '';

    var select = q('project-invite-select');
    if (select) select.innerHTML = '<option value="">Загрузка…</option>';
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }

    var projects = [];
    try { projects = await listProjects(); } catch (e) { projects = []; }
    if (!select) return;

    var options = projects.map(function (project) {
      return '<option value="' + esc(project.id) + '">' + esc(project.name) + '</option>';
    }).join('');
    select.innerHTML = options + '<option value="__new">＋ Новый проект</option>';
    if (!projects.length) select.value = '__new';
    toggleNewProject();
  }

  function toggleNewProject() {
    var select = q('project-invite-select');
    var wrap = q('project-invite-new-wrap');
    if (!select || !wrap) return;
    var isNew = select.value === '__new' || !select.value;
    wrap.hidden = !isNew;
    if (isNew) {
      var input = q('project-invite-name');
      if (input) input.focus();
    }
  }

  async function submitInvite(event) {
    event.preventDefault();
    var error = q('project-invite-error');
    var select = q('project-invite-select');
    var nameInput = q('project-invite-name');
    var message = q('project-invite-message');
    var submit = q('project-invite-send');
    if (!inviteTarget || !select) return;

    function fail(text) {
      if (error) { error.textContent = text; error.hidden = false; }
    }

    if (!user) return fail('Войдите, чтобы отправлять приглашения.');

    var projectId = select.value;
    var projectName = '';
    if (submit) { submit.disabled = true; submit.textContent = 'Отправляем…'; }
    if (error) { error.hidden = true; error.textContent = ''; }

    try {
      if (projectId === '__new' || !projectId) {
        projectName = nameInput ? nameInput.value.trim() : '';
        if (projectName.length < 2) throw new Error('Введите название проекта (минимум 2 символа).');
        var created = await createProject(projectName);
        projectId = created.id;
      } else {
        var match = Array.prototype.filter.call(select.options, function (option) {
          return option.value === projectId;
        })[0];
        projectName = match ? match.textContent : 'проект';
      }

      await invite(projectId, inviteTarget.id, message ? message.value : '');
      var dialog = q('project-invite-modal');
      if (dialog) {
        if (typeof dialog.close === 'function') dialog.close();
        else dialog.removeAttribute('open');
      }
      toast('Приглашение отправлено: ' + projectName + '.');
      renderAll();
    } catch (err) {
      fail(friendly(err, err && err.message));
    } finally {
      if (submit) { submit.disabled = false; submit.textContent = 'Отправить приглашение'; }
    }
  }

  /* ---------------- входящие приглашения ---------------- */

  async function respond(button, action) {
    var id = button.getAttribute(action === 'accept' ? 'data-pm-accept' : 'data-pm-decline');
    if (!id) return;
    button.disabled = true;
    try {
      if (action === 'accept') {
        await accept(id);
        toast('Вы присоединились к проекту. Он появился в списке «Мои проекты».');
      } else {
        await decline(id);
        toast('Приглашение отклонено.');
      }
      await refreshBadge();
      await renderAll();
    } catch (error) {
      toast(friendly(error, error && error.message));
      button.disabled = false;
    }
  }

  document.addEventListener('click', function (event) {
    var acceptButton = event.target.closest('[data-pm-accept]');
    if (acceptButton) { event.preventDefault(); respond(acceptButton, 'accept'); return; }
    var declineButton = event.target.closest('[data-pm-decline]');
    if (declineButton) { event.preventDefault(); respond(declineButton, 'decline'); }
  });

  /* ---------------- инициализация ---------------- */

  function bindUi() {
    var form = q('project-invite-form');
    if (form) form.addEventListener('submit', submitInvite);

    var select = q('project-invite-select');
    if (select) select.addEventListener('change', toggleNewProject);

    var close = q('project-invite-close');
    if (close) close.addEventListener('click', function () {
      var dialog = q('project-invite-modal');
      if (dialog && typeof dialog.close === 'function') dialog.close();
    });
    var cancel = q('project-invite-cancel');
    if (cancel) cancel.addEventListener('click', function () {
      var dialog = q('project-invite-modal');
      if (dialog && typeof dialog.close === 'function') dialog.close();
    });
    var dialog = q('project-invite-modal');
    if (dialog) dialog.addEventListener('click', function (event) {
      if (event.target === dialog && typeof dialog.close === 'function') dialog.close();
    });

    var open = q('projects-open');
    if (open) open.addEventListener('click', async function () {
      var modal = q('projects-modal');
      if (!modal) return;
      if (!user) {
        toast('Войдите, чтобы видеть приглашения в проекты.');
        var login = q('community-open');
        if (login) login.click();
        return;
      }
      if (typeof modal.showModal === 'function') {
        if (!modal.open) modal.showModal();
      } else {
        modal.setAttribute('open', '');
      }
      await renderAll();
      await refreshBadge();
    });

    var modalClose = q('projects-close');
    if (modalClose) modalClose.addEventListener('click', function () {
      var modal = q('projects-modal');
      if (modal && typeof modal.close === 'function') modal.close();
    });
    var projectsModal = q('projects-modal');
    if (projectsModal) projectsModal.addEventListener('click', function (event) {
      if (event.target === projectsModal && typeof projectsModal.close === 'function') projectsModal.close();
    });
  }

  function subscribe() {
    if (channel) { db.removeChannel(channel); channel = null; }
    if (!user) return;
    channel = db.channel('project-invites-' + user.id)
      .on('postgres_changes', {
        event: '*', schema: 'public', table: 'project_invites', filter: 'invitee_id=eq.' + user.id
      }, function () {
        refreshBadge();
        if (q('projects-modal') && q('projects-modal').open) renderAll();
      })
      .subscribe();
  }

  function start() {
    var section = q('project-invites-section');
    if (section) section.hidden = !user;
    if (section) {
      var head = section.querySelector('.profile-people__head p');
      if (head && user) head.textContent = 'Вас пригласили в проект или вы уже участвуете — список ниже.';
    }
    if (!user) {
      var badge = q('projects-badge');
      if (badge) badge.hidden = true;
      return;
    }
    refreshBadge();
    renderAll();
    subscribe();
  }

  db.auth.getUser().then(function (result) {
    user = (result.data && result.data.user) || null;
    bindUi();
    start();
  });

  db.auth.onAuthStateChange(function (_event, session) {
    var next = (session && session.user) || null;
    var changed = (next && next.id) !== (user && user.id);
    user = next;
    if (!changed) return;
    start();
  });

  document.addEventListener('pm:projects', function () {
    refreshBadge();
    if (containers().length && q('projects-modal') && q('projects-modal').open) renderAll();
  });

  // Страховка на случай пропущенного realtime-события.
  badgeTimer = window.setInterval(function () {
    if (user) refreshBadge();
  }, 60000);

  window.PM_PROJECTS = {
    listProjects: listProjects,
    incoming: incoming,
    members: members,
    createProject: createProject,
    invite: invite,
    accept: accept,
    decline: decline,
    refresh: function () { return refreshBadge().then(renderAll); }
  };

  window.PM_PROJECT_UI = { openInvite: openInvite };
})();
