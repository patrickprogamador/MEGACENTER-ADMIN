export async function onRequestGet(context) {
  const { params, env } = context;
  const id = String(params.id || '').trim();
  if (!id || id.length > 64) {
    return new Response('Not found', { status: 404 });
  }

  const row = await env.DB.prepare(
    `SELECT pp.mime_type, pp.data
     FROM product_photos pp
     JOIN products p ON p.id = pp.product_id
     WHERE pp.id = ? AND p.visible = 1`
  )
    .bind(id)
    .first();

  if (!row || !row.data) {
    return new Response('Not found', { status: 404 });
  }

  const bytes = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data);
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': row.mime_type || 'image/webp',
      'Cache-Control': 'public, max-age=3600, s-maxage=86400',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
