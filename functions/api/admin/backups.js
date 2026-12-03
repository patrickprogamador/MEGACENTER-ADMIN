import { jsonResponse, toBase64 } from '../../../server/security.js';
import { requireSession } from '../../../server/auth.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  const auth = await requireSession(context);
  if (auth.error) return auth.error;

  const [settingsRes, categoriesRes, productsRes, sizesRes, photosRes] = await Promise.all([
    env.DB.prepare('SELECT key, value FROM store_settings').all(),
    env.DB.prepare('SELECT id, name, slug, sort_order FROM categories ORDER BY sort_order ASC').all(),
    env.DB.prepare(
      `SELECT id, category_id, name, slug, description, price_cents, weight_grams,
              length_cm, width_cm, height_cm, max_qty, visible, sort_order
       FROM products ORDER BY sort_order ASC`
    ).all(),
    env.DB.prepare('SELECT id, product_id, label, enabled, in_stock, sort_order FROM product_sizes').all(),
    env.DB.prepare(
      'SELECT id, product_id, alt_text, mime_type, width, height, size_bytes, data, sort_order FROM product_photos'
    ).all()
  ]);

  const photos = photosRes.results.map((ph) => {
    const bytes = ph.data instanceof ArrayBuffer ? new Uint8Array(ph.data) : new Uint8Array(ph.data);
    return {
      id: ph.id,
      product_id: ph.product_id,
      alt_text: ph.alt_text,
      mime_type: ph.mime_type,
      width: ph.width,
      height: ph.height,
      size_bytes: ph.size_bytes,
      data_base64: toBase64(bytes),
      sort_order: ph.sort_order
    };
  });

  return jsonResponse(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings: settingsRes.results,
      categories: categoriesRes.results,
      products: productsRes.results,
      sizes: sizesRes.results,
      photos
    },
    200,
    {
      'Content-Disposition': 'attachment; filename="megacenter-backup.json"'
    },
    request,
    env
  );
}
