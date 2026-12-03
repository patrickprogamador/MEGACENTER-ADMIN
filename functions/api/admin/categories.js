import { getIpHash, jsonResponse, slugify } from '../../../server/security.js';
import { requireSession, writeAudit } from '../../../server/auth.js';
import { CategorySchema } from '../../../server/schemas.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireSession(context);
  if (auth.error) return auth.error;

  const res = await env.DB.prepare(
    `SELECT c.id, c.name, c.slug, c.sort_order, COUNT(p.id) AS product_count
     FROM categories c
     LEFT JOIN products p ON p.category_id = c.id
     GROUP BY c.id
     ORDER BY c.sort_order ASC, c.name ASC`
  ).all();

  return jsonResponse({ categories: res.results }, 200, {}, request, env);
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Corpo inválido.' }, 400, {}, request, env);
  }

  const parsed = CategorySchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message || 'Nome inválido.' },
      400,
      {},
      request,
      env
    );
  }

  const id = crypto.randomUUID();
  const baseSlug = slugify(parsed.data.name);
  const existingSlug = await env.DB.prepare('SELECT id FROM categories WHERE slug = ?')
    .bind(baseSlug)
    .first();
  const slug = existingSlug ? `${baseSlug}-${id.slice(0, 6)}` : baseSlug;

  const maxOrderRow = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM categories').first();
  const sortOrder = (maxOrderRow?.max_order ?? -1) + 1;
  const nowIso = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO categories (id, name, slug, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
    .bind(id, parsed.data.name, slug, sortOrder, nowIso, nowIso)
    .run();

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'CATEGORY_CREATE',
    entityType: 'category',
    entityId: id,
    summary: `Categoria "${parsed.data.name}" criada.`,
    ipHash
  });

  return jsonResponse(
    { category: { id, name: parsed.data.name, slug, sort_order: sortOrder, product_count: 0 } },
    201,
    {},
    request,
    env
  );
}
