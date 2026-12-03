import {
  getIpHash,
  jsonResponse,
  randomToken,
  sha256Hex,
  timingSafeEqual
} from './security.js';

export const SESSION_COOKIE_NAME = 'mc_admin_session';
const SESSION_TTL_SEC = 7200;

export function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function makeSessionCookieHeader(token, requestUrl, maxAge = SESSION_TTL_SEC) {
  const isHttps = new URL(requestUrl).protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    `Max-Age=${maxAge}`
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export async function createSession(db, userId, request, env) {
  const rawToken = randomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const csrfToken = randomToken(24);
  const ipHash = await getIpHash(request, env);
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = nowSec + SESSION_TTL_SEC;
  const sessionId = crypto.randomUUID();
  const createdAt = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO sessions (id, user_id, token_hash, csrf_token, ip_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(sessionId, userId, tokenHash, csrfToken, ipHash, expiresAt, createdAt)
    .run();

  return { rawToken, csrfToken, expiresAt, sessionId };
}

export async function requireSession(context, { verifyCsrf = false } = {}) {
  const { request, env } = context;
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) {
    return { error: jsonResponse({ error: 'Sessão ausente ou expirada.' }, 401, {}, request, env) };
  }

  const tokenHash = await sha256Hex(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);

  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.user_id, s.csrf_token, s.expires_at, s.revoked_at,
            u.email
     FROM sessions s
     JOIN admin_users u ON u.id = s.user_id
     WHERE s.token_hash = ?`
  )
    .bind(tokenHash)
    .first();

  if (!row || row.revoked_at !== null || row.expires_at <= nowSec) {
    return { error: jsonResponse({ error: 'Sessão inválida ou expirada.' }, 401, {}, request, env) };
  }

  if (verifyCsrf) {
    const csrfHeader = request.headers.get('X-CSRF-Token') || '';
    if (!csrfHeader || !timingSafeEqual(csrfHeader, row.csrf_token)) {
      return { error: jsonResponse({ error: 'Token CSRF inválido.' }, 403, {}, request, env) };
    }
  }

  return {
    session: {
      id: row.session_id,
      userId: row.user_id,
      email: row.email,
      csrfToken: row.csrf_token,
      expiresAt: row.expires_at
    }
  };
}

export async function writeAudit(db, { actorEmail, action, entityType, entityId, summary, ipHash }) {
  await db
    .prepare(
      `INSERT INTO audit_logs (id, actor_email, action, entity_type, entity_id, summary, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      actorEmail,
      action,
      entityType,
      entityId,
      summary,
      ipHash,
      new Date().toISOString()
    )
    .run();
}
