// Identifies a file's real image type from its bytes and reads its "date taken".
// Only small slices of each file are read, so scanning thousands of photos stays fast.
(function (root) {
  'use strict';

  const HEAD_SIZE = 128 * 1024;
  const PNG_TAIL_SIZE = 256 * 1024;

  async function bytesAt(file, offset, length, head) {
    if (offset + length <= head.byteLength) {
      return new DataView(head.buffer, head.byteOffset + offset, length);
    }
    const buf = await file.slice(offset, offset + length).arrayBuffer();
    if (buf.byteLength < length) throw new RangeError('Unexpected end of file');
    return new DataView(buf);
  }

  function ascii(view, offset, length) {
    let s = '';
    for (let i = 0; i < length; i++) s += String.fromCharCode(view.getUint8(offset + i));
    return s;
  }

  function sniffType(head) {
    if (head.byteLength >= 3 && head.getUint8(0) === 0xff && head.getUint8(1) === 0xd8 && head.getUint8(2) === 0xff) {
      return 'jpeg';
    }
    if (head.byteLength >= 8 && head.getUint32(0) === 0x89504e47 && head.getUint32(4) === 0x0d0a1a0a) {
      return 'png';
    }
    if (head.byteLength >= 12 && ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WEBP') {
      return 'webp';
    }
    return null;
  }

  // "2025:02:14 16:30:05" -> local-time milliseconds, or null when blank/invalid.
  function parseExifDate(text) {
    const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(text || '');
    if (!m) return null;
    const [y, mo, d, h, mi, s] = m.slice(1).map(Number);
    if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const ms = new Date(y, mo - 1, d, h, mi, s).getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  // Returns the best date in a TIFF-structured EXIF block, or null.
  function parseTiffDate(view) {
    const order = ascii(view, 0, 2);
    if (order !== 'II' && order !== 'MM') return null;
    const little = order === 'II';
    if (view.getUint16(2, little) !== 42) return null;

    const readIfd = (offset) => {
      const tags = new Map();
      const count = view.getUint16(offset, little);
      for (let i = 0; i < count; i++) {
        const entry = offset + 2 + i * 12;
        tags.set(view.getUint16(entry, little), entry);
      }
      return tags;
    };
    const readAscii = (tags, tag) => {
      const entry = tags.get(tag);
      if (entry === undefined) return null;
      const length = view.getUint32(entry + 4, little);
      if (length <= 4) return null; // A date never fits inline.
      return ascii(view, view.getUint32(entry + 8, little), Math.min(length, 32));
    };

    const ifd0 = readIfd(view.getUint32(4, little));
    let original = null;
    let digitized = null;
    const exifPointer = ifd0.get(0x8769);
    if (exifPointer !== undefined) {
      const exifIfd = readIfd(view.getUint32(exifPointer + 8, little));
      original = parseExifDate(readAscii(exifIfd, 0x9003));
      digitized = parseExifDate(readAscii(exifIfd, 0x9004));
    }
    return original ?? digitized ?? parseExifDate(readAscii(ifd0, 0x0132));
  }

  function stripExifPrefix(view) {
    if (view.byteLength >= 6 && ascii(view, 0, 4) === 'Exif') {
      return new DataView(view.buffer, view.byteOffset + 6, view.byteLength - 6);
    }
    return view;
  }

  async function jpegDate(file, head) {
    let pos = 2;
    while (pos + 4 <= file.size) {
      const seg = await bytesAt(file, pos, 4, head);
      if (seg.getUint8(0) !== 0xff) return null;
      const marker = seg.getUint8(1);
      if (marker === 0xff) { pos += 1; continue; } // Padding byte.
      if (marker === 0xda || marker === 0xd9) return null; // Image data reached.
      const length = seg.getUint16(2);
      if (marker === 0xe1 && length > 8) {
        const payload = await bytesAt(file, pos + 4, length - 2, head);
        if (ascii(payload, 0, 4) === 'Exif') return parseTiffDate(stripExifPrefix(payload));
      }
      pos += 2 + length;
    }
    return null;
  }

  async function pngDate(file, head) {
    let pos = 8;
    while (pos + 8 <= file.size) {
      const chunk = await bytesAt(file, pos, 8, head);
      const length = chunk.getUint32(0);
      const type = ascii(chunk, 4, 4);
      if (type === 'eXIf') return parseTiffDate(stripExifPrefix(await bytesAt(file, pos + 8, length, head)));
      if (type === 'IEND') return null;
      if (type === 'IDAT') return pngTailDate(file); // Don't walk all the image data.
      pos += 12 + length;
    }
    return null;
  }

  // EXIF may also come after the image data, which puts it near the end of the file.
  async function pngTailDate(file) {
    const start = Math.max(0, file.size - PNG_TAIL_SIZE);
    const tail = new DataView(await file.slice(start).arrayBuffer());
    for (let i = tail.byteLength - 8; i >= 4; i--) {
      if (tail.getUint32(i) !== 0x65584966) continue; // "eXIf"
      const length = tail.getUint32(i - 4);
      if (i + 4 + length > tail.byteLength) continue;
      return parseTiffDate(stripExifPrefix(new DataView(tail.buffer, tail.byteOffset + i + 4, length)));
    }
    return null;
  }

  async function webpDate(file, head) {
    let pos = 12;
    while (pos + 8 <= file.size) {
      const chunk = await bytesAt(file, pos, 8, head);
      const type = ascii(chunk, 0, 4);
      const length = chunk.getUint32(4, true);
      if (type === 'EXIF') return parseTiffDate(stripExifPrefix(await bytesAt(file, pos + 8, length, head)));
      pos += 8 + length + (length % 2);
    }
    return null;
  }

  // { type: 'jpeg'|'png'|'webp'|null, takenAt: ms|null }
  async function inspectImage(file) {
    const head = new DataView(await file.slice(0, HEAD_SIZE).arrayBuffer());
    const type = sniffType(head);
    let takenAt = null;
    if (type) {
      try {
        const read = { jpeg: jpegDate, png: pngDate, webp: webpDate }[type];
        takenAt = await read(file, head);
      } catch {
        takenAt = null; // Damaged metadata: the caller falls back to the file date.
      }
    }
    return { type, takenAt };
  }

  root.inspectImage = inspectImage;
})(window);
