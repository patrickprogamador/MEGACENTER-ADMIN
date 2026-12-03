import {
  getIpHash,
  hashPasswordArgon2id,
  jsonResponse,
  verifyPasswordArgon2id
} from '../../../server/security.js';
import { requireSession, writeAudit } from '../../../server/auth.js';
import { ChangePasswordSchema } from '../../../server/schemas.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo da requisição inválido.' }, 400, {}, request, env);
  }

  const parsed = ChangePasswordSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message || 'Dados inválidos.' },
      400,
      {},
      request,
      env
    );
  }

  const user = await env.DB.prepare('SELECT id, password_hash FROM admin_users WHERE id = ?')
    .bind(auth.session.userId)
    .first();

  if (!user || !verifyPasswordArgon2id(parsed.data.currentPassword, user.password_hash)) {
    return jsonResponse({ error: 'Senha atual incorreta.' }, 401, {}, request, env);
  }

  const nextHash = hashPasswordArgon2id(parsed.data.newPassword);
  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);

  await env.DB.batch([
    env.DB.prepare('UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(
      nextHash,
      nowIso,
      user.id
    ),
    env.DB.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id != ?').bind(
      nowSec,
      user.id,
      auth.session.id
    )
  ]);

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PASSWORD_CHANGE',
    entityType: 'admin_user',
    entityId: user.id,
    summary: 'Senha administrativa atualizada e demais sessões revogadas.',
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}
