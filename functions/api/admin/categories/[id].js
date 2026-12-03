import { getIpHash, jsonResponse, slugify } from '../../../../server/security.js';
import { requireSession, writeAudit } from '../../../../server/auth.js';
import { CategorySchema, ReorderSchema } from '../../../../server/schemas.js';

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo inválido.' }, 400, {}, request, env);
  }

  const parsed = CategorySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, 400, {}, request, env);
  }

  const existing = await env.DB.prepare('SELECT id, name FROM categories WHERE id = ?').bind(id).first();
  if (!existing) {
    return jsonResponse({ error: 'Categoria não encontrada.' }, 404, {}, request, env);
  }

  const baseSlug = slugify(parsed.data.name);
  const slugConflict = await env.DB.prepare('SELECT id FROM categories WHERE slug = ? AND id != ?')
    .bind(baseSlug, id)
    .first();
  const slug = slugConflict ? `${baseSlug}-${id.slice(0, 6)}` : baseSlug;

  await env.DB.prepare('UPDATE categories SET name = ?, slug = ?, updated_at = ? WHERE id = ?')
    .bind(parsed.data.name, slug, new Date().toISOString(), id)
    .run();

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'CATEGORY_UPDATE',
    entityType: 'category',
    entityId: id,
    summary: `Categoria "${existing.name}" renomeada para "${parsed.data.name}".`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}

export async function onRequestPost(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo inválido.' }, 400, {}, request, env);
  }

  const parsed = ReorderSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: 'Direção inválida.' }, 400, {}, request, env);
  }

  const all = (await env.DB.prepare('SELECT id, sort_order FROM categories ORDER BY sort_order ASC, name ASC').all()).results;
  const idx = all.findIndex((c) => c.id === id);
  if (idx === -1) {
    return jsonResponse({ error: 'Categoria não encontrada.' }, 404, {}, request, env);
  }

  const targetIdx = parsed.data.direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= all.length) {
    return jsonResponse({ ok: true }, 200, {}, request, env);
  }

  const reordered = [...all];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, moved);

  const stmts = reordered.map((c, i) =>
    env.DB.prepare('UPDATE categories SET sort_order = ? WHERE id = ?').bind(i, c.id)
  );
  await env.DB.batch(stmts);

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'CATEGORY_REORDER',
    entityType: 'category',
    entityId: id,
    summary: `Ordem da categoria alterada (${parsed.data.direction}).`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  const existing = await env.DB.prepare('SELECT id, name FROM categories WHERE id = ?').bind(id).first();
  if (!existing) {
    return jsonResponse({ error: 'Categoria não encontrada.' }, 404, {}, request, env);
  }

  const prodCount = await env.DB.prepare('SELECT COUNT(*) AS cnt FROM products WHERE category_id = ?')
    .bind(id)
    .first();
  if ((prodCount?.cnt || 0) > 0) {
    return jsonResponse(
      { error: 'Não é possível excluir categoria com peças vinculadas. Mova ou exclua as peças antes.' },
      409,
      {},
      request,
      env
    );
  }

  await env.DB.prepare('DELETE FROM categories WHERE id = ?').bind(id).run();

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'CATEGORY_DELETE',
    entityType: 'category',
    entityId: id,
    summary: `Categoria "${existing.name}" excluída.`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}
