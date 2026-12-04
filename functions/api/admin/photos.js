import { getIpHash, jsonResponse } from '../../../server/security.js';
import { requireSession, writeAudit } from '../../../server/auth.js';
import { inspectAndStripWebp } from '../../../server/webp.js';

const MAX_STORED_BYTES = 800 * 1024;
const MAX_DIMENSION = 1600;

function formatBytesHex(bytes, maxLen = 12) {
  const limit = Math.min(bytes.byteLength, maxLen);
  const parts = [];
  for (let i = 0; i < limit; i += 1) {
    parts.push(bytes[i].toString(16).toUpperCase().padStart(2, '0'));
  }
  return parts.join(' ');
}

function parsePngDimensions(bytes) {
  if (bytes.byteLength < 24) return { width: 1, height: 1 };
  const chunkType = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunkType !== 'IHDR') return { width: 1, height: 1 };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: Math.max(1, dv.getUint32(16, false)),
    height: Math.max(1, dv.getUint32(20, false))
  };
}

function parseJpegDimensions(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = 2;
  while (pos + 4 < bytes.byteLength) {
    if (bytes[pos] !== 0xff) break;
    while (pos < bytes.byteLength && bytes[pos] === 0xff) pos += 1;
    if (pos >= bytes.byteLength) break;
    const marker = bytes[pos];
    pos += 1;
    if (marker === 0xd9 || marker === 0xda) break; // EOI or SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (pos + 2 > bytes.byteLength) break;
    const segLen = dv.getUint16(pos, false);
    if (segLen < 2 || pos + segLen > bytes.byteLength) break;
    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf);
    if (isSof && pos + 7 <= bytes.byteLength) {
      const height = dv.getUint16(pos + 3, false);
      const width = dv.getUint16(pos + 5, false);
      if (width > 0 && height > 0) return { width, height };
    }
    pos += segLen;
  }
  return { width: 1, height: 1 };
}

function parseGifDimensions(bytes) {
  if (bytes.byteLength < 10) return { width: 1, height: 1 };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return {
    width: Math.max(1, dv.getUint16(6, true)),
    height: Math.max(1, dv.getUint16(8, true))
  };
}

function parseIsoBmffBrand(bytes) {
  if (bytes.byteLength < 12) return null;
  const box = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  if (box !== 'ftyp') return null;

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ftypSize = Math.min(bytes.byteLength, dv.getUint32(0, false));
  const brands = [];
  for (let i = 8; i + 4 <= ftypSize; i += 4) {
    if (i === 12) continue;
    brands.push(String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]).toLowerCase());
  }
  if (brands.some((b) => b === 'avif' || b === 'avis')) {
    return { mime: 'image/avif', ext: 'avif' };
  }
  if (brands.some((b) => ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(b))) {
    return { mime: 'image/heic', ext: 'heic' };
  }
  return null;
}

function inspectImageByBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 8) {
    return { ok: false, detectado: 'desconhecido', bytesIniciais: formatBytesHex(bytes || new Uint8Array(0)) };
  }

  // WebP: RIFF....WEBP (usa sanitizador existente para remover EXIF/XMP)
  if (
    bytes.byteLength >= 16 &&
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WEBP'
  ) {
    const stripped = inspectAndStripWebp(bytes);
    return { ok: true, mime: 'image/webp', ext: 'webp', ...stripped };
  }

  // PNG: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    const { width, height } = parsePngDimensions(bytes);
    return { ok: true, mime: 'image/png', ext: 'png', cleanBytes: bytes, width, height, sizeBytes: bytes.byteLength };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    const { width, height } = parseJpegDimensions(bytes);
    return { ok: true, mime: 'image/jpeg', ext: 'jpg', cleanBytes: bytes, width, height, sizeBytes: bytes.byteLength };
  }

  // GIF: GIF8
  if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    const { width, height } = parseGifDimensions(bytes);
    return { ok: true, mime: 'image/gif', ext: 'gif', cleanBytes: bytes, width, height, sizeBytes: bytes.byteLength };
  }

  // AVIF / HEIC: ftyp + marca
  const bmff = parseIsoBmffBrand(bytes);
  if (bmff) {
    return { ok: true, mime: bmff.mime, ext: bmff.ext, cleanBytes: bytes, width: 1, height: 1, sizeBytes: bytes.byteLength };
  }

  return { ok: false, detectado: 'desconhecido', bytesIniciais: formatBytesHex(bytes) };
}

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

  let inspected;
  try {
    inspected = inspectImageByBytes(rawBytes);
  } catch (err) {
    if (String(err.message || '').includes('800 KB')) {
      return jsonResponse({ error: err.message }, 413, {}, request, env);
    }
    return jsonResponse(
      {
        error: 'formato_nao_suportado',
        detectado: 'desconhecido',
        bytesIniciais: formatBytesHex(rawBytes),
        detalhe: err.message
      },
      400,
      {},
      request,
      env
    );
  }

  if (!inspected.ok) {
    return jsonResponse(
      {
        error: 'formato_nao_suportado',
        detectado: inspected.detectado,
        bytesIniciais: inspected.bytesIniciais
      },
      400,
      {},
      request,
      env
    );
  }

  if (inspected.sizeBytes > MAX_STORED_BYTES) {
    return jsonResponse(
      { error: 'Arquivo excede o limite de 800 KB após conversão.' },
      413,
      {},
      request,
      env
    );
  }

  if (inspected.width > MAX_DIMENSION || inspected.height > MAX_DIMENSION) {
    return jsonResponse(
      { error: 'Dimensões inválidas da imagem. O lado maior não pode ultrapassar 1600 px.' },
      400,
      {},
      request,
      env
    );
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
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        photoId,
        productId,
        altText,
        inspected.mime,
        inspected.width,
        inspected.height,
        inspected.sizeBytes,
        inspected.cleanBytes,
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
    summary: `Foto ${inspected.ext.toUpperCase()} (${Math.round(inspected.sizeBytes / 1024)} KB, ${inspected.width}x${inspected.height}) adicionada em "${product.name}".`,
    ipHash
  });

  return jsonResponse(
    {
      photo: {
        id: photoId,
        productId,
        altText,
        mimeType: inspected.mime,
        ext: inspected.ext,
        width: inspected.width,
        height: inspected.height,
        sizeBytes: inspected.sizeBytes,
        sizeKb: Number((inspected.sizeBytes / 1024).toFixed(1)),
        sortOrder
      }
    },
    201,
    {},
    request,
    env
  );
}
