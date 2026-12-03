import { z } from 'zod';
import { getIpHash, jsonResponse } from '../../../../server/security.js';
import { requireSession, writeAudit } from '../../../../server/auth.js';

const PatchPhotoSchema = z.object({
  direction: z.enum(['up', 'down']).optional(),
  altText: z.string().trim().min(3).max(200).optional()
});

export async function onRequestGet(context) {
  const { env, params } = context;
  const auth = await requireSession(context);
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  const row = await env.DB.prepare('SELECT mime_type, data FROM product_photos WHERE id = ?').bind(id).first();
  if (!row || !row.data) {
    return new Response('Not found', { status: 404 });
  }
  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': row.mime_type || 'image/webp',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export async function onRequestPatch(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  const existing = await env.DB.prepare('SELECT id, product_id FROM product_photos WHERE id = ?')
    .bind(id)
    .first();
  if (!existing) {
    return jsonResponse({ error: 'Foto não encontrada.' }, 404, {}, request, env);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo inválido.' }, 400, {}, request, env);
  }

  const parsed = PatchPhotoSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse({ error: 'Dados inválidos.' }, 400, {}, request, env);
  }

  if (parsed.data.altText) {
    await env.DB.prepare('UPDATE product_photos SET alt_text = ? WHERE id = ?')
      .bind(parsed.data.altText, id)
      .run();
  }

  if (parsed.data.direction) {
    const siblings = (
      await env.DB.prepare(
        'SELECT id FROM product_photos WHERE product_id = ? ORDER BY sort_order ASC'
      )
        .bind(existing.product_id)
        .all()
    ).results;
    const idx = siblings.findIndex((ph) => ph.id === id);
    const targetIdx = parsed.data.direction === 'up' ? idx - 1 : idx + 1;
    if (idx !== -1 && targetIdx >= 0 && targetIdx < siblings.length) {
      const reordered = [...siblings];
      const [moved] = reordered.splice(idx, 1);
      reordered.splice(targetIdx, 0, moved);
      await env.DB.batch(
        reordered.map((ph, i) =>
          env.DB.prepare('UPDATE product_photos SET sort_order = ? WHERE id = ?').bind(i, ph.id)
        )
      );
    }
  }

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PHOTO_UPDATE',
    entityType: 'photo',
    entityId: id,
    summary: 'Foto atualizada ou reordenada.',
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}

export async function onRequestDelete(context) {
  const { request, env, params } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  const id = String(params.id || '');
  const existing = await env.DB.prepare('SELECT id FROM product_photos WHERE id = ?').bind(id).first();
  if (!existing) {
    return jsonResponse({ error: 'Foto não encontrada.' }, 404, {}, request, env);
  }

  await env.DB.prepare('DELETE FROM product_photos WHERE id = ?').bind(id).run();

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PHOTO_DELETE',
    entityType: 'photo',
    entityId: id,
    summary: 'Foto excluída.',
    ipHash
  });

  return jsonResponse({ ok: true }, 200, {}, request, env);
}
