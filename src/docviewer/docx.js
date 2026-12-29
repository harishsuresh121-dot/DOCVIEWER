// Tiny dependency-free DOCX text extractor.
// Reads word/document.xml out of the .docx ZIP and converts WordprocessingML to plain text.

function readUint16(view, offset) {
  return view.getUint16(offset, true);
}

function readUint32(view, offset) {
  return view.getUint32(offset, true);
}

function findEndOfCentralDirectory(view) {
  const min = Math.max(0, view.byteLength - 22 - 65535);
  for (let i = view.byteLength - 22; i >= min; i -= 1) {
    if (readUint32(view, i) === 0x06054b50) return i;
  }
  return -1;
}

function findEntry(bytes, decoder, wanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEndOfCentralDirectory(view);
  if (eocd < 0) throw new Error('Not a valid DOCX file.');
  const total = readUint16(view, eocd + 10);
  let pointer = readUint32(view, eocd + 16);
  for (let index = 0; index < total; index += 1) {
    if (readUint32(view, pointer) !== 0x02014b50) break;
    const method = readUint16(view, pointer + 10);
    const compressedSize = readUint32(view, pointer + 20);
    const nameLength = readUint16(view, pointer + 28);
    const extraLength = readUint16(view, pointer + 30);
    const commentLength = readUint16(view, pointer + 32);
    const localOffset = readUint32(view, pointer + 42);
    const name = decoder.decode(bytes.subarray(pointer + 46, pointer + 46 + nameLength)).replace(/\\/g, '/');
    if (name === wanted) {
      const localNameLength = readUint16(view, localOffset + 26);
      const localExtraLength = readUint16(view, localOffset + 28);
      const start = localOffset + 30 + localNameLength + localExtraLength;
      return { method, data: bytes.subarray(start, start + compressedSize) };
    }
    pointer += 46 + nameLength + extraLength + commentLength;
  }
  return null;
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack DOCX files.');
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function xmlToText(xml) {
  return xml
    .replace(/<w:tab\b[^>]*\/>/g, '\t')
    .replace(/<w:br\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tc\b[^>]*>/g, '')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function extractDocxText(file) {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const decoder = new TextDecoder('utf-8');
  const entry = findEntry(bytes, decoder, 'word/document.xml');
  if (!entry) throw new Error('This Word file does not contain readable text.');
  let xmlBytes;
  if (entry.method === 0) xmlBytes = entry.data;
  else if (entry.method === 8) xmlBytes = await inflateRaw(entry.data);
  else throw new Error('Unsupported DOCX compression.');
  return xmlToText(new TextDecoder('utf-8').decode(xmlBytes));
}
