/* =========================================================
   ProjectMatch — помощники для регистрации и подтверждения почты
   Общие для profile.js и community.js.

   window.PM_AUTH_HELP:
     redirectUrl()      — адрес, куда Supabase вернёт после письма
     hashError()        — текст ошибки из ссылки подтверждения ('' если нет)
     friendly(message)  — понятное сообщение об ошибке на русском
     resend(db, email)  — повторно отправить письмо подтверждения
   ========================================================= */
(function () {
  'use strict';

  var PRODUCTION_URL = 'https://cyber-uali.github.io/projectmatch/search.html';

  function redirectUrl() {
    var loc = window.location;
    // Из file:// письмо вернуть некуда — отправляем на опубликованный сайт.
    if (loc.protocol !== 'http:' && loc.protocol !== 'https:') return PRODUCTION_URL;
    return loc.origin + loc.pathname;
  }

  // Ссылка из письма может вернуть ошибку в хэше:
  // #error=access_denied&error_code=otp_expired&error_description=...
  function hashError() {
    var raw = String(window.location.hash || '').replace(/^#/, '');
    if (!raw || raw.indexOf('error') === -1) return '';
    var params;
    try { params = new URLSearchParams(raw); } catch (e) { return ''; }
    var code = params.get('error_code') || '';
    var desc = params.get('error_description') || params.get('error') || '';
    if (!code && !desc) return '';
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { /* ignore */ }
    if (/otp_expired|expired|invalid/i.test(code + ' ' + desc)) {
      return 'Ссылка из письма устарела или уже использована. Введите email и нажмите «Отправить письмо ещё раз». '
        + 'Если письмо открывается почтовой программой или антивирусом, ссылка могла «сгореть» раньше вас.';
    }
    return 'Не удалось подтвердить почту: ' + desc.replace(/\+/g, ' ');
  }

  function friendly(message) {
    var text = String(message || 'Неизвестная ошибка');
    if (/invalid login credentials/i.test(text)) return 'Неверный email или пароль.';
    if (/already registered|already been registered/i.test(text)) return 'Аккаунт с таким email уже существует. Нажмите «Войти».';
    if (/email not confirmed/i.test(text)) return 'Почта ещё не подтверждена. Откройте письмо и перейдите по ссылке или нажмите «Отправить письмо ещё раз».';
    if (/password should be at least|password is too short/i.test(text)) return 'Пароль слишком короткий — нужно минимум 8 символов.';
    if (/unable to validate email|invalid email/i.test(text)) return 'Проверьте адрес электронной почты.';
    if (/email rate limit|over_email_send_rate_limit/i.test(text)) {
      return 'Сервис временно не отправляет письма: исчерпан лимит встроенной почты Supabase (несколько писем в час). '
        + 'Подождите около часа или настройте свой SMTP в Authentication → SMTP.';
    }
    if (/rate limit|too many requests|after \d+ seconds/i.test(text)) return 'Слишком много попыток. Подождите минуту и повторите.';
    if (/error sending|sending confirmation|smtp/i.test(text)) {
      return 'Supabase не смог отправить письмо подтверждения. Проверьте настройки почты проекта (Authentication → SMTP).';
    }
    return text;
  }

  function resend(db, email) {
    return db.auth.resend({
      type: 'signup',
      email: String(email || '').trim(),
      options: { emailRedirectTo: redirectUrl() }
    });
  }

  window.PM_AUTH_HELP = { redirectUrl: redirectUrl, hashError: hashError, friendly: friendly, resend: resend };
})();
