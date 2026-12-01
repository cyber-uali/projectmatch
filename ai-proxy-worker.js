/*
 * ProjectMatch AI proxy for Cloudflare Workers.
 * GEMINI_API_KEY is a Worker secret; it never reaches the browser.
 * See wrangler.jsonc and README.md for deployment steps.
 */
function json(data, status, headers) {
  return new Response(JSON.stringify(data), {
    status: status,
    headers: Object.assign({
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    }, headers || {})
  });
}

function corsHeaders(origin, allowedOrigin) {
  if (!origin || !allowedOrigin || origin !== allowedOrigin) return {};
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Vary': 'Origin'
  };
}

function validContents(contents) {
  if (!Array.isArray(contents) || contents.length < 1 || contents.length > 12) return null;
  const safe = [];
  for (const item of contents) {
    if (!item || !['user', 'model'].includes(item.role) || !Array.isArray(item.parts)) return null;
    const text = item.parts.filter(function (part) { return part && typeof part.text === 'string'; })
      .map(function (part) { return part.text; }).join('\n').slice(0, 1200);
    if (!text) return null;
    safe.push({ role: item.role, parts: [{ text: text }] });
  }
  return safe;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const cors = corsHeaders(origin, env.ALLOWED_ORIGIN);

    if (url.pathname !== '/chat') return json({ error: 'Not found' }, 404, cors);
    if (request.method === 'OPTIONS') {
      if (!Object.keys(cors).length) return json({ error: 'Forbidden origin' }, 403);
      return new Response(null, { status: 204, headers: cors });
    }
    if (request.method !== 'POST') return json({ error: 'Use POST' }, 405, cors);
    if (!Object.keys(cors).length) return json({ error: 'Forbidden origin' }, 403);
    if (!env.GEMINI_API_KEY) return json({ error: 'AI service is not configured' }, 503, cors);

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (env.AI_RATE_LIMITER) {
      const result = await env.AI_RATE_LIMITER.limit({ key: ip });
      if (!result.success) return json({ error: 'Rate limit exceeded' }, 429, cors);
    }

    const declaredLength = Number(request.headers.get('Content-Length') || 0);
    if (declaredLength > 16000) return json({ error: 'Request too large' }, 413, cors);

    let body;
    try {
      const raw = await request.text();
      if (raw.length > 16000) return json({ error: 'Request too large' }, 413, cors);
      body = JSON.parse(raw);
    } catch (e) {
      return json({ error: 'Invalid JSON' }, 400, cors);
    }

    const systemText = body && body.systemInstruction && Array.isArray(body.systemInstruction.parts)
      && body.systemInstruction.parts[0] && body.systemInstruction.parts[0].text;
    const contents = validContents(body && body.contents);
    if (typeof systemText !== 'string' || systemText.length > 5000 || !contents) {
      return json({ error: 'Invalid chat payload' }, 400, cors);
    }

    const model = typeof env.GEMINI_MODEL === 'string' && /^[a-zA-Z0-9._-]+$/.test(env.GEMINI_MODEL)
      ? env.GEMINI_MODEL
      : 'gemini-3.6-flash';

    let upstream;
    try {
      upstream = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.GEMINI_API_KEY
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemText }] },
            contents: contents,
            generationConfig: { temperature: 0.72, maxOutputTokens: 420 }
          })
        }
      );
    } catch (e) {
      return json({ error: 'Upstream request failed' }, 502, cors);
    }

    let data;
    try {
      data = await upstream.json();
    } catch (e) {
      return json({ error: 'Invalid upstream response' }, 502, cors);
    }

    const parts = data && data.candidates && data.candidates[0]
      && data.candidates[0].content && data.candidates[0].content.parts;
    const text = parts ? parts.filter(function (part) { return !part.thought; })
      .map(function (part) { return part.text || ''; }).join('').trim() : '';

    if (!upstream.ok || !text) {
      return json({ error: (data && data.error && data.error.message) || 'No reply' }, 502, cors);
    }
    return json({ text: text.slice(0, 1800) }, 200, cors);
  }
};
