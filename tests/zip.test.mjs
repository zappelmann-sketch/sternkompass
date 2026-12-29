import test from 'node:test';
import assert from 'node:assert/strict';
import { checksum, storedZip } from '../docs/js/kern/zip.mjs';
import { fileNames } from '../docs/js/kern/testbericht.mjs';

// Independent reader: navigate from the end record and verify both headers.
function readArchive(bytes) {
  const end = bytes.length - 22;
  const u16 = at => bytes.readUInt16LE(at);
  const u32 = at => bytes.readUInt32LE(at);
  assert.equal(u32(end), 0x06054b50);
  assert.equal(u16(end + 20), 0);
  assert.equal(u16(end + 8), u16(end + 10));
  const files = new Map();
  let central = u32(end + 16);
  assert.equal(central + u32(end + 12), end);
  let nextLocal = 0;
  for (let i = 0; i < u16(end + 10); i++) {
    assert.equal(u32(central), 0x02014b50);
    const local = u32(central + 42);
    assert.equal(local, nextLocal);
    assert.equal(u32(local), 0x04034b50);
    assert.equal(u16(central + 8), 0x800);
    assert.equal(u16(central + 10), 0);
    assert.equal(u16(central + 30), 0);
    assert.equal(u16(central + 32), 0);
    assert.equal(u16(local + 28), 0);
    const nameLength = u16(central + 28);
    const name = bytes.toString('utf8', central + 46, central + 46 + nameLength);
    assert.equal(bytes.toString('utf8', local + 30, local + 30 + u16(local + 26)), name);
    const start = local + 30 + u16(local + 26);
    const length = u32(central + 24);
    assert.equal(u32(central + 20), length);
    assert.equal(u32(local + 18), length);
    assert.equal(u32(local + 22), length);
    const data = bytes.subarray(start, start + length);
    let crc = -1;
    for (const byte of data) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    assert.equal(u32(central + 16), ~crc >>> 0);
    assert.equal(u32(local + 14), ~crc >>> 0);
    assert.ok(!files.has(name));
    files.set(name, data);
    nextLocal = start + length;
    central += 46 + nameLength;
  }
  assert.equal(central, end);
  assert.equal(nextLocal, u32(end + 16));
  return files;
}

// Single-component, single-block JPEG with one DC symbol and one end-of-block code.
function jpeg(step) {
  const codeLengths = [1, ...Array(15).fill(0)];
  return Buffer.from([
    255, 216,
    255, 219, 0, 67, 0, ...Array(64).fill(step),
    255, 192, 0, 11, 8, 0, 1, 0, 1, 1, 1, 17, 0,
    255, 196, 0, 38, 0, ...codeLengths, 0, 16, ...codeLengths, 0,
    255, 218, 0, 8, 1, 1, 0, 0, 63, 0, 63, 255, 217,
  ]);
}

async function roundTrip(files) {
  const entries = [];
  for (const [name, data] of files) {
    const blob = new Blob([data]);
    entries.push({ name, blob, crc: await checksum(blob) });
  }
  const zip = storedZip(entries);
  assert.equal(zip.type, 'application/zip');
  assert.deepEqual(readArchive(Buffer.from(await zip.arrayBuffer())), files);
}

test('ZIP verknüpft zwei unveränderte JPEGs mit dem UTF-8-Bericht und gültigen Prüfsummen', async () => {
  const first = fileNames(new Date(2026, 11, 29, 21, 41, 10));
  const second = fileNames(new Date(2026, 11, 29, 21, 41, 16));
  const report = Buffer.from('Höhe 5,0° · Foto 1 ' + first.image + '\nFoto 2 ' + second.image + ' · Grüße');
  await roundTrip(new Map([[second.report, report], [first.image, jpeg(3)], [second.image, jpeg(11)]]));
});

test('Bericht ohne Fotos ist ein vollständiges Archiv', async () => {
  await roundTrip(new Map([['bericht.txt', Buffer.from('Kreiseltest beendet')]]));
});

test('CRC32 umfasst auch den letzten Teil eines großen Eintrags', async () => {
  assert.equal(await checksum(new Blob(['123456789'])), 0xcbf43926);
  await roundTrip(new Map([['Drehung-ä.txt', Buffer.alloc(262151, 19)]]));
});

test('ZIP32 lehnt Überlauf vor dem Download ab', () => {
  assert.throws(() => storedZip([{ name: 'zu-gross.jpg', crc: 0, blob: { size: 0xffffffff } }]), RangeError);
});
