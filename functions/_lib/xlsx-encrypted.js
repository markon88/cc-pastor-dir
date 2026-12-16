// Builds a small Excel workbook and locks it with a password, with no
// dependencies. Excel, Numbers and LibreOffice open it and ask for the password.
//   workbook(sheets)              → Uint8Array, plain .xlsx
//   encryptWorkbook(bytes, lock)  → Uint8Array, password-protected .xlsx
//                                   lock = { salt, hash } from passwordLock()
// Encryption is Office "agile" (MS-OFFCRYPTO 2.3.4.10): AES-256-CBC, SHA-512.

const utf8 = s => new TextEncoder().encode(s);
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const le = (size, ...values) => {
  const out = new Uint8Array(size * values.length);
  const v = new DataView(out.buffer);
  values.forEach((n, i) => (size === 2 ? v.setUint16(i * 2, n, true) : v.setUint32(i * 4, n >>> 0, true)));
  return out;
};
export function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const unbase64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

// ── Workbook ─────────────────────────────────────────────────────────────────
const CRC = Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
const crc32 = b => {
  let c = 0xFFFFFFFF;
  for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
};

// A .zip with the files stored uncompressed.
function zip(files) {
  const body = [], index = [];
  let at = 0;
  for (const [name, text] of files) {
    const n = utf8(name), data = utf8(text);
    const meta = concat(le(2, 20, 0x0800, 0, 0, 0x21), le(4, crc32(data), data.length, data.length), le(2, n.length, 0));
    const local = concat(le(4, 0x04034b50), meta, n, data);
    index.push(concat(le(4, 0x02014b50), le(2, 20), meta, le(2, 0, 0, 0), le(4, 0, at), n));
    body.push(local);
    at += local.length;
  }
  const dir = concat(...index);
  return concat(...body, dir, le(4, 0x06054b50), le(2, 0, 0, files.length, files.length), le(4, dir.length, at), le(2, 0));
}

const xml = s => String(s ?? '').replace(/[^\t\n\r\x20-퟿-�\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = i => (i >= 26 ? colName(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + (i % 26));
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const MAIN = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG = 'http://schemas.openxmlformats.org/package/2006';

// sheets: [{ name, columns: [{ label, width, money? }], rows: [[…]] }]
// Text is always stored as text, so a typed "=…" never runs as a formula.
// Money columns take cents.
export function workbook(sheets) {
  const cell = (ref, v, money) => {
    if (v === null || v === undefined || v === '') return '';
    if (money) return `<c r="${ref}" s="2"><v>${v / 100}</v></c>`;
    if (typeof v === 'number') return `<c r="${ref}"><v>${v}</v></c>`;
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
  };
  const sheet = ({ columns, rows }) => `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
    + `<cols>${columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('')}</cols><sheetData>`
    + `<row r="1">${columns.map((c, i) => `<c r="${colName(i)}1" s="1" t="inlineStr"><is><t>${xml(c.label)}</t></is></c>`).join('')}</row>`
    + rows.map((r, y) => `<row r="${y + 2}">${r.map((v, i) => cell(`${colName(i)}${y + 2}`, v, columns[i].money)).join('')}</row>`).join('')
    + '</sheetData></worksheet>';
  return zip([
    ['[Content_Types].xml', `${HEAD}<Types xmlns="${PKG}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><sheets>${sheets.map((s, i) => `<sheet name="${xml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${HEAD}<Relationships xmlns="${PKG}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${HEAD}<styleSheet xmlns="${MAIN}"><numFmts count="1"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0.00;[Red]\\-&quot;$&quot;#,##0.00"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)]),
  ]);
}

// ── Encryption ───────────────────────────────────────────────────────────────
const sha512 = async (...parts) => new Uint8Array(await crypto.subtle.digest('SHA-512', concat(...parts)));
const random = n => crypto.getRandomValues(new Uint8Array(n));

// AES-CBC without padding: WebCrypto always adds a padding block, so drop it.
// data.length must be a multiple of 16.
async function aes(key, iv, data) {
  const k = await crypto.subtle.importKey('raw', key, 'AES-CBC', false, ['encrypt']);
  return new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-CBC', iv }, k, data)).subarray(0, data.length);
}
const pad = (b, size) => (b.length % size ? concat(b, new Uint8Array(size - (b.length % size))) : b);

// How many times the browser hashed the password (public/js/enrichment-password.js).
const SPIN = 100000;
const BLOCK = {
  verifierInput: [0xfe, 0xa7, 0xd2, 0x76, 0x3b, 0x4b, 0x9e, 0x79],
  verifierHash: [0xd7, 0xaa, 0x0f, 0x6d, 0x30, 0x61, 0x34, 0x4e],
  key: [0x14, 0x6e, 0x0b, 0xe7, 0xab, 0xac, 0xd0, 0xd6],
  hmacKey: [0x5f, 0xb2, 0xad, 0x01, 0x0c, 0xb9, 0xe1, 0xf6],
  hmacValue: [0xa0, 0x67, 0x7f, 0x02, 0xb2, 0x2c, 0x84, 0x33],
};

export async function encryptWorkbook(bytes, lock) {
  const passSalt = unbase64(lock.salt), hash = unbase64(lock.hash);
  const dataSalt = random(16), key = random(32), hmacKey = random(64), verifier = random(16);

  const withPassword = async (block, data) => aes((await sha512(hash, BLOCK[block])).subarray(0, 32), passSalt, data);
  const dataIv = async suffix => (await sha512(dataSalt, suffix)).subarray(0, 16);

  const parts = [le(4, bytes.length, 0)];
  for (let i = 0; i * 4096 < bytes.length; i++) {
    parts.push(await aes(key, await dataIv(le(4, i)), pad(bytes.subarray(i * 4096, (i + 1) * 4096), 16)));
  }
  const pkg = concat(...parts);
  const hk = await crypto.subtle.importKey('raw', hmacKey, { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', hk, pkg));

  const b = base64;
  const algo = 'saltSize="16" blockSize="16" keyBits="256" hashSize="64" cipherAlgorithm="AES" cipherChaining="ChainingModeCBC" hashAlgorithm="SHA512"';
  const ns = 'http://schemas.microsoft.com/office/2006';
  const info = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n<encryption xmlns="${ns}/encryption" xmlns:p="${ns}/keyEncryptor/password"><keyData ${algo} saltValue="${b(dataSalt)}"/>`
    + `<dataIntegrity encryptedHmacKey="${b(await aes(key, await dataIv(BLOCK.hmacKey), hmacKey))}" encryptedHmacValue="${b(await aes(key, await dataIv(BLOCK.hmacValue), mac))}"/>`
    + `<keyEncryptors><keyEncryptor uri="${ns}/keyEncryptor/password"><p:encryptedKey spinCount="${SPIN}" ${algo} saltValue="${b(passSalt)}"`
    + ` encryptedVerifierHashInput="${b(await withPassword('verifierInput', verifier))}" encryptedVerifierHashValue="${b(await withPassword('verifierHash', await sha512(verifier)))}"`
    + ` encryptedKeyValue="${b(await withPassword('key', key))}"/></keyEncryptor></keyEncryptors></encryption>`;

  return compoundFile([
    ['EncryptionInfo', concat(le(2, 4, 4), le(4, 0x40), utf8(info))],
    ['EncryptedPackage', pkg],
  ]);
}

// The OLE container Office expects around an encrypted workbook (MS-CFB, v3).
// Takes exactly two streams, shorter name first (that's the directory order).
function compoundFile(streams) {
  const END = 0xFFFFFFFE, FREE = 0xFFFFFFFF, FATSECT = 0xFFFFFFFD;
  const fat = [], sectors = [];
  const store = data => {                  // → first sector
    if (!data.length) return END;
    const start = sectors.length, padded = pad(data, 512), n = padded.length / 512;
    for (let i = 0; i < n; i++) {
      sectors.push(padded.subarray(i * 512, (i + 1) * 512));
      fat.push(i === n - 1 ? END : start + i + 1);
    }
    return start;
  };

  // Streams under 4096 bytes live in 64-byte pieces of a shared stream.
  const miniFat = [], mini = [], starts = [];
  for (const [, data] of streams) {
    if (data.length >= 4096) { starts.push(store(data)); continue; }
    const start = miniFat.length, n = Math.ceil(data.length / 64);
    for (let i = 0; i < n; i++) miniFat.push(i === n - 1 ? END : start + i + 1);
    mini.push(pad(data, 64));
    starts.push(start);
  }
  const miniData = concat(...mini), miniStart = store(miniData);
  while (miniFat.length % 128) miniFat.push(FREE);
  const miniFatStart = store(le(4, ...miniFat));

  const entry = (name, type, right, child, start, size) => {
    const e = new Uint8Array(128), v = new DataView(e.buffer);
    for (let i = 0; i < name.length; i++) v.setUint16(i * 2, name.charCodeAt(i), true);
    v.setUint16(64, type ? (name.length + 1) * 2 : 0, true);
    e[66] = type;
    e[67] = right === FREE && type === 2 ? 0 : 1;      // red-black tree colour
    v.setUint32(68, FREE, true); v.setUint32(72, right, true); v.setUint32(76, child, true);
    v.setUint32(116, start, true); v.setUint32(120, size, true);
    return e;
  };
  const dirStart = store(concat(
    entry('Root Entry', 5, FREE, 1, miniStart, miniData.length),
    entry(streams[0][0], 2, 2, FREE, starts[0], streams[0][1].length),
    entry(streams[1][0], 2, FREE, FREE, starts[1], streams[1][1].length),
    entry('', 0, FREE, FREE, 0, 0),
  ));

  let fatSectors = 1;
  while (fatSectors * 128 < sectors.length + fatSectors) fatSectors++;
  if (fatSectors > 109) throw new Error('The backup is too large');
  const fatStart = sectors.length;
  for (let i = 0; i < fatSectors; i++) fat.push(FATSECT);
  while (fat.length % 128) fat.push(FREE);

  const difat = Array.from({ length: 109 }, (_, i) => (i < fatSectors ? fatStart + i : FREE));
  const header = concat(
    new Uint8Array([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1]), new Uint8Array(16),
    le(2, 0x3E, 3, 0xFFFE, 9, 6), new Uint8Array(6),
    le(4, 0, fatSectors, dirStart, 0, 4096, miniFat.length ? miniFatStart : END, miniFat.length / 128, END, 0, ...difat),
  );
  return concat(header, ...sectors, le(4, ...fat));
}
