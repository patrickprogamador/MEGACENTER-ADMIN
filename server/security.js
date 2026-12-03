import { argon2id } from '@noble/hashes/argon2';

const encoder = new TextEncoder();

export function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function fromBase64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function randomBytes(len = 32) {
  const arr = new Uint8Array(len);
  crypto.getRandomValues(arr);
  return arr;
}

export function randomToken(len = 32) {
  const bytes = randomBytes(len);
  return toBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function timingSafeEqual(a, b) {
  const aBytes = typeof a === 'string' ? encoder.encode(a) : a;
  const bBytes = typeof b === 'string' ? encoder.encode(b) : b;
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    const av = i < aBytes.length ? aBytes[i] : 0;
    const bv = i < bBytes.length ? bBytes[i] : 0;
    diff |= av ^ bv;
  }
  return diff === 0;
}

export async function sha256Hex(input) {
  const data = typeof input === 'string' ? encoder.encode(input) : input;
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hashPasswordArgon2id(password) {
  const salt = randomBytes(16);
  const m = 256;
  const t = 2;
  const p = 1;
  const dk = argon2id(encoder.encode(password), salt, { m, t, p, dkLen: 32 });
  return `$argon2id$v=19$m=${m},t=${t},p=${p}$${toBase64(salt)}$${toBase64(dk)}`;
}

export function verifyPasswordArgon2id(password, storedHash) {
  if (typeof storedHash !== 'string' || !storedHash.startsWith('$argon2id$v=19$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 6) return false;
  const params = Object.fromEntries(
    parts[3].split(',').map((kv) => {
      const [k, v] = kv.split('=');
      return [k, Number(v)];
    })
  );
  if (!Number.isFinite(params.m) || !Number.isFinite(params.t) || !Number.isFinite(params.p)) {
    return false;
  }
  const salt = fromBase64(parts[4]);
  const expected = fromBase64(parts[5]);
  const dk = argon2id(encoder.encode(password), salt, {
    m: params.m,
    t: params.t,
    p: params.p,
    dkLen: expected.length
  });
  return timingSafeEqual(dk, expected);
}

export async function getIpHash(request, env) {
  const raw =
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    '127.0.0.1';
  const pepper = env.SESSION_SECRET || 'local-dev-pepper';
  return sha256Hex(`${pepper}:${raw}`);
}

export async function checkRateLimit(db, key) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare('SELECT attempts, blocked_until FROM rate_limits WHERE key = ?')
    .bind(key)
    .first();
  if (!row) return { blocked: false, retryAfterSec: 0 };
  if (row.blocked_until > now) {
    const retryAfterSec = row.blocked_until - now;
    const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
    return {
      blocked: true,
      retryAfterSec,
      message: `Muitas tentativas detectadas. Conta temporariamente bloqueada por ${mins} minuto(s).`
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

export async function recordRateFail(db, key, threshold = 5) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db
    .prepare('SELECT attempts, blocked_until, updated_at FROM rate_limits WHERE key = ?')
    .bind(key)
    .first();
  let attempts = 1;
  if (row && now - row.updated_at < 3600) {
    attempts = row.attempts + 1;
  }
  let blockedUntil = 0;
  if (attempts >= 12) {
    blockedUntil = now + 900;
  } else if (attempts >= 8) {
    blockedUntil = now + 300;
  } else if (attempts >= threshold) {
    blockedUntil = now + 60;
  }
  await db
    .prepare(
      `INSERT INTO rate_limits (key, attempts, blocked_until, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = excluded.attempts,
         blocked_until = excluded.blocked_until,
         updated_at = excluded.updated_at`
    )
    .bind(key, attempts, blockedUntil, now)
    .run();
}

export async function resetRateLimit(db, key) {
  await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run();
}

export function getAllowedOrigins(request, env) {
  const selfOrigin = new URL(request.url).origin;
  const list = [selfOrigin];
  if (env.CATALOG_ORIGIN) list.push(env.CATALOG_ORIGIN.replace(/\/+$/, ''));
  if (env.ADMIN_ORIGIN) list.push(env.ADMIN_ORIGIN.replace(/\/+$/, ''));
  return list;
}

export function buildCorsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  if (!origin) return {};
  const allowed = getAllowedOrigins(request, env);
  if (!allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-CSRF-Token',
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin'
  };
}

export function jsonResponse(data, status = 200, extraHeaders = {}, request = null, env = null) {
  const cors = request && env ? buildCorsHeaders(request, env) : {};
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
      'Cache-Control': 'no-store',
      ...cors,
      ...extraHeaders
    }
  });
}

export function slugify(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'item';
}
