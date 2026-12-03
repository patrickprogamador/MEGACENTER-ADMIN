import { getIpHash, jsonResponse } from '../../../server/security.js';
import { makeSessionCookieHeader, requireSession, writeAudit } from '../../../server/auth.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const nowSec = Math.floor(Date.now() / 1000);
  await env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?')
    .bind(nowSec, auth.session.id)
    .run();

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'LOGOUT',
    entityType: 'session',
    entityId: auth.session.id,
    summary: 'Sessão encerrada pelo administrador.',
    ipHash
  });

  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': makeSessionCookieHeader('', request.url, 0) },
    request,
    env
  );
}
