import { z } from 'zod';
import { getIpHash, jsonResponse, slugify } from '../../../../server/security.js';
import { requireSession, writeAudit } from '../../../../server/auth.js';
import { ProductSchema, ReorderSchema } from '../../../../server/schemas.js';

const ToggleVisibleSchema = z.object({
  visible: z.boolean()
});

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  const existing = await env.DB.prepare('SELECT id, name, category_id FROM products WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Peça não encontrada.' }, 404, {}, request, env);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo inválido.' }, 400, {}, request, env);
  }

  // Allow compact visibility-only toggle
  if (Object.keys(body || {}).length === 1 && typeof body.visible === 'boolean') {
    const toggle = ToggleVisibleSchema.parse(body);
    await env.DB.prepare('UPDATE products SET visible = ?, updated_at = ? WHERE id = ?')
      .bind(toggle.visible ? 1 : 0, new Date().toISOString(), id)
      .run();

    const ipHash = await getIpHash(request, env);
    await writeAudit(env.DB, {
      actorEmail: auth.session.email,
      action: toggle.visible ? 'PRODUCT_SHOW' : 'PRODUCT_HIDE',
      entityType: 'product',
      entityId: id,
      summary: `Peça "${existing.name}" ${toggle.visible ? 'exibida' : 'ocultada'} no catálogo.`,
      ipHash
    });
    return jsonResponse({ ok: true }, 200, {}, request, env);
  }

  const parsed = ProductSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: parsed.error.issues[0]?.message || 'Dados inválidos.' }, 400, {}, request, env);
  }

  const data = parsed.data;
  const cat = await env.DB.prepare('SELECT id FROM categories WHERE id = ?').bind(data.categoryId).first();
  if (!cat) {
    return jsonResponse({ error: 'Categoria não encontrada.' }, 404, {}, request, env);
  }

  const baseSlug = slugify(data.name);
  const conflict = await env.DB.prepare('SELECT id FROM products WHERE slug = ? AND id != ?')
    .bind(baseSlug, id)
    .first();
  const slug = conflict ? `${baseSlug}-${id.slice(0, 6)}` : baseSlug;
  const nowIso = new Date().toISOString();

  const stmts = [
    env.DB.prepare(
      `UPDATE products
       SET category_id = ?, name = ?, slug = ?, description = ?, price_cents = ?,
           weight_grams = ?, length_cm = ?, width_cm = ?, height_cm = ?, max_qty = ?,
           visible = ?, updated_at = ?
       WHERE id = ?`
    ).bind(
      data.categoryId,
      data.name,
      slug,
      data.description,
      data.priceCents,
      data.weightGrams,
      data.lengthCm,
      data.widthCm,
      data.heightCm,
      data.maxQty,
      data.visible ? 1 : 0,
      nowIso,
      id
    ),
    env.DB.prepare('DELETE FROM product_sizes WHERE product_id = ?').bind(id)
  ];

  data.sizes.forEach((sz, idx) => {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO product_sizes (id, product_id, label, enabled, in_stock, sort_order)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).bind(crypto.randomUUID(), id, sz.label, sz.enabled ? 1 : 0, sz.inStock ? 1 : 0, idx)
    );
  });

  await env.DB.batch(stmts);

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PRODUCT_UPDATE',
    entityType: 'product',
    entityId: id,
    summary: `Peça "${data.name}" atualizada.`,
    ipHash
  });

  return jsonResponse({ ok: true, slug }, 200, {}, request, env);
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

  const current = await env.DB.prepare('SELECT id, category_id, name FROM products WHERE id = ?')
    .bind(id)
    .first();
  if (!current) {
    return jsonResponse({ error: 'Peça não encontrada.' }, 404, {}, request, env);
  }

  // Reorder ONLY within the same category
  const siblings = (
    await env.DB.prepare(
      'SELECT id FROM products WHERE category_id = ? ORDER BY sort_order ASC, created_at DESC'
    )
      .bind(current.category_id)
      .all()
  ).results;

  const idx = siblings.findIndex((p) => p.id === id);
  const targetIdx = parsed.data.direction === 'up' ? idx - 1 : idx + 1;
  if (idx === -1 || targetIdx < 0 || targetIdx >= siblings.length) {
    return jsonResponse({ ok: true }, 200, {}, request, env);
  }

  const reordered = [...siblings];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(targetIdx, 0, moved);

  await env.DB.batch(
    reordered.map((p, i) => env.DB.prepare('UPDATE products SET sort_order = ? WHERE id = ?').bind(i, p.id))
  );

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PRODUCT_REORDER',
    entityType: 'product',
    entityId: id,
    summary: `Ordem da peça "${current.name}" movida (${parsed.data.direction}) dentro da categoria.`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  const existing = await env.DB.prepare('SELECT id, name FROM products WHERE id = ?').bind(id).first();
  if (!existing) {
    return jsonResponse({ error: 'Peça não encontrada.' }, 404, {}, request, env);
  }

  await env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id).run();

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PRODUCT_DELETE',
    entityType: 'product',
    entityId: id,
    summary: `Peça "${existing.name}" excluída.`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}
