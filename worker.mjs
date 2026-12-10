const SESSION_SECONDS = 12 * 60 * 60;
const SESSION_COOKIE = '__Host-aurora-unlocked';
const EXPERIENCE_ROOT = '/experience/';
const encoder = new TextEncoder();
const privateHeaders = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex, nofollow',
};

export function questionPage(status = 200, message = '', headOnly = false) {
  return new Response(headOnly ? null : `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>极光圣诞夜</title>
  <style>
    :root { color-scheme: dark; font: 16px system-ui, sans-serif; background: #08151d; color: #fff4da; }
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 22px;
      background: radial-gradient(ellipse at 15% 12%, #294c47 0, transparent 48%),
        radial-gradient(ellipse at 90% 65%, #27374b 0, transparent 52%), #08151d; }
    main { width: min(100%, 28rem); padding: clamp(1.5rem, 6vw, 2.8rem);
      background: #0e222ce8; border: 1px solid #72978a70; border-radius: 20px;
      box-shadow: 0 20px 80px #04121ba0; }
    h1 { margin: 0 0 1.4rem; font-size: clamp(1.45rem, 6vw, 1.85rem); font-weight: 600; }
    form { display: grid; gap: 12px; }
    input, button { min-height: 48px; width: 100%; border-radius: 10px; font: inherit; }
    input { border: 1px solid #82a999; background: #081720; padding: 0 .9rem; color: #fff4da; }
    button { border: 0; background: #edce94; color: #172821; font-weight: 650; cursor: pointer; }
    :focus-visible { outline: 2px solid #fff4da; outline-offset: 4px; }
    p { margin: 0; color: #ffc2c7; line-height: 1.5; }
  </style>
</head>
<body>
  <main>
    <h1 id="question">谁是你最喜欢的宝宝</h1>
    <form action="/enter" method="post" accept-charset="UTF-8">
      <input name="answer" type="text" inputmode="text" aria-labelledby="question" ${message ? 'aria-describedby="feedback" aria-invalid="true" autofocus' : ''}
        maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="输入答案">
      ${message ? '<p id="feedback" role="alert">' + message + '</p>' : ''}
      <button type="submit">进入圣诞夜</button>
    </form>
  </main>
</body>
</html>`, {
    status,
    headers: {
      ...privateHeaders,
      'content-type': 'text/html; charset=utf-8',
      'permissions-policy': 'camera=(), microphone=()',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    },
  });
}

function signingKey(secret) {
  return crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function sessionValue(secret) {
  const expires = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(secret), encoder.encode(expires)));
  return expires + '.' + Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function unlocked(request, secret) {
  const cookie = (request.headers.get('cookie') || '').split(';')
    .map(part => part.trim()).find(part => part.startsWith(SESSION_COOKIE + '='));
  const value = cookie?.slice(SESSION_COOKIE.length + 1);
  const match = value?.match(/^(\d{10})\.([a-f0-9]{64})$/);
  if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return false;
  const signature = Uint8Array.from(match[2].match(/../g), octet => parseInt(octet, 16));
  return crypto.subtle.verify('HMAC', await signingKey(secret), signature, encoder.encode(match[1]));
}

async function enter(request, env) {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { ...privateHeaders, allow: 'POST' } });
  }
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    return new Response(null, { status: 403, headers: privateHeaders });
  }
  let answer;
  try {
    answer = (await request.formData()).get('answer');
  } catch {
    return questionPage(400, '请输入答案再试一次。');
  }
  if (typeof answer !== 'string' || answer.trim() !== env.QUIZ_ANSWER) {
    return questionPage(403, '答案不对，再试一次吧。');
  }
  const session = await sessionValue(env.QUIZ_SESSION_KEY);
  return new Response(null, {
    status: 303,
    headers: {
      ...privateHeaders,
      location: EXPERIENCE_ROOT,
      'set-cookie': `${SESSION_COOKIE}=${session}; Path=/; Max-Age=${SESSION_SECONDS}; Secure; HttpOnly; SameSite=Lax`,
    },
  });
}

const mediaTypes = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  jpg: 'image/jpeg',
  mp3: 'audio/mpeg',
  wasm: 'application/wasm',
  task: 'application/octet-stream',
  txt: 'text/plain; charset=utf-8',
};

async function protectedAsset(request, env, pathname) {
  const filename = pathname.slice(EXPERIENCE_ROOT.length) || 'index.html';
  const extension = filename.split('.').at(-1);
  const mediaType = Object.hasOwn(mediaTypes, extension) && mediaTypes[extension];
  if (!mediaType || !/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(filename) ||
      filename.split('/').some(part => part === '.' || part === '..')) {
    return new Response(null, { status: 404, headers: privateHeaders });
  }
  if (!env.ASSETS) {
    return new Response('Assets unavailable', { status: 503, headers: privateHeaders });
  }
  const assetUrl = new URL('/sealed/' + filename + '.bin', request.url);
  const sealed = await env.ASSETS.fetch(new Request(assetUrl, { method: request.method }));
  if (!sealed.ok) return new Response(null, { status: sealed.status, headers: privateHeaders });
  const headers = new Headers({ ...privateHeaders, 'content-type': mediaType, 'x-content-type-options': 'nosniff' });
  if (request.method === 'HEAD') return new Response(null, { headers });

  const bytes = new Uint8Array(await sealed.arrayBuffer());
  const keyBytes = Uint8Array.from(env.QUIZ_ASSET_KEY.match(/../g), pair => parseInt(pair, 16));
  const key = await crypto.subtle.importKey('raw', keyBytes, 'AES-GCM', false, ['decrypt']);
  const contents = await crypto.subtle.decrypt({
    name: 'AES-GCM',
    iv: bytes.subarray(0, 12),
    additionalData: encoder.encode(filename),
  }, key, bytes.subarray(12));
  if (extension !== 'mp3') {
    headers.set('content-length', String(contents.byteLength));
    return new Response(contents, { headers });
  }
  return audioResponse(contents, request.headers.get('range'), headers);
}

function audioResponse(contents, range, headers) {
  const size = contents.byteLength;
  headers.set('accept-ranges', 'bytes');
  if (!range) {
    headers.set('content-length', String(size));
    return new Response(contents, { headers });
  }
  const match = /^bytes=(\d*)-(\d*)$/.exec(range);
  const start = match?.[1] ? Number(match[1]) : Math.max(0, size - Number(match?.[2]));
  const end = match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!match || (!match[1] && !match[2]) || !Number.isSafeInteger(start) || start > end) {
    headers.set('content-range', 'bytes */' + size);
    return new Response(null, { status: 416, headers });
  }
  headers.set('content-range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('content-length', String(end - start + 1));
  return new Response(contents.slice(start, end + 1), { status: 206, headers });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (!env.QUIZ_ANSWER || !env.QUIZ_SESSION_KEY || !/^[a-f0-9]{64}$/.test(env.QUIZ_ASSET_KEY || '')) {
      return new Response('Service unavailable', { status: 503, headers: privateHeaders });
    }
    if (pathname === '/enter') return enter(request, env);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response(null, { status: 405, headers: { ...privateHeaders, allow: 'GET, HEAD' } });
    }
    if (pathname === '/' || pathname === '/index.html') return questionPage(200, '', request.method === 'HEAD');
    if (!await unlocked(request, env.QUIZ_SESSION_KEY)) return new Response(null, { status: 401, headers: privateHeaders });
    if (!pathname.startsWith(EXPERIENCE_ROOT)) return new Response(null, { status: 404, headers: privateHeaders });
    return protectedAsset(request, env, pathname);
  },
};
