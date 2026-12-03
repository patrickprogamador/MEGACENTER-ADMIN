import { getIpHash, jsonResponse } from '../../../server/security.js';
import { requireSession, writeAudit } from '../../../server/auth.js';
import { SettingsSchema } from '../../../server/schemas.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireSession(context);
  if (auth.error) return auth.error;

  const res = await env.DB.prepare('SELECT key, value FROM store_settings').all();
  const map = Object.fromEntries(res.results.map((r) => [r.key, r.value]));
  return jsonResponse(
    {
      originCep: map.origin_cep || '35931112',
      shippingEnabled: map.shipping_enabled === 'true',
      maxItemQty: Number(map.max_item_qty || 10)
    },
    200,
    {},
    request,
    env
  );
}

export async function onRequestPut(context) {
  const { request, env } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo inválido.' }, 400, {}, request, env);
  }

  const parsed = SettingsSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, 400, {}, request, env);
  }

  const cleanCep = parsed.data.originCep.replace(/\D/g, '');
  const nowIso = new Date().toISOString();

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO store_settings (key, value, updated_at) VALUES ('origin_cep', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).bind(cleanCep, nowIso),
    env.DB.prepare(
      `INSERT INTO store_settings (key, value, updated_at) VALUES ('shipping_enabled', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).bind(parsed.data.shippingEnabled ? 'true' : 'false', nowIso),
    env.DB.prepare(
      `INSERT INTO store_settings (key, value, updated_at) VALUES ('max_item_qty', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).bind(String(parsed.data.maxItemQty), nowIso)
  ]);

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'SETTINGS_UPDATE',
    entityType: 'settings',
    entityId: 'store_settings',
    summary: `Configurações atualizadas (CEP origem ${cleanCep}, envio=${parsed.data.shippingEnabled}).`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}
