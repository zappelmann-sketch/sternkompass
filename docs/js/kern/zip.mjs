// Classic ZIP, UTF-8 filenames, method 0 (stored). No comment or extra metadata.
const encoder = new TextEncoder();
const table = Uint32Array.from({ length: 256 }, (_, byte) => {
  let crc = byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  return crc >>> 0;
});

export async function checksum(blob) {
  let crc = 0xffffffff;
  // Bound working memory even when many photos are exported at once.
  const chunkSize = 256 * 1024;
  for (let start = 0; start < blob.size; start += chunkSize) {
    const bytes = new Uint8Array(await blob.slice(start, start + chunkSize).arrayBuffer());
    for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ table[(crc ^ bytes[i]) & 255];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function header(entry, offset, central) {
  const name = encoder.encode(entry.name);
  const bytes = new Uint8Array((central ? 46 : 30) + name.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
  if (central) {
    view.setUint16(4, 20, true);
    view.setUint32(42, offset, true);
  }
  const base = central ? 6 : 4;
  view.setUint16(base, 20, true);
  view.setUint16(base + 2, 0x800, true);
  view.setUint16(base + 8, 33, true); // Fixed DOS date 1980-01-01. Local time is in the name.
  view.setUint32(base + 10, entry.crc, true);
  view.setUint32(base + 14, entry.blob.size, true);
  view.setUint32(base + 18, entry.blob.size, true);
  view.setUint16(base + 22, name.length, true);
  bytes.set(name, bytes.length - name.length);
  return bytes;
}

export function storedZip(files) {
  const body = [];
  const directory = [];
  let offset = 0, size = 0;
  for (const entry of files) {
    const local = header(entry, offset, false);
    const central = header(entry, offset, true);
    body.push(local, entry.blob);
    directory.push(central);
    offset += local.length + entry.blob.size;
    size += central.length;
  }
  if (offset + size >= 0xffffffff || files.length >= 65535) throw new RangeError('ZIP zu groß');
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, offset, true);
  return new Blob([...body, ...directory, end], { type: 'application/zip' });
}
