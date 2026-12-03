import {
  checkRateLimit,
  getIpHash,
  hashPasswordArgon2id,
  jsonResponse,
  recordRateFail,
  resetRateLimit,
  sha256Hex,
  timingSafeEqual,
  verifyPasswordArgon2id
} from '../../../server/security.js';
import { createSession, makeSessionCookieHeader, writeAudit } from '../../../server/auth.js';
import { LoginSchema } from '../../../server/schemas.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo da requisição inválido.' }, 400, {}, request, env);
  }

  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message || 'Dados inválidos.' },
      400,
      {},
      request,
      env
    );
  }

  const email = parsed.data.email.toLowerCase();
  const password = parsed.data.password;
  const ipHash = await getIpHash(request, env);
  const emailHash = await sha256Hex(email);
  const ipKey = `login:ip:${ipHash}`;
  const emailKey = `login:email:${emailHash}`;

  const [ipLimit, emailLimit] = await Promise.all([
    checkRateLimit(env.DB, ipKey),
    checkRateLimit(env.DB, emailKey)
  ]);

  if (ipLimit.blocked || emailLimit.blocked) {
    const blocked = ipLimit.blocked ? ipLimit : emailLimit;
    return jsonResponse(
      { error: blocked.message, blocked: true, retryAfterSec: blocked.retryAfterSec },
      429,
      { 'Retry-After': String(blocked.retryAfterSec) },
      request,
      env
    );
  }

  if (env.TURNSTILE_SECRET_KEY) {
    if (!parsed.data.turnstileToken) {
      return jsonResponse({ error: 'Confirme a verificação de segurança.' }, 400, {}, request, env);
    }
    const tsForm = new URLSearchParams({
      secret: env.TURNSTILE_SECRET_KEY,
      response: parsed.data.turnstileToken
    });
    const tsRes = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: tsForm
    });
    const tsData = await tsRes.json();
    if (!tsData.success) {
      await Promise.all([recordRateFail(env.DB, ipKey), recordRateFail(env.DB, emailKey)]);
      return jsonResponse({ error: 'Verificação anti-bot recusada.' }, 403, {}, request, env);
    }
  }

  let user = await env.DB.prepare('SELECT id, email, password_hash FROM admin_users WHERE email = ?')
    .bind(email)
    .first();

  let valid = false;

  if (!user) {
    const configuredEmail = String(env.ADMIN_EMAIL || '').trim().toLowerCase();
    const initialPass = String(env.ADMIN_INITIAL_PASSWORD || '');
    if (configuredEmail && initialPass && email === configuredEmail && timingSafeEqual(password, initialPass)) {
      const id = crypto.randomUUID();
      const nowIso = new Date().toISOString();
      const passwordHash = hashPasswordArgon2id(password);
      await env.DB.prepare(
        `INSERT INTO admin_users (id, email, password_hash, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
        .bind(id, email, passwordHash, nowIso, nowIso)
        .run();
      user = { id, email, password_hash: passwordHash };
      valid = true;
    }
  } else {
    valid = verifyPasswordArgon2id(password, user.password_hash);
  }

  if (!valid) {
    await Promise.all([recordRateFail(env.DB, ipKey), recordRateFail(env.DB, emailKey)]);
    return jsonResponse({ error: 'E-mail ou senha inválidos.' }, 401, {}, request, env);
  }

  await Promise.all([resetRateLimit(env.DB, ipKey), resetRateLimit(env.DB, emailKey)]);

  const session = await createSession(env.DB, user.id, request, env);
  await writeAudit(env.DB, {
    actorEmail: user.email,
    action: 'LOGIN',
    entityType: 'session',
    entityId: session.sessionId,
    summary: 'Login realizado no painel administrativo.',
    ipHash
  });

  const cookie = makeSessionCookieHeader(session.rawToken, request.url);
  return jsonResponse(
    {
      user: { email: user.email },
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt
    },
    200,
    { 'Set-Cookie': cookie },
    request,
    env
  );
}
