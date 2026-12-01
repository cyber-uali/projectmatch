/*
 * Публичная настройка адреса Cloudflare Worker.
 * Адрес Worker можно хранить в репозитории; ключ Gemini сюда не добавлять.
 * После первого `wrangler deploy` вставьте URL вида
 * https://projectmatch-ai.<ваш-workers.dev-поддомен>.workers.dev/chat
 * и отправьте это изменение в GitHub Pages.
 */
window.PM_AI_CONFIG = {
  endpoint: ''
};
