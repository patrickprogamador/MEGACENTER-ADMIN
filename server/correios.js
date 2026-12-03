const CORREIOS_ENDPOINT = 'http://ws.correios.com.br/calculador/CalcPrecoPrazo.aspx';

function extractTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  return m ? m[1].trim() : '';
}

function parseBrCurrency(str) {
  const clean = String(str || '').replace(/\./g, '').replace(',', '.').trim();
  const num = Number(clean);
  return Number.isFinite(num) && num > 0 ? Math.round(num * 100) : 0;
}

function parseCorreiosXml(xmlText) {
  const blocks = xmlText.match(/<cServico>[\s\S]*?<\/cServico>/gi) || [];
  const names = { '04510': 'PAC', '04014': 'SEDEX' };
  const services = [];

  for (const block of blocks) {
    const code = extractTag(block, 'Codigo');
    const errorCode = extractTag(block, 'Erro');
    const priceCents = parseBrCurrency(extractTag(block, 'Valor'));
    const days = Number.parseInt(extractTag(block, 'PrazoEntrega'), 10);

    if ((errorCode === '0' || errorCode === '') && priceCents > 0 && Number.isFinite(days) && days > 0) {
      services.push({
        code,
        name: names[code] || code,
        priceCents,
        days
      });
    }
  }
  return services;
}

async function fetchCorreiosWithRetry(url) {
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        signal: AbortSignal.timeout(4500),
        headers: { Accept: 'application/xml, text/xml' }
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const text = await res.text();
      if (!text.includes('<cServico>')) {
        throw new Error('Resposta XML inválida');
      }
      return text;
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Correios indisponível');
}

export async function calculateCorreiosShipping(db, { originCep, destCep, weightGrams, lengthCm, widthCm, heightCm }) {
  const cleanOrigin = originCep.replace(/\D/g, '');
  const cleanDest = destCep.replace(/\D/g, '');

  const weightKg = Math.min(30, Math.max(0.3, weightGrams / 1000));
  const comp = Math.min(105, Math.max(16, lengthCm));
  const larg = Math.min(105, Math.max(11, widthCm));
  const alt = Math.min(105, Math.max(2, heightCm));

  const cacheKey = `${cleanOrigin}:${cleanDest}:${weightKg.toFixed(2)}:${comp}x${larg}x${alt}`;
  const nowSec = Math.floor(Date.now() / 1000);

  const cached = await db
    .prepare('SELECT response_json, expires_at FROM shipping_cache WHERE cache_key = ?')
    .bind(cacheKey)
    .first();

  if (cached && cached.expires_at > nowSec) {
    return JSON.parse(cached.response_json);
  }

  const params = new URLSearchParams({
    nCdEmpresa: '',
    sDsSenha: '',
    nCdServico: '04510,04014',
    sCepOrigem: cleanOrigin,
    sCepDestino: cleanDest,
    nVlPeso: weightKg.toFixed(2),
    nCdFormato: '1',
    nVlComprimento: String(comp),
    nVlAltura: String(alt),
    nVlLargura: String(larg),
    nVlDiametro: '0',
    sCdMaoPropria: 'N',
    nVlValorDeclarado: '0',
    sCdAvisoRecebimento: 'N',
    StrRetorno: 'xml',
    nIndicaCalculo: '3'
  });

  try {
    const xml = await fetchCorreiosWithRetry(`${CORREIOS_ENDPOINT}?${params.toString()}`);
    const services = parseCorreiosXml(xml);
    if (!services.length) {
      return {
        available: false,
        services: [],
        message: 'Frete indisponível para este CEP pelos Correios no momento. Fale no WhatsApp para combinar.'
      };
    }

    const payload = { available: true, services };
    await db
      .prepare(
        `INSERT INTO shipping_cache (cache_key, response_json, expires_at)
         VALUES (?, ?, ?)
         ON CONFLICT(cache_key) DO UPDATE SET response_json = excluded.response_json, expires_at = excluded.expires_at`
      )
      .bind(cacheKey, JSON.stringify(payload), nowSec + 1800)
      .run();

    return payload;
  } catch {
    return {
      available: false,
      services: [],
      message: 'Serviço dos Correios indisponível no momento. Consulte o frete diretamente pelo WhatsApp.'
    };
  }
}
