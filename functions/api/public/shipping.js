import { checkRateLimit, getIpHash, jsonResponse, recordRateFail } from '../../../server/security.js';
import { ShippingCalcSchema } from '../../../server/schemas.js';
import { calculateCorreiosShipping } from '../../../server/correios.js';

export async function onRequestPost(context) {
  const { request, env } = context;

  const ipHash = await getIpHash(request, env);
  const rateKey = `ship:ip:${ipHash}`;
  const limit = await checkRateLimit(env.DB, rateKey);
  if (limit.blocked) {
    return jsonResponse(
      { error: 'Muitas consultas de frete. Aguarde um instante.', available: false, services: [] },
      429,
      { 'Retry-After': String(limit.retryAfterSec) },
      request,
      env
    );
  }
  await recordRateFail(env.DB, rateKey, 30);

  let body;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Requisição inválida.' }, 400, {}, request, env);
  }

  const parsed = ShippingCalcSchema.safeParse(body);
  if (!parsed.success) {
    return jsonResponse(
      { error: parsed.error.issues[0]?.message || 'Dados de frete inválidos.' },
      400,
      {},
      request,
      env
    );
  }

  const settingsRes = await env.DB.prepare('SELECT key, value FROM store_settings').all();
  const settings = Object.fromEntries(settingsRes.results.map((r) => [r.key, r.value]));
  if (settings.shipping_enabled !== 'true') {
    return jsonResponse(
      { available: false, services: [], message: 'Retirada na loja.' },
      200,
      {},
      request,
      env
    );
  }

  const ids = [...new Set(parsed.data.items.map((it) => it.productId))];
  const placeholders = ids.map(() => '?').join(',');
  const productsRes = await env.DB.prepare(
    `SELECT id, weight_grams, length_cm, width_cm, height_cm, max_qty
     FROM products
     WHERE visible = 1 AND id IN (${placeholders})`
  )
    .bind(...ids)
    .all();

  const productMap = new Map(productsRes.results.map((p) => [p.id, p]));
  if (!productMap.size) {
    return jsonResponse({ error: 'Nenhuma peça válida encontrada.' }, 404, {}, request, env);
  }

  let totalWeight = 0;
  let maxLength = 16;
  let maxWidth = 11;
  let totalHeight = 0;

  for (const item of parsed.data.items) {
    const prod = productMap.get(item.productId);
    if (!prod) continue;
    const qty = Math.min(item.quantity, prod.max_qty);
    totalWeight += prod.weight_grams * qty;
    maxLength = Math.max(maxLength, prod.length_cm);
    maxWidth = Math.max(maxWidth, prod.width_cm);
    totalHeight += prod.height_cm * qty;
  }

  if (totalWeight <= 0) totalWeight = 300;
  if (totalWeight > 30000) {
    return jsonResponse(
      {
        available: false,
        services: [],
        message: 'Peso acima de 30 kg para envio pelos Correios. Combine o envio pelo WhatsApp.'
      },
      200,
      {},
      request,
      env
    );
  }

  const result = await calculateCorreiosShipping(env.DB, {
    originCep: settings.origin_cep || '35931112',
    destCep: parsed.data.cep,
    weightGrams: totalWeight,
    lengthCm: maxLength,
    widthCm: maxWidth,
    heightCm: Math.min(105, Math.max(2, totalHeight))
  });

  return jsonResponse(result, 200, {}, request, env);
}
