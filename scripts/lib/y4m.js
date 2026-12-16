'use strict';
// Writes a Y4M (YUV4MPEG2, 4:2:0) video so Chrome can use it as a fake camera:
//   --use-file-for-fake-video-capture=file.y4m
const fs = require('fs');

function rgbaToI420(img) {
  const { width: w, height: h, data } = img;
  const Y = Buffer.alloc(w * h); const U = Buffer.alloc((w / 2) * (h / 2)); const V = Buffer.alloc((w / 2) * (h / 2));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4; const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
    Y[y * w + x] = Math.max(0, Math.min(255, 0.299 * r + 0.587 * g + 0.114 * b));
    if (y % 2 === 0 && x % 2 === 0) {
      const j = (y / 2) * (w / 2) + x / 2;
      U[j] = Math.max(0, Math.min(255, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b));
      V[j] = Math.max(0, Math.min(255, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b));
    }
  }
  return Buffer.concat([Y, U, V]);
}

function writeY4M(file, frames, fps = 15) {
  const { width, height } = frames[0];
  const parts = [Buffer.from('YUV4MPEG2 W' + width + ' H' + height + ' F' + fps + ':1 Ip A1:1 C420jpeg\n')];
  for (const f of frames) { parts.push(Buffer.from('FRAME\n')); parts.push(rgbaToI420(f)); }
  fs.writeFileSync(file, Buffer.concat(parts));
}

module.exports = { writeY4M };
