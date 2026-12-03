// Runs Vercel-style Node API handlers — handler(req, res) — inside a Cloudflare Worker.
// Covers what these apps use: req.method/url/headers/query/body/cookies/socket and
// res.status/setHeader/getHeader/json/send/end/redirect/writeHead/write (streaming).

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function readBody(request) {
  if (request.method === 'GET' || request.method === 'HEAD') return undefined;
  const type = request.headers.get('content-type') || '';
  const text = await request.text();
  if (!text) return type.includes('application/json') ? {} : undefined;
  if (type.includes('application/json')) {
    try { return JSON.parse(text); } catch { return text; }
  }
  if (type.includes('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(text));
  return text;
}

export function adapt(handler) {
  return async function (request, params = {}) {
    const url = new URL(request.url);
    const headers = {};
    for (const [k, v] of request.headers) headers[k.toLowerCase()] = v;
    const ip = headers['cf-connecting-ip'] || '';
    if (ip && !headers['x-forwarded-for']) headers['x-forwarded-for'] = ip;
    if (ip && !headers['x-real-ip']) headers['x-real-ip'] = ip;

    const req = {
      method: request.method,
      url: url.pathname + url.search,
      headers,
      query: { ...Object.fromEntries(url.searchParams), ...params },
      body: await readBody(request),
      cookies: parseCookies(headers.cookie),
      socket: { remoteAddress: ip },
      connection: { remoteAddress: ip },
    };

    return new Promise((resolve, reject) => {
      let status = 200;
      const out = new Headers();
      let settled = false;
      let stream = null; // { writer } once res.write() starts a streamed response
      const enc = new TextEncoder();

      const toBytes = (chunk) => (typeof chunk === 'string' ? enc.encode(chunk) : chunk);
      const finish = (body) => {
        if (settled) return;
        settled = true;
        const noBody = status === 204 || status === 304 || request.method === 'HEAD';
        resolve(new Response(noBody ? null : body ?? null, { status, headers: out }));
      };

      const res = {
        statusCode: 200,
        headersSent: false,
        status(code) { status = code; res.statusCode = code; return res; },
        setHeader(k, v) {
          if (Array.isArray(v)) { out.delete(k); v.forEach((x) => out.append(k, String(x))); }
          else out.set(k, String(v));
          return res;
        },
        getHeader(k) { return out.get(k) ?? undefined; },
        removeHeader(k) { out.delete(k); },
        writeHead(code, hdrs) {
          status = code; res.statusCode = code;
          if (hdrs) for (const [k, v] of Object.entries(hdrs)) res.setHeader(k, v);
          return res;
        },
        json(obj) {
          if (!out.has('content-type')) out.set('content-type', 'application/json; charset=utf-8');
          finish(JSON.stringify(obj));
          return res;
        },
        send(body) {
          if (body !== null && typeof body === 'object' && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer)) return res.json(body);
          if (typeof body === 'string' && !out.has('content-type')) out.set('content-type', 'text/html; charset=utf-8');
          finish(body);
          return res;
        },
        redirect(a, b) {
          const [code, loc] = typeof a === 'number' ? [a, b] : [302, a];
          status = code; out.set('location', loc);
          finish(null);
          return res;
        },
        write(chunk) {
          if (!stream) {
            const ts = new TransformStream();
            stream = { writer: ts.writable.getWriter() };
            res.headersSent = true;
            finish(ts.readable);
          }
          stream.writer.write(toBytes(chunk));
          return true;
        },
        flushHeaders() {},
        end(chunk) {
          if (stream) {
            if (chunk) stream.writer.write(toBytes(chunk));
            stream.writer.close();
          } else {
            finish(chunk);
          }
          return res;
        },
      };

      Promise.resolve()
        .then(() => handler(req, res))
        .then(() => { if (!settled) finish(null); })
        .catch((err) => {
          if (stream) { stream.writer.abort(err); return; }
          if (!settled) {
            console.error(err);
            status = 500;
            out.set('content-type', 'application/json');
            finish(JSON.stringify({ error: 'Internal error' }));
          } else reject(err);
        });
    });
  };
}

// routes: { "/api/stock": module, "/api/transports/:id": module, ... }
export function makeRouter(routes) {
  const compiled = Object.entries(routes).map(([pattern, mod]) => {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:([A-Za-z_]+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    return { re, keys, run: adapt(mod.default || mod) };
  });
  return (request) => {
    const { pathname } = new URL(request.url);
    for (const r of compiled) {
      const m = pathname.match(r.re);
      if (m) return r.run(request, Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])));
    }
    return null;
  };
}
