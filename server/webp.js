/**
 * Valida WebP pelo conteúdo binário (magic bytes RIFF/WEBP),
 * extrai dimensões reais e remove quaisquer chunks EXIF/XMP.
 */
export function inspectAndStripWebp(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < 16) {
    throw new Error('Tipo de arquivo não suportado.');
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const riff = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  const webp = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  if (riff !== 'RIFF' || webp !== 'WEBP') {
    throw new Error('Tipo de arquivo não suportado. Envie uma imagem válida.');
  }

  if (bytes.byteLength > 800 * 1024) {
    throw new Error('Não foi possível reduzir esta foto para menos de 800 KB. Tente outra imagem com menos detalhes.');
  }

  const keptChunks = [];
  let offset = 12;
  let width = 0;
  let height = 0;

  while (offset + 8 <= bytes.byteLength) {
    const fourcc = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = dv.getUint32(offset + 4, true);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkSize;
    if (dataEnd > bytes.byteLength) {
      throw new Error('Arquivo WebP corrompido.');
    }

    const paddedEnd = dataEnd + (chunkSize % 2);
    const payload = bytes.slice(dataStart, dataEnd);

    if (fourcc === 'VP8X' && payload.length >= 10) {
      // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) flags
      payload[0] = payload[0] & ~(0x08 | 0x04);
      width = 1 + (payload[4] | (payload[5] << 8) | (payload[6] << 16));
      height = 1 + (payload[7] | (payload[8] << 8) | (payload[9] << 16));
    } else if (fourcc === 'VP8 ' && payload.length >= 10 && width === 0) {
      if (payload[3] === 0x9d && payload[4] === 0x01 && payload[5] === 0x2a) {
        width = (payload[6] | (payload[7] << 8)) & 0x3fff;
        height = (payload[8] | (payload[9] << 8)) & 0x3fff;
      }
    } else if (fourcc === 'VP8L' && payload.length >= 5 && width === 0) {
      if (payload[0] === 0x2f) {
        const b1 = payload[1];
        const b2 = payload[2];
        const b3 = payload[3];
        const b4 = payload[4];
        width = 1 + (b1 | ((b2 & 0x3f) << 8));
        height = 1 + (((b2 & 0xc0) >> 6) | (b3 << 2) | ((b4 & 0x0f) << 10));
      }
    }

    if (fourcc !== 'EXIF' && fourcc !== 'XMP ') {
      keptChunks.push({ fourcc, payload });
    }

    offset = Math.min(bytes.byteLength, paddedEnd);
  }

  if (width <= 0 || height <= 0 || width > 1600 || height > 1600) {
    throw new Error('Dimensões inválidas da imagem. O lado maior não pode ultrapassar 1600 px.');
  }

  let totalPayloadSize = 4; // 'WEBP'
  for (const ch of keptChunks) {
    totalPayloadSize += 8 + ch.payload.length + (ch.payload.length % 2);
  }

  const clean = new Uint8Array(8 + totalPayloadSize);
  const outDv = new DataView(clean.buffer);
  clean.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  outDv.setUint32(4, totalPayloadSize, true);
  clean.set([0x57, 0x45, 0x42, 0x50], 8); // WEBP

  let cursor = 12;
  for (const ch of keptChunks) {
    for (let i = 0; i < 4; i += 1) {
      clean[cursor + i] = ch.fourcc.charCodeAt(i);
    }
    outDv.setUint32(cursor + 4, ch.payload.length, true);
    clean.set(ch.payload, cursor + 8);
    cursor += 8 + ch.payload.length + (ch.payload.length % 2);
  }

  return { cleanBytes: clean, width, height, sizeBytes: clean.byteLength };
}
