// Turns the backup password into the key Excel expects (MS-OFFCRYPTO 2.3.4.11),
// here in the browser, so the password itself is never sent or stored. The
// server locks each month's file with the result.
// Matches SPIN and encryptWorkbook() in functions/_lib/xlsx-encrypted.js.

export const SPIN = 100000;
const b64 = bytes => btoa(String.fromCharCode(...bytes));

export async function passwordLock(password) {
  const sha512 = async bytes => new Uint8Array(await crypto.subtle.digest('SHA-512', bytes));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const first = new Uint8Array(16 + password.length * 2);
  first.set(salt);
  const view = new DataView(first.buffer);
  for (let i = 0; i < password.length; i++) view.setUint16(16 + i * 2, password.charCodeAt(i), true);
  let hash = await sha512(first);
  const round = new Uint8Array(68), count = new DataView(round.buffer);
  for (let i = 0; i < SPIN; i++) {
    count.setUint32(0, i, true);
    round.set(hash, 4);
    hash = await sha512(round);
  }
  return { salt: b64(salt), hash: b64(hash) };
}
