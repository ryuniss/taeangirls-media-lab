'use strict';
/*
 * Dependency-free generator for clearly labeled PLACEHOLDER reference images
 * (seeded high-texture patterns that ORB detects well) + a minimal PNG encoder.
 * These are NOT student artwork; replace them with the real reference images.
 */
const zlib = require('zlib');

// 5x7 bitmap font for the few letters we need.
const FONT = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10011', '10001', '10001', '01111'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['11111', '00100', '00100', '00100', '00100', '00100', '11111'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000']
};

function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

function seedFor(str) { let h = 2166136261; for (const c of str) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

function fillRect(img, w, h, x0, y0, rw, rh, c) {
  for (let y = Math.max(0, y0); y < Math.min(h, y0 + rh); y++) {
    for (let x = Math.max(0, x0); x < Math.min(w, x0 + rw); x++) {
      const i = (y * w + x) * 4; img[i] = c[0]; img[i + 1] = c[1]; img[i + 2] = c[2]; img[i + 3] = 255;
    }
  }
}

function drawText(img, w, h, text, x, y, scale, c) {
  for (const ch of text.toUpperCase()) {
    const g = FONT[ch] || FONT[' '];
    for (let r = 0; r < 7; r++) for (let k = 0; k < 5; k++) if (g[r][k] === '1') fillRect(img, w, h, x + k * scale, y + r * scale, scale, scale, c);
    x += 6 * scale;
  }
}

/** Returns { width, height, data: Uint8ClampedArray RGBA } */
function makePattern(label, width = 800, height = 600) {
  const rand = rng(seedFor(label));
  const data = new Uint8ClampedArray(width * height * 4);
  const theme = {
    left: [[255,240,207],[221,65,23],[255,170,21]],
    center: [[255,231,239],[163,31,91],[241,111,139]],
    right: [[220,239,255],[42,55,155],[50,164,219]]
  }[label] || [[255,245,217],[30,50,105],[53,160,140]];
  const rect = (x,y,w,h,color) => fillRect(data,width,height,x,y,w,h,color);
  const ink = [38,27,53];
  rect(0,0,width,height,theme[0]);
  // Deterministic confetti provides different ORB corners for each card.
  for (let i=0;i<235;i++) {
    const x=20+Math.floor(rand()*(width-80)), y=20+Math.floor(rand()*(height-80));
    const n=6+Math.floor(rand()*10), color=[ink,theme[1],theme[2]][i%3];
    rect(x,y,n*3,n,color);
    if(i%4) rect(x+n,y-n,n,n*3,color);
    if(i%3) rect(x+2*n,y+n,n,n,ink);
  }
  const marks = {
    left: ['000010000','000111000','000111000','111111111','011111110','001111100','001101100','011000110'],
    center: ['000111000','000111000','011111110','111222111','111222111','111222111','011111110','000111000','000111000'],
    right: ['000111100','001110000','011100000','111100000','111110000','111111001','011111111','001111110','000111100']
  };
  const unit=Math.floor(Math.min(width,height)/20);
  const rows=marks[label] || marks.left;
  const x=Math.floor((width-unit*9)/2), y=Math.floor((height-unit*rows.length)/2);
  rect(x-unit,y-unit,11*unit,(rows.length+2)*unit,theme[0]);
  for(const offset of [7,0]) rows.forEach((row,j)=>[...row].forEach((c,i)=>{
    if(c!=='0') rect(x+i*unit+offset,y+j*unit+offset,unit,unit,offset?ink:theme[Number(c)]);
  }));
  return { width, height, data };
}

function crc32(buf) {
  let c; const table = crc32.table || (crc32.table = Array.from({ length: 256 }, (_, n) => {
    c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function encodePNG(img) {
  const { width, height, data } = img;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    Buffer.from(data.buffer, data.byteOffset + y * width * 4, width * 4).copy(raw, y * (width * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/**
 * Simulated camera view: warp `src` into a dst canvas with a simple
 * perspective-ish transform (scale, rotation, shear), nearest neighbour,
 * plus noise. For tests only.
 */
function simulateCamera(src, dstW, dstH, opts = {}) {
  const { scale = 0.45, angle = 0.15, tx = 0.5, ty = 0.5, noise = 12, seed = 1 } = opts;
  const rand = rng(seed);
  const out = new Uint8ClampedArray(dstW * dstH * 4);
  const cos = Math.cos(angle); const sin = Math.sin(angle);
  const s = scale * dstW / src.width;
  const cx = tx * dstW; const cy = ty * dstH;
  for (let y = 0; y < dstH; y++) {
    for (let x = 0; x < dstW; x++) {
      const dx = (x - cx) / s; const dy = (y - cy) / s;
      const sx = Math.round(cos * dx + sin * dy + src.width / 2);
      const sy = Math.round(-sin * dx + cos * dy + src.height / 2);
      const o = (y * dstW + x) * 4;
      let r = 90; let g = 80; let b = 70;
      if (sx >= 0 && sy >= 0 && sx < src.width && sy < src.height) {
        const i = (sy * src.width + sx) * 4; r = src.data[i]; g = src.data[i + 1]; b = src.data[i + 2];
      }
      const n = (rand() - 0.5) * noise;
      out[o] = r + n; out[o + 1] = g + n; out[o + 2] = b + n; out[o + 3] = 255;
    }
  }
  return { width: dstW, height: dstH, data: out };
}

module.exports = { makePattern, encodePNG, simulateCamera };
