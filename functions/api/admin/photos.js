import { getIpHash, jsonResponse } from '../../../server/security.js';
import { requireSession, writeAudit } from '../../../server/auth.js';
import { inspectAndStripWebp } from '../../../server/webp.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const auth = await requireSession(context, { verifyCsrf: true });
  if (auth.error) return auth.error;

  let form;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: 'Envio de formulário inválido.' }, 400, {}, request, env);
  }

  const productId = String(form.get('productId') || '').trim();
  const altText = String(form.get('altText') || '').trim();
  const file = form.get('file');

  if (!productId) {
    return jsonResponse({ error: 'Selecione a peça da foto.' }, 400, {}, request, env);
  }
  if (!altText || altText.length < 3 || altText.length > 200) {
    return jsonResponse({ error: 'Texto alternativo obrigatório (3 a 200 caracteres).' }, 400, {}, request, env);
  }
  if (!file || typeof file.arrayBuffer !== 'function') {
    return jsonResponse({ error: 'Nenhum arquivo de imagem enviado.' }, 400, {}, request, env);
  }

  if (file.size > 15 * 1024 * 1024) {
    return jsonResponse({ error: 'Arquivo grande demais. O limite máximo é 15 MB.' }, 413, {}, request, env);
  }

  const product = await env.DB.prepare('SELECT id, name FROM products WHERE id = ?')
    .bind(productId)
    .first();
  if (!product) {
    return jsonResponse({ error: 'Peça não encontrada.' }, 404, {}, request, env);
  }

  const rawBuffer = await file.arrayBuffer();
  const rawBytes = new Uint8Array(rawBuffer);

  let stripped;
  try {
    stripped = inspectAndStripWebp(rawBytes);
  } catch (err) {
    return jsonResponse({ error: err.message || 'Tipo de arquivo não suportado.' }, 400, {}, request, env);
  }

  const photoId = crypto.randomUUID();
  const maxOrderRow = await env.DB.prepare(
    'SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM product_photos WHERE product_id = ?'
  )
    .bind(productId)
    .first();
  const sortOrder = (maxOrderRow?.max_order ?? -1) + 1;

  try {
    await env.DB.prepare(
      `INSERT INTO product_photos (id, product_id, alt_text, mime_type, width, height, size_bytes, data, sort_order, created_at)
       VALUES (?, ?, ?, 'image/webp', ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        photoId,
        productId,
        altText,
        stripped.width,
        stripped.height,
        stripped.sizeBytes,
        stripped.cleanBytes,
        sortOrder,
        new Date().toISOString()
      )
      .run();
  } catch {
    return jsonResponse({ error: 'Falha ao gravar no banco de dados.' }, 500, {}, request, env);
  }

  const ipHash = await getIpHash(request, env);
  await writeAudit(env.DB, {
    actorEmail: auth.session.email,
    action: 'PHOTO_UPLOAD',
    entityType: 'photo',
    entityId: photoId,
    summary: `Foto WebP (${Math.round(stripped.sizeBytes / 1024)} KB, ${stripped.width}x${stripped.height}) adicionada em "${product.name}".`,
    ipHash
  });

  return jsonResponse(
    {
      photo: {
        id: photoId,
        productId,
        altText,
        width: stripped.width,
        height: stripped.height,
        sizeBytes: stripped.sizeBytes,
        sizeKb: Number((stripped.sizeBytes / 1024).toFixed(1)),
        sortOrder
      }
    },
    201,
    {},
    request,
    env
  );
}
