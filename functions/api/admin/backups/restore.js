import { fromBase64, getIpHash, jsonResponse } from '../../../../server/security.js';
import { requireSession, writeAudit } from '../../../../server/auth.js';
import { BackupRestoreSchema } from '../../../../server/schemas.js';
import { inspectAndStripWebp } from '../../../../server/webp.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Arquivo de backup inválido.' }, 400, {}, request, env);
  }

  const parsed = BackupRestoreSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      { error: 'Estrutura de backup inválida: ' + (parsed.error.issues[0]?.message || '') },
      400,
      {},
      request,
      env
    );
  }

  const data = parsed.data;
  const nowIso = new Date().toISOString();

  const decodedPhotos = [];
  try {
    for (const ph of data.photos) {
      const raw = fromBase64(ph.data_base64);
      const stripped = inspectAndStripWebp(raw);
      decodedPhotos.push({ ...ph, cleanBytes: stripped.cleanBytes });
    }
  } catch (err) {
    return jsonResponse({ error: 'Foto inválida no backup: ' + err.message }, 400, {}, request, env);
  }

  const stmts = [
    env.DB.prepare('DELETE FROM product_photos'),
    env.DB.prepare('DELETE FROM product_sizes'),
    env.DB.prepare('DELETE FROM products'),
    env.DB.prepare('DELETE FROM categories'),
    env.DB.prepare('DELETE FROM store_settings')
  ];

  for (const s of data.settings) {
    stmts.push(
      env.DB.prepare('INSERT INTO store_settings (key, value, updated_at) VALUES (?, ?, ?)').bind(
        s.key,
        s.value,
        nowIso
      )
    );
  }

  for (const c of data.categories) {
    stmts.push(
      env.DB.prepare(
        'INSERT INTO categories (id, name, slug, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(c.id, c.name, c.slug, c.sort_order, nowIso, nowIso)
    );
  }

  for (const p of data.products) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO products (
           id, category_id, name, slug, description, price_cents,
           weight_grams, length_cm, width_cm, height_cm, max_qty,
           visible, sort_order, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        p.id,
        p.category_id,
        p.name,
        p.slug,
        p.description,
        p.price_cents,
        p.weight_grams,
        p.length_cm,
        p.width_cm,
        p.height_cm,
        p.max_qty,
        p.visible,
        p.sort_order,
        nowIso,
        nowIso
      )
    );
  }

  for (const sz of data.sizes) {
    stmts.push(
      env.DB.prepare(
        'INSERT INTO product_sizes (id, product_id, label, enabled, in_stock, sort_order) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(sz.id, sz.product_id, sz.label, sz.enabled, sz.in_stock, sz.sort_order)
    );
  }

  for (const ph of decodedPhotos) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO product_photos (id, product_id, alt_text, mime_type, width, height, size_bytes, data, sort_order, created_at)
         VALUES (?, ?, ?, 'image/webp', ?, ?, ?, ?, ?, ?)`
      ).bind(
        ph.id,
        ph.product_id,
        ph.alt_text,
        ph.width,
        ph.height,
        ph.cleanBytes.byteLength,
        ph.cleanBytes,
        ph.sort_order,
        nowIso
      )
    );
  }

  await env.DB.batch(stmts);

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'BACKUP_RESTORE',
    entityType: 'backup',
    entityId: 'full',
    summary: `Backup restaurado (${data.categories.length} categorias, ${data.products.length} peças, ${decodedPhotos.length} fotos).`,
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}
