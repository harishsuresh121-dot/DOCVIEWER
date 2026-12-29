// Local, offline content-hash duplicate file detector using Web Crypto SHA-256.
// Never sends file contents anywhere; groups only byte-identical files.

export async function sha256Hex(blobOrBuffer) {
  const bytes = blobOrBuffer instanceof ArrayBuffer
    ? blobOrBuffer
    : blobOrBuffer instanceof Uint8Array
      ? blobOrBuffer.buffer.slice(blobOrBuffer.byteOffset, blobOrBuffer.byteOffset + blobOrBuffer.byteLength)
      : await blobOrBuffer.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Find exact duplicate files by size bucket + SHA-256 content hash.
 * Returns { groups: Array<{ hash, size, files }>, duplicateCount, reclaimableBytes }.
 */
export async function findDuplicateFiles(files = []) {
  // Fast pre-filter: only hash files that share the exact same byte size.
  const bySize = new Map();
  for (const file of files) {
    const size = file?.size ?? file?.blob?.size ?? 0;
    if (size <= 0) continue;
    if (!bySize.has(size)) bySize.set(size, []);
    bySize.get(size).push(file);
  }

  const byHash = new Map();
  for (const [size, bucket] of bySize) {
    if (bucket.length < 2) continue;
    for (const file of bucket) {
      const source = file.blob || file;
      const hash = await sha256Hex(source);
      const key = `${size}:${hash}`;
      if (!byHash.has(key)) byHash.set(key, { hash, size, files: [] });
      byHash.get(key).files.push(file);
    }
  }

  const groups = [...byHash.values()].filter((g) => g.files.length >= 2);
  const duplicateCount = groups.reduce((sum, g) => sum + (g.files.length - 1), 0);
  const reclaimableBytes = groups.reduce((sum, g) => sum + g.size * (g.files.length - 1), 0);
  return { groups, duplicateCount, reclaimableBytes };
}
