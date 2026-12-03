const MAX_RAW_BYTES = 15 * 1024 * 1024;
const TARGET_MAX_BYTES = 720 * 1024; // Folga segura abaixo de 800 KB e limite do D1
const MAX_DIMENSION = 1600;
const QUALITY_STEPS = [0.82, 0.75, 0.68, 0.60];

async function sniffIsHeic(file) {
  const slice = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (slice.length < 12) return false;
  const ftyp = String.fromCharCode(slice[4], slice[5], slice[6], slice[7]);
  const brand = String.fromCharCode(slice[8], slice[9], slice[10], slice[11]).toLowerCase();
  if (ftyp !== 'ftyp') return false;
  return ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand);
}

async function decodeToDrawable(file) {
  let sourceBlob = file;
  const isHeic = await sniffIsHeic(file);
  if (isHeic) {
    try {
      const mod = await import('heic2any');
      const heic2any = mod.default || mod;
      const converted = await heic2any({ blob: file, toType: 'image/png', quality: 0.95 });
      sourceBlob = Array.isArray(converted) ? converted[0] : converted;
    } catch {
      // Fallback: Safari iOS decodes HEIC natively via createImageBitmap
      sourceBlob = file;
    }
  }

  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(sourceBlob, { imageOrientation: 'from-image' });
    } catch {
      return await createImageBitmap(sourceBlob);
    }
  }

  return await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(sourceBlob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Tipo de arquivo não suportado.'));
    };
    img.src = url;
  });
}

function canvasToWebpBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) reject(new Error('Falha ao converter imagem para WebP.'));
        else resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

export async function processImageToWebp(file) {
  if (!file) {
    throw new Error('Selecione uma imagem.');
  }
  if (file.size > MAX_RAW_BYTES) {
    throw new Error('Arquivo grande demais. O limite máximo é 15 MB.');
  }

  const drawable = await decodeToDrawable(file);
  const srcWidth = drawable.width;
  const srcHeight = drawable.height;

  if (!srcWidth || !srcHeight) {
    throw new Error('Tipo de arquivo não suportado.');
  }

  let targetWidth = srcWidth;
  let targetHeight = srcHeight;
  const longest = Math.max(srcWidth, srcHeight);
  if (longest > MAX_DIMENSION) {
    const scale = MAX_DIMENSION / longest;
    targetWidth = Math.max(1, Math.round(srcWidth * scale));
    targetHeight = Math.max(1, Math.round(srcHeight * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Navegador sem suporte a conversão de imagem.');
  }
  ctx.drawImage(drawable, 0, 0, targetWidth, targetHeight);
  if (typeof drawable.close === 'function') drawable.close();

  for (const q of QUALITY_STEPS) {
    const blob = await canvasToWebpBlob(canvas, q);
    if (blob.size <= TARGET_MAX_BYTES) {
      return {
        blob,
        width: targetWidth,
        height: targetHeight,
        sizeKb: Number((blob.size / 1024).toFixed(1)),
        qualityUsed: Math.round(q * 100)
      };
    }
  }

  throw new Error('Não foi possível reduzir esta foto. Tente outra imagem com menos detalhes.');
}
