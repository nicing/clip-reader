// JavaScript adaptation of edge-tts src/edge_tts/drm.py (LGPL-3.0).
// Copyright (c) 2025- rany <rany@riseup.net>. See THIRD_PARTY_NOTICES.md.
// https://github.com/rany2/edge-tts/blob/master/src/edge_tts/drm.py
const INITIAL = [1779033703,3144134277,1013904242,2773480762,1359893119,2600822924,528734635,1541459225];
const STATE = [4255104674,2435071207,3192492180,3442351626,1811967817,79508907,4272990180,66059218];
const SCHEDULE = [3945054110,358115615,2696978146,217723578,2787307148,3520959633,3235718560,4192668342,4039316851,1884868174,1904797190,15051571,3529027680,1920361828];
const K = [1116352408,1899447441,3049323471,3921009573,961987163,1508970993,2453635748,2870763221,3624381080,310598401,607225278,1426881987,1925078388,2162078206,2614888103,3248222580,3835390401,4022224774,264347078,604807628,770255983,1249150122,1555081692,1996064986,2554220882,2821834349,2952996808,3210313671,3336571891,3584528711,113926993,338241895,666307205,773529912,1294757372,1396182291,1695183700,1986661051,2177026350,2456956037,2730485921,2820302411,3259730800,3345764771,3516065817,3600352804,4094571909,275423344,430227734,506948616,659060556,883997877,958139571,1322822218,1537002063,1747873779,1955562222,2024104815,2227730452,2361852424,2428436474,2756734187,3204031479,3329325298];
const COEFFICIENTS = [[3895366065,3005677776],[1155409094,2296378653],[1005282748,693190712],[3365689651,3005795295],[2367603217,3557143765],[827258325,652566332],[3911487921,1618477510],[4037392853,2192753147],[101076211,4199654362],[3665427040,545047652],[3201434976,1010595059],[2314848760,3536931681],[905590982,3137643201],[3410617286,3311559015]];
const rotate = (word, bits) => ((word >>> bits) | (word << (32 - bits))) >>> 0;
const sigma0 = (word) => (rotate(word, 7) ^ rotate(word, 18) ^ (word >>> 3)) >>> 0;
const sigma1 = (word) => (rotate(word, 17) ^ rotate(word, 19) ^ (word >>> 10)) >>> 0;
const multiply = (a, b) => Math.imul(a, b) >>> 0;

function expand(words, first = 16) {
  for (let index = first; index < 64; index++) words.push((sigma1(words[index - 2]) + words[index - 7] + sigma0(words[index - 15]) + words[index - 16]) >>> 0);
}

function rounds(state, words, first = 0) {
  let [a,b,c,d,e,f,g,h] = state;
  for (let index = first; index < 64; index++) {
    const constant = first === 14 && index === 14 ? 3386640039 : K[index];
    const t1 = (h + ((rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) >>> 0) + ((g ^ (e & (f ^ g))) >>> 0) + constant + words[index]) >>> 0;
    const t2 = (((rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) >>> 0) + (((a & b) | (c & (a | b))) >>> 0)) >>> 0;
    [a,b,c,d,e,f,g,h] = [(t1+t2)>>>0,a,b,c,(d+t1)>>>0,e,f,g];
  }
  return [a,b,c,d,e,f,g,h];
}

function digest(data) {
  const words = Array(14).fill(0);
  words.push(data.readUIntBE(0, 3), data.readUInt32BE(3));
  for (let index = 16; index < 30; index++) {
    let value = SCHEDULE[index - 16];
    if (index - 2 >= 14) value += index === 16 ? (sigma1(words[index - 2]) ^ 758464) >>> 0 : sigma1(words[index - 2]);
    if (index - 7 >= 14) value += words[index - 7];
    if (index - 15 >= 14) value += index === 29 ? (sigma0(words[index - 15]) ^ 94112640) >>> 0 : sigma0(words[index - 15]);
    words.push(value >>> 0);
  }
  words.push((sigma1(words[28]) + words[23] + sigma0(words[15]) + words[14] + 3386640039 - K[14]) >>> 0);
  expand(words, 31);
  let state = rounds(STATE, words, 14).map((word, index) => (word + INITIAL[index]) >>> 0);
  const length = 57 + data.length;
  const tail = Buffer.alloc(8);
  tail.writeBigUInt64BE(BigInt(length * 8));
  const padded = Buffer.concat([data.subarray(7), Buffer.from([0x80]), Buffer.alloc(((55 - length) % 64 + 64) % 64), tail]);
  for (let offset = 0; offset < padded.length; offset += 64) {
    const block = Array.from({ length: 16 }, (_, index) => padded.readUInt32BE(offset + index * 4));
    expand(block);
    const working = rounds(state, block);
    state = state.map((word, index) => (word + working[index]) >>> 0);
  }
  const result = Buffer.alloc(32);
  state.forEach((word, index) => result.writeUInt32BE(word, index * 4));
  return result;
}

function cs64(data, hash) {
  const keys = [(hash.readUInt32LE(0) | 1) >>> 0, (hash.readUInt32LE(4) | 1) >>> 0];
  const factors = keys.map((key) => multiply(key, 2190031155));
  const terms = COEFFICIENTS.map(([coefficient], index) => multiply(coefficient, factors[index % 2]));
  const offsets = COEFFICIENTS.map(([, offset]) => offset);
  const padded = Buffer.alloc(Math.ceil((data.length + 1) / 8) * 8);
  data.copy(padded, 1);
  for (let index = 0; index < padded.length / 4; index++) {
    const word = padded.readUInt32LE(index * 4);
    let term = multiply(word, keys[index % 2]);
    let offset = multiply(rotate(word, 16), index % 2 === 0 ? 0xEF0569FB : 0xC31713DB);
    if (index === 0) { term = (term + multiply(4076407578, factors[0])) >>> 0; offset = (offset + 186253312) >>> 0; }
    terms.push(term); offsets.push(offset);
  }
  let swapAcc = 0, swapLast = 0, state = 0, acc = 0;
  for (let index = 0; index < terms.length; index += 2) {
    const [x, y] = [terms[index], terms[index + 1]];
    let q = multiply(rotate((offsets[index] + x) >>> 0, 16), 0x76F50F34);
    swapAcc = (swapAcc + multiply(rotate(q, 16), 0xC3EFEA97) + q) >>> 0;
    q = multiply(rotate((offsets[index + 1] + y) >>> 0, 16), 0x1881CE3C);
    swapLast = (multiply(rotate(q, 16), 0x35BD1EC9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;
    state = (multiply(state, keys[0]) + x) >>> 0;
    for (const factor of [0xCF98B111,0x87085B9F,0x12CEB96D,0x257E1D83]) state = multiply(rotate(state, 16), factor);
    acc = (acc + state) >>> 0;
    let t = (multiply(state, keys[1]) + y) >>> 0;
    for (const factor of [0xA27416F5,0xD38396FF,0x7C932B89,0xBFA49F69]) t = multiply(rotate(t, 16), factor);
    state = t;
    acc = (acc + state) >>> 0;
  }
  const result = Buffer.alloc(8);
  result.writeUInt32LE((swapLast ^ state) >>> 0, 0);
  result.writeUInt32LE((swapAcc ^ acc) >>> 0, 4);
  return result;
}

function generateToken(unixSeconds = Date.now() / 1000) {
  const ticks = BigInt(Math.floor((unixSeconds + 11644473600) / 300) * 300) * 10000000n;
  const data = Buffer.from(`${ticks}6A5AA1D4EAFF4E9FB37E23D68491D6F4`, "ascii");
  const hash = digest(data);
  return `${cs64(data, hash).toString("hex")}-${hash.toString("hex")}`.toUpperCase();
}
module.exports = { generateToken };
