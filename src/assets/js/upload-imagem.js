// nome e mime derivados sempre de blob.type, nunca do arquivo original

const HARD_MAX_RAW_BYTES = 40 * 1024 * 1024;
const TARGET_MAX_BYTES = 720 * 1024;
const HIGH_RES_MP_THRESHOLD = 24_000_000;
const HIGH_RES_MAX_EDGE = 2400;
const DIMENSION_STEPS = [1600, 1440, 1280, 1120, 960, 800, 720, 640];
const QUALITY_STEPS = [0.82, 0.75, 0.68, 0.60, 0.52, 0.45];
const JPEG_FALLBACK_QUALITY = 0.85;
const ALLOWED_UPLOAD_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png']);
const UNSUPPORTED_MSG =
  'Esse arquivo não é uma imagem que o navegador consegue abrir. Converta para JPG ou PNG e tente de novo.';

function mimeToExtension(mimeType) {
  switch (mimeType) {
    case 'image/webp':
      return 'webp';
    case 'image/jpeg':
      return 'jpg';
    case 'image/png':
      return 'png';
    case 'image/avif':
      return 'avif';
    default:
      return null;
  }
}

async function sniffIsHeic(file) {
  const mime = String(file.type || '').toLowerCase();
  if (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/heics' ||
    mime === 'image/heic-sequence' ||
    mime === 'image/heif-sequence'
  ) {
    return true;
  }

  const slice = new Uint8Array(await file.slice(0, 32).arrayBuffer());
  if (slice.length < 12) return false;

  const ftyp = String.fromCharCode(slice[4], slice[5], slice[6], slice[7]);
  if (ftyp !== 'ftyp') return false;

  const brands = [];
  for (let i = 8; i + 4 <= slice.length; i += 4) {
    if (i === 12) continue;
    brands.push(String.fromCharCode(slice[i], slice[i + 1], slice[i + 2], slice[i + 3]).toLowerCase());
  }
  return brands.some((brand) => ['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand));
}

async function normalizeInputBlob(file) {
  const isHeic = await sniffIsHeic(file);
  if (!isHeic) return file;

  try {
    const mod = await import('heic2any');
    const heic2any = mod.default || mod;
    const converted = await heic2any({ blob: file, toType: 'image/png', quality: 0.95 });
    const outBlob = Array.isArray(converted) ? converted[0] : converted;
    return outBlob && outBlob.size > 0 ? outBlob : file;
  } catch {
    return file;
  }
}

async function decodeViaImgElement(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeBitmapPaths(blob) {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch {
      try {
        return await createImageBitmap(blob);
      } catch {
        // Segue para decodificacao por <img>
      }
    }
  }
  return await decodeViaImgElement(blob);
}

async function decodeWithHighResPrecheck(sourceBlob, originalFile) {
  let drawable;
  let activeBlob = sourceBlob;

  try {
    drawable = await decodeBitmapPaths(sourceBlob);
  } catch {
    if (sourceBlob !== originalFile) {
      activeBlob = originalFile;
      drawable = await decodeBitmapPaths(originalFile);
    } else {
      throw new Error(UNSUPPORTED_MSG);
    }
  }

  let srcWidth = drawable.naturalWidth || drawable.width || 0;
  let srcHeight = drawable.naturalHeight || drawable.height || 0;

  if (!srcWidth || !srcHeight) {
    if (typeof drawable.close === 'function') drawable.close();
    throw new Error(UNSUPPORTED_MSG);
  }

  if (srcWidth * srcHeight > HIGH_RES_MP_THRESHOLD && typeof createImageBitmap === 'function') {
    const scale = HIGH_RES_MAX_EDGE / Math.max(srcWidth, srcHeight);
    const resizeWidth = Math.max(1, Math.round(srcWidth * scale));
    const resizeHeight = Math.max(1, Math.round(srcHeight * scale));
    try {
      const prescaled = await createImageBitmap(activeBlob, {
        imageOrientation: 'from-image',
        resizeWidth,
        resizeHeight,
        resizeQuality: 'high'
      });
      if (typeof drawable.close === 'function') drawable.close();
      drawable = prescaled;
      srcWidth = drawable.width;
      srcHeight = drawable.height;
    } catch {
      try {
        const prescaled = await createImageBitmap(activeBlob, {
          resizeWidth,
          resizeHeight,
          resizeQuality: 'high'
        });
        if (typeof drawable.close === 'function') drawable.close();
        drawable = prescaled;
        srcWidth = drawable.width;
        srcHeight = drawable.height;
      } catch {
        // Mantem drawable original se resizeWidth nao for suportado
      }
    }
  }

  return { drawable, srcWidth, srcHeight };
}

function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve) => {
    if (typeof canvas.toBlob !== 'function') {
      resolve(null);
      return;
    }
    try {
      canvas.toBlob((blob) => resolve(blob || null), mimeType, quality);
    } catch {
      resolve(null);
    }
  });
}

async function encodeWhiteBackedJpeg(drawable, targetWidth, targetHeight) {
  const jpegCanvas = document.createElement('canvas');
  jpegCanvas.width = targetWidth;
  jpegCanvas.height = targetHeight;
  const jpegCtx = jpegCanvas.getContext('2d');
  if (!jpegCtx) return null;

  jpegCtx.fillStyle = '#FFFFFF';
  jpegCtx.fillRect(0, 0, targetWidth, targetHeight);
  jpegCtx.drawImage(drawable, 0, 0, targetWidth, targetHeight);

  const blob = await canvasToBlob(jpegCanvas, 'image/jpeg', JPEG_FALLBACK_QUALITY);
  if (!blob || !blob.size || blob.type !== 'image/jpeg') return null;
  return blob;
}

function buildDimensionCandidates(longest) {
  const list = [];
  for (const edge of DIMENSION_STEPS) {
    const candidate = longest < edge ? longest : edge;
    if (!list.includes(candidate)) list.push(candidate);
  }
  return list.length ? list : [longest];
}

function buildCoherentResult(rawBlob, width, height, qualityUsed) {
  const mime = rawBlob && rawBlob.type ? rawBlob.type : '';
  if (!ALLOWED_UPLOAD_MIMES.has(mime)) return null;

  const ext = mimeToExtension(mime);
  if (!ext) return null;

  const fileName = `foto.${ext}`;
  const typedFile = new File([rawBlob], fileName, { type: mime });
  return {
    blob: typedFile,
    fileName,
    mime,
    ext,
    width,
    height,
    sizeBytes: typedFile.size,
    sizeKb: Number((typedFile.size / 1024).toFixed(1)),
    qualityUsed: Math.round(qualityUsed * 100)
  };
}

/**
 * Converte qualquer imagem que o navegador consiga abrir para WebP ou JPEG
 * derivando sempre o nome e o MIME diretamente de blob.type.
 */
export async function processarImagemParaEnvio(file) {
  if (!file) {
    throw new Error('Selecione uma imagem.');
  }
  if (file.size > HARD_MAX_RAW_BYTES) {
    throw new Error('Arquivo grande demais. O limite máximo é 15 MB.');
  }

  const normalizedBlob = await normalizeInputBlob(file);
  let decoded;
  try {
    decoded = await decodeWithHighResPrecheck(normalizedBlob, file);
  } catch {
    throw new Error(UNSUPPORTED_MSG);
  }

  const { drawable, srcWidth, srcHeight } = decoded;
  const longest = Math.max(srcWidth, srcHeight);
  const candidateEdges = buildDimensionCandidates(longest);
  let smallest = null;

  try {
    for (const maxEdge of candidateEdges) {
      const scale = maxEdge < longest ? maxEdge / longest : 1;
      const targetWidth = Math.max(1, Math.round(srcWidth * scale));
      const targetHeight = Math.max(1, Math.round(srcHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.clearRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(drawable, 0, 0, targetWidth, targetHeight);

      let jpegTriedForEdge = false;
      for (const q of QUALITY_STEPS) {
        let candidateBlob = await canvasToBlob(canvas, 'image/webp', q);
        let qualityUsed = q;

        if (!candidateBlob || candidateBlob.type !== 'image/webp') {
          if (jpegTriedForEdge) continue;
          jpegTriedForEdge = true;
          candidateBlob = await encodeWhiteBackedJpeg(drawable, targetWidth, targetHeight);
          qualityUsed = JPEG_FALLBACK_QUALITY;
        }

        if (!candidateBlob || !ALLOWED_UPLOAD_MIMES.has(candidateBlob.type)) {
          if (jpegTriedForEdge) continue;
          jpegTriedForEdge = true;
          candidateBlob = await encodeWhiteBackedJpeg(drawable, targetWidth, targetHeight);
          qualityUsed = JPEG_FALLBACK_QUALITY;
        }

        const coherent = buildCoherentResult(candidateBlob, targetWidth, targetHeight, qualityUsed);
        if (!coherent) continue;

        if (!smallest || coherent.blob.size < smallest.blob.size) {
          smallest = coherent;
        }
        if (coherent.blob.size <= TARGET_MAX_BYTES) {
          return coherent;
        }
      }
    }
  } finally {
    if (typeof drawable.close === 'function') drawable.close();
  }

  if (smallest) return smallest;
  throw new Error(UNSUPPORTED_MSG);
}
