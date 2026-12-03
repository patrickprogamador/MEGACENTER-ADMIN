import { getIpHash, jsonResponse, slugify } from '../../../server/security.js';
import { requireSession, writeAudit } from '../../../server/auth.js';
import { ProductSchema } from '../../../server/schemas.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireSession(context);
  if (auth.error) return auth.error;

  const [categoriesRes, productsRes, sizesRes, photosRes] = await Promise.all([
    env.DB.prepare('SELECT id, name, slug, sort_order FROM categories ORDER BY sort_order ASC, name ASC').all(),
    env.DB.prepare(
      `SELECT id, category_id, name, slug, description, price_cents, weight_grams,
              length_cm, width_cm, height_cm, max_qty, visible, sort_order, created_at, updated_at
       FROM products
       ORDER BY sort_order ASC, created_at DESC`
    ).all(),
    env.DB.prepare('SELECT id, product_id, label, enabled, in_stock, sort_order FROM product_sizes ORDER BY sort_order ASC').all(),
    env.DB.prepare(
      'SELECT id, product_id, alt_text, width, height, size_bytes, sort_order FROM product_photos ORDER BY sort_order ASC'
    ).all()
  ]);

  const sizesByProd = new Map();
  for (const s of sizesRes.results) {
    if (!sizesByProd.has(s.product_id)) sizesByProd.set(s.product_id, []);
    sizesByProd.get(s.product_id).push({
      id: s.id,
      label: s.label,
      enabled: s.enabled === 1,
      inStock: s.in_stock === 1
    });
  }

  const photosByProd = new Map();
  for (const ph of photosRes.results) {
    if (!photosByProd.has(ph.product_id)) photosByProd.set(ph.product_id, []);
    photosByProd.get(ph.product_id).push({
      id: ph.id,
      altText: ph.alt_text,
      width: ph.width,
      height: ph.height,
      sizeBytes: ph.size_bytes,
      sortOrder: ph.sort_order
    });
  }

  const products = productsRes.results.map((p) => ({
    id: p.id,
    categoryId: p.category_id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    priceCents: p.price_cents,
    weightGrams: p.weight_grams,
    lengthCm: p.length_cm,
    widthCm: p.width_cm,
    heightCm: p.height_cm,
    maxQty: p.max_qty,
    visible: p.visible === 1,
    sortOrder: p.sort_order,
    sizes: sizesByProd.get(p.id) || [],
    photos: photosByProd.get(p.id) || []
  }));

  return jsonResponse(
    {
      categories: categoriesRes.results,
      products
    },
    200,
    {},
    request,
    env
  );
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

  const parsed = ProductSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message || 'Dados inválidos.' },
      400,
      {},
      request,
      env
    );
  }

  const data = parsed.data;
  const category = await env.DB.prepare('SELECT id FROM categories WHERE id = ?')
    .bind(data.categoryId)
    .first();
  if (!category) {
    return jsonResponse({ error: 'Categoria selecionada não existe.' }, 404, {}, request, env);
  }

  const id = crypto.randomUUID();
  const baseSlug = slugify(data.name);
  const slugConflict = await env.DB.prepare('SELECT id FROM products WHERE slug = ?').bind(baseSlug).first();
  const slug = slugConflict ? `${baseSlug}-${id.slice(0, 6)}` : baseSlug;

  const maxOrderRow = await env.DB.prepare(
    'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM products WHERE category_id = ?'
  )
    .bind(data.categoryId)
    .first();
  const sortOrder = (maxOrderRow?.max_order ?? -1) + 1;
  const nowIso = new Date().toISOString();

  const stmts = [
    env.DB.prepare(
      `INSERT INTO products (
         id, category_id, name, slug, description, price_cents,
         weight_grams, length_cm, width_cm, height_cm, max_qty,
         visible, sort_order, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      id,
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
      sortOrder,
      nowIso,
      nowIso
    )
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
    action: 'PRODUCT_CREATE',
    entityType: 'product',
    entityId: id,
    summary: `Peça "${data.name}" criada.`,
    ipHash
  });

  return jsonResponse({ id, slug }, 201, {}, request, env);
}
