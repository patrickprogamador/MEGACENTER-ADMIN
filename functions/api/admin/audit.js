import { jsonResponse } from '../../../server/security.js';
import { requireSession } from '../../../server/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireSession(context);
  if (auth.error) return auth.error;

  const res = await env.DB.prepare(
    `SELECT id, actor_email, action, entity_type, entity_id, summary, created_at
     FROM audit_logs
     ORDER BY created_at DESC
     LIMIT 150`
  ).all();

  return jsonResponse({ logs: res.results }, 200, {}, request, env);
}
