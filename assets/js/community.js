(function () {
  'use strict';
  var cfg = window.PM_COMMUNITY_CONFIG || {};
  var modal = document.getElementById('community-modal');
  if (!modal) return;
  var account = document.getElementById('community-account');
  var people = document.getElementById('community-people-list');
  var head = document.getElementById('community-chat-head');
  var messages = document.getElementById('community-messages');
  var form = document.getElementById('community-message-form');
  var input = document.getElementById('community-message');
  var db = null, user = null, active = null, channel = null, profiles = [];
  var renderId = 0;

  function node(tag, cls, value) { var n = document.createElement(tag); if (cls) n.className = cls; if (value != null) n.textContent = value; return n; }
  function note(value, isError) { var n = node('p', isError ? 'community-error' : 'community-auth-note', value); account.appendChild(n); }
  function open() { if (!modal.open) modal.showModal(); refresh(); }
  document.getElementById('community-open').addEventListener('click', open);
  document.getElementById('community-close').addEventListener('click', function () { modal.close(); });
  modal.addEventListener('click', function (e) { if (e.target === modal) modal.close(); });

  if (window.supabase && cfg.url && cfg.anonKey) {
    db = window.supabase.createClient(cfg.url, cfg.anonKey);
    window.PM_COMMUNITY_DB = db;
    db.auth.getUser().then(function (r) { user = r.data.user; refresh(); });
    db.auth.onAuthStateChange(function (_event, session) {
      var next = session && session.user || null;
      var changed = (next && next.id) !== (user && user.id);
      user = next;
      // TOKEN_REFRESHED и повторный SIGNED_IN при возврате на вкладку не должны
      // перерисовывать формы и сбрасывать открытый диалог.
      if (!changed) return;
      document.dispatchEvent(new CustomEvent('pm:auth', { detail: { signedIn: !!user } }));
      refresh();
    });
  }

  function refresh() {
    renderId++;
    if (channel && db) { db.removeChannel(channel); channel = null; }
    account.replaceChildren(); people.replaceChildren(); messages.replaceChildren();
    active = null; head.textContent = 'Выберите участника, чтобы начать разговор';
    if (!db) {
      note('Регистрация ещё не подключена. Нужны URL Supabase и публичный anon/publishable key в community-config.js.', true);
      people.appendChild(node('p', 'community-auth-note', 'После подключения здесь появятся участники сайта.'));
      form.querySelector('button').disabled = true; input.disabled = true; return;
    }
    form.querySelector('button').disabled = !user; input.disabled = !user;
    if (!user) { renderAuth(); return; }
    renderProfile(renderId); loadPeople(renderId);
  }

  function renderAuth() {
    var f = node('form', 'community-auth'); f.innerHTML = '';
    var name = node('input'); name.name = 'name'; name.placeholder = 'Как к вам обращаться'; name.maxLength = 32;
    var email = node('input'); email.type = 'email'; email.name = 'email'; email.placeholder = 'Email'; email.required = true; email.autocomplete = 'email';
    var pass = node('input'); pass.type = 'password'; pass.name = 'password'; pass.placeholder = 'Пароль (от 8 символов)'; pass.minLength = 8; pass.required = true; pass.autocomplete = 'current-password';
    [[name,'Имя для профиля'],[email,'Email'],[pass,'Пароль']].forEach(function (x) { var l=node('label'); l.append(node('span','',x[1]),x[0]); f.appendChild(l); });
    var signIn=node('button','btn btn--outline btn--sm','Войти'); signIn.type='button';
    var signUp=node('button','btn btn--primary btn--sm','Создать аккаунт'); signUp.type='submit';
    var resendBtn=node('button','btn btn--outline btn--sm','Отправить письмо ещё раз'); resendBtn.type='button';
    f.append(signIn,signUp,resendBtn); account.appendChild(f);
    resendBtn.addEventListener('click', async function () {
      account.querySelectorAll('.community-error,.community-auth-note').forEach(function (n) { n.remove(); });
      if (!email.value.trim()) return note('Введите email, на который нужно отправить письмо.', true);
      var rr=await window.PM_AUTH_HELP.resend(db,email.value);
      if (rr.error) note(window.PM_AUTH_HELP.friendly(rr.error.message), true); else note('Письмо отправлено. Проверьте почту и папку «Спам».');
    });
    var linkErr=window.PM_AUTH_HELP&&window.PM_AUTH_HELP.hashError(); if (linkErr) note(linkErr,true);
    note('Email нужен для входа. Он не виден другим участникам.');
    function creds() { return { email: email.value.trim(), password: pass.value, name: name.value.trim() }; }
    signIn.addEventListener('click', async function () {
      account.querySelectorAll('.community-error,.community-auth-note').forEach(function (n) { n.remove(); });
      var c=creds(); if (!c.email || !c.password) return note('Укажите email и пароль.', true);
      var r=await db.auth.signInWithPassword({email:c.email,password:c.password});
      if (r.error) note(window.PM_AUTH_HELP ? window.PM_AUTH_HELP.friendly(r.error.message) : r.error.message, true); else { user=r.data.user; refresh(); }
    });
    f.addEventListener('submit', async function (e) {
      e.preventDefault(); account.querySelectorAll('.community-error,.community-auth-note').forEach(function (n) { n.remove(); });
      var c=creds(); if (c.name.length < 2) return note('Введите имя длиной от 2 символов.', true);
      if (!c.email || c.password.length < 8) return note('Проверьте email и пароль (минимум 8 символов).', true);
      var r=await db.auth.signUp({email:c.email,password:c.password,options:{data:{display_name:c.name},emailRedirectTo:window.PM_AUTH_HELP?window.PM_AUTH_HELP.redirectUrl():window.location.origin+window.location.pathname}});
      if (r.error) return note(window.PM_AUTH_HELP ? window.PM_AUTH_HELP.friendly(r.error.message) : r.error.message, true);
      if (r.data.session) { user=r.data.user; refresh(); }
      else { note('Проверьте почту и подтвердите адрес, затем войдите на сайт.'); f.reset(); }
    });
  }

  async function renderProfile(token) {
    var meta=user.user_metadata || {};
    var r=await db.from('community_profiles').select('display_name,bio').eq('id',user.id).maybeSingle();
    if (token !== renderId || !user) return;
    var p=r.data || {};
    if (!r.error && !p.display_name && meta.display_name) {
      var initial={id:user.id,display_name:String(meta.display_name).slice(0,32),bio:''};
      var saved=await db.from('community_profiles').upsert(initial,{onConflict:'id'});
      if (token !== renderId || !user) return;
      if (!saved.error) p=initial;
    }
    var f=node('form','community-profile-form');
    var nm=node('input'); nm.maxLength=32; nm.required=true; nm.value=p.display_name || meta.display_name || '';
    var bio=node('textarea'); bio.maxLength=280; bio.value=p.bio || ''; bio.placeholder='Коротко о себе (необязательно)';
    [[nm,'Ваше имя'],[bio,'О себе']].forEach(function(x){var l=node('label');l.append(node('span','',x[1]),x[0]);f.appendChild(l);});
    var save=node('button','btn btn--primary btn--sm','Сохранить профиль'); save.type='submit';
    var logout=node('button','btn btn--outline btn--sm','Выйти'); logout.type='button'; f.append(save,logout);
    var logoutHandler=async function(){await db.auth.signOut();}; logout.addEventListener('click',logoutHandler);
    f.addEventListener('submit',async function(e){e.preventDefault();var value=nm.value.trim();if(value.length<2)return note('Имя должно содержать минимум 2 символа.',true);var z=await db.from('community_profiles').upsert({id:user.id,display_name:value,bio:bio.value.trim()},{onConflict:'id'});if(z.error)note(z.error.message,true);else{note('Профиль сохранён.');loadPeople();}});
    account.appendChild(f);
  }

  async function loadPeople(token) {
    if (!user) return;
    var r=await db.from('community_profiles').select('id,display_name,bio').neq('id',user.id).order('display_name').limit(100);
    if (token != null && token !== renderId) return;
    people.replaceChildren();
    if(r.error){people.appendChild(node('p','community-error','Не удалось загрузить участников: '+r.error.message));return;}
    profiles=r.data||[];
    if(!profiles.length){people.appendChild(node('p','community-auth-note','Пока нет других участников. Поделитесь ссылкой на сайт, чтобы они зарегистрировались.'));return;}
    profiles.forEach(function(p){var b=node('button','community-person');b.type='button';b.setAttribute('data-person-id',p.id);var av=node('span','community-avatar',(p.display_name||'?').slice(0,1).toUpperCase());var copy=node('span');copy.append(node('span','community-person-name',p.display_name),node('span','community-person-bio',p.bio||'Участник ProjectMatch'));b.append(av,copy);b.addEventListener('click',function(){openThread(p,b);});people.appendChild(b);});
  }

  async function openThread(profile, button) {
    if(!user)return;
    if(channel){db.removeChannel(channel);channel=null;}
    people.querySelectorAll('.community-person').forEach(function(x){x.classList.remove('is-active');});button.classList.add('is-active');
    var ids=[user.id,profile.id].sort();
    var r=await db.from('direct_threads').select('id').eq('user_a',ids[0]).eq('user_b',ids[1]).maybeSingle();
    if(r.error)return note(r.error.message,true);
    if(!r.data) { r=await db.from('direct_threads').insert({user_a:ids[0],user_b:ids[1]}).select('id').single(); if(r.error){var again=await db.from('direct_threads').select('id').eq('user_a',ids[0]).eq('user_b',ids[1]).single();r=again;} }
    if(r.error)return note(r.error.message,true);
    if(!user)return;
    active={id:r.data.id,profile:profile};head.textContent=profile.display_name;await loadMessages();
    if(channel){db.removeChannel(channel);channel=null;}
    if(!active||active.id!==r.data.id)return;
    channel=db.channel('direct-'+active.id).on('postgres_changes',{event:'INSERT',schema:'public',table:'direct_messages',filter:'thread_id=eq.'+active.id},function(){loadMessages();}).subscribe();
  }

  async function loadMessages() {
    if(!active)return;
    var threadId=active.id;
    var r=await db.from('direct_messages').select('id,sender_id,body,created_at').eq('thread_id',threadId).order('created_at').limit(300);
    if(!active||active.id!==threadId)return;
    if(r.error){note(r.error.message,true);return;}
    messages.replaceChildren();
    (r.data||[]).forEach(function(m){var d=node('div','community-message'+(m.sender_id===user.id?' is-mine':''),m.body);var tm=node('time','',new Date(m.created_at).toLocaleString());d.appendChild(tm);messages.appendChild(d);});
    messages.scrollTop=messages.scrollHeight;
  }

  form.addEventListener('submit',async function(e){e.preventDefault();if(!active||!user)return;var body=input.value.trim();if(!body)return;var r=await db.from('direct_messages').insert({thread_id:active.id,sender_id:user.id,body:body});if(r.error){note(r.error.message,true);return;}input.value='';await loadMessages();});

  // Открыть диалог с конкретным участником (например, из результатов поиска).
  window.PM_COMMUNITY = {
    openChatWith: function (id) {
      open();
      if (!db || !user) {
        note('Войдите, чтобы написать участнику.', true);
        return;
      }
      var started = Date.now();
      (function wait() {
        var profile = null;
        for (var i = 0; i < profiles.length; i++) {
          if (profiles[i].id === id) { profile = profiles[i]; break; }
        }
        if (profile) {
          var button = people.querySelector('[data-person-id="' + id + '"]');
          openThread(profile, button || document.createElement('button'));
          return;
        }
        if (Date.now() - started < 6000) { window.setTimeout(wait, 150); return; }
        note('Не удалось открыть диалог — выберите участника в списке.', true);
      })();
    }
  };
})();
