'use strict';

/**
 * 运行时生成 32×32 应用图标（PNG），避免向仓库提交二进制资产。
 * 纯 Node 实现：zlib deflate + 手写 IHDR/IDAT/IEND，无第三方依赖。
 */

const zlib = require('node:zlib');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const body = Buffer.concat([typeBuf, data]);
  const out = Buffer.alloc(8 + data.length + 4);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), 8 + data.length);
  return out;
}

/** 画一条 2px 粗的线（Bresenham + 3x3 笔刷）。 */
function line(px, w, h, x0, y0, x1, y1, color) {
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  let x = x0;
  let y = y0;
  for (;;) {
    for (let oy = 0; oy <= 1; oy++) {
      for (let ox = 0; ox <= 1; ox++) {
        const px_ = x + ox;
        const py_ = y + oy;
        if (px_ < 0 || py_ < 0 || px_ >= w || py_ >= h) continue;
        const i = (py_ * w + px_) * 4;
        px[i] = color[0];
        px[i + 1] = color[1];
        px[i + 2] = color[2];
        px[i + 3] = 255;
      }
    }
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y += sy;
    }
  }
}

function dot(px, w, h, cx, cy, r, color) {
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const dx = x - cx;
      const dy = y - cy;
      if (dx * dx + dy * dy > r * r + 0.5) continue;
      const i = (y * w + x) * 4;
      px[i] = color[0];
      px[i + 1] = color[1];
      px[i + 2] = color[2];
      px[i + 3] = 255;
    }
  }
}

function roundRect(px, w, h, radius) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = Math.min(x, w - 1 - x);
      const dy = Math.min(y, h - 1 - y);
      let inside = true;
      if (dx < radius && dy < radius) {
        const ddx = radius - dx;
        const ddy = radius - dy;
        inside = ddx * ddx + ddy * ddy <= radius * radius + 1;
      }
      if (!inside) continue;
      const i = (y * w + x) * 4;
      // 深色底 + 顶部轻微高光
      const t = y / h;
      px[i] = Math.round(9 + 6 * (1 - t));
      px[i + 1] = Math.round(13 + 10 * (1 - t));
      px[i + 2] = Math.round(22 + 18 * (1 - t));
      px[i + 3] = 255;
    }
  }
}

function createIconPng(size = 32) {
  const w = size;
  const h = size;
  const px = Buffer.alloc(w * h * 4, 0);

  roundRect(px, w, h, Math.round(size * 0.22));

  const sky = [56, 189, 248];
  const amber = [245, 158, 11];

  // 净值折线（与终端里的磷光净值曲线呼应）
  const points = [
    [0.18, 0.72],
    [0.35, 0.55],
    [0.46, 0.63],
    [0.62, 0.4],
    [0.72, 0.47],
    [0.84, 0.26],
  ].map(([x, y]) => [Math.round(x * (w - 1)), Math.round(y * (h - 1))]);

  for (let i = 1; i < points.length; i++) {
    line(px, w, h, points[i - 1][0], points[i - 1][1], points[i][0], points[i][1], sky);
  }
  dot(px, w, h, points[points.length - 1][0], points[points.length - 1][1], 2, amber);

  // 底部基线与顶部信号点
  line(px, w, h, Math.round(w * 0.18), Math.round(h * 0.84), Math.round(w * 0.84), Math.round(h * 0.84), [30, 41, 59]);

  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0; // filter: none
    px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

module.exports = { createIconPng };

if (require.main === module) {
  const fs = require('node:fs');
  const path = require('node:path');
  const out = path.join(__dirname, 'icon.png');
  fs.writeFileSync(out, createIconPng(64));
  console.log(`[desktop] icon written: ${out}`);
}
