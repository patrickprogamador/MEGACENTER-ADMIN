import { jsonResponse } from '../../../server/security.js';

export async function onRequestGet(context) {
  const { request, env } = context;

  const [settingsRes, categoriesRes, productsRes, sizesRes, photosRes] = await Promise.all([
    env.DB.prepare('SELECT key, value FROM store_settings').all(),
    env.DB.prepare('SELECT id, name, slug, sort_order FROM categories ORDER BY sort_order ASC, name ASC').all(),
    env.DB.prepare(
      `SELECT id, category_id, name, slug, description, price_cents, max_qty, sort_order
       FROM products
       WHERE visible = 1
       ORDER BY sort_order ASC, created_at DESC`
    ).all(),
    env.DB.prepare(
      `SELECT ps.product_id, ps.label, ps.in_stock, ps.sort_order
       FROM product_sizes ps
       JOIN products p ON p.id = ps.product_id
       WHERE p.visible = 1 AND ps.enabled = 1
       ORDER BY ps.sort_order ASC`
    ).all(),
    env.DB.prepare(
      `SELECT pp.id, pp.product_id, pp.alt_text, pp.width, pp.height, pp.sort_order
       FROM product_photos pp
       JOIN products p ON p.id = pp.product_id
       WHERE p.visible = 1
       ORDER BY pp.sort_order ASC`
    ).all()
  ]);

  const settings = Object.fromEntries(settingsRes.results.map((r) => [r.key, r.value]));
  const sizesByProduct = new Map();
  for (const s of sizesRes.results) {
    if (!sizesByProduct.has(s.product_id)) sizesByProduct.set(s.product_id, []);
    sizesByProduct.get(s.product_id).push({
      label: s.label,
      inStock: s.in_stock === 1
    });
  }

  const photosByProduct = new Map();
  for (const ph of photosRes.results) {
    if (!photosByProduct.has(ph.product_id)) photosByProduct.set(ph.product_id, []);
    photosByProduct.get(ph.product_id).push({
      id: ph.id,
      alt: ph.alt_text,
      width: ph.width,
      height: ph.height
    });
  }

  const products = productsRes.results.map((p) => ({
    id: p.id,
    categoryId: p.category_id,
    name: p.name,
    slug: p.slug,
    description: p.description,
    priceCents: p.price_cents,
    maxQty: p.max_qty,
    sizes: sizesByProduct.get(p.id) || [],
    photos: photosByProduct.get(p.id) || []
  }));

  const categories = categoriesRes.results
    .map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      products: products.filter((p) => p.categoryId === c.id)
    }))
    .filter((c) => c.products.length > 0);

  return jsonResponse(
    {
      shippingEnabled: settings.shipping_enabled === 'true',
      maxItemQty: Number(settings.max_item_qty || 10),
      categories
    },
    200,
    {
      'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120'
    },
    request,
    env
  );
}
