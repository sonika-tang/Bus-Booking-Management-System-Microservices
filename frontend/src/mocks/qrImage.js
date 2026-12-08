// A QR-looking picture for MOCK payments (data:image/svg+xml). It is deliberately NOT a scannable
// KHQR: it carries a "MOCK" label so nobody mistakes it for a real payment code.
const SIZE = 25;

function hash(text) {
  let value = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 16777619);
  }
  return value >>> 0;
}

function isFinder(x, y) {
  const corners = [
    [0, 0],
    [SIZE - 7, 0],
    [0, SIZE - 7],
  ];
  return corners.some(([cx, cy]) => x >= cx && x < cx + 7 && y >= cy && y < cy + 7);
}

function finderCell(x, y) {
  const lx = x < 7 ? x : x - (SIZE - 7);
  const ly = y < 7 ? y : y - (SIZE - 7);
  const ring = Math.min(lx, ly, 6 - lx, 6 - ly);
  return ring !== 1;
}

export function mockQrImage(text) {
  let seed = hash(text);
  const cells = [];
  for (let y = 0; y < SIZE; y += 1) {
    for (let x = 0; x < SIZE; x += 1) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const dark = isFinder(x, y) ? finderCell(x, y) : seed % 100 < 45;
      if (dark) cells.push(`<rect x="${x}" y="${y}" width="1" height="1"/>`);
    }
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -2 ${SIZE + 4} ${SIZE + 4}" shape-rendering="crispEdges">` +
    `<rect x="-2" y="-2" width="${SIZE + 4}" height="${SIZE + 4}" fill="#fff"/>` +
    `<g fill="#0f172a">${cells.join('')}</g>` +
    `<rect x="6" y="10" width="13" height="5" rx="1" fill="#f59e0b"/>` +
    `<text x="12.5" y="13.9" font-family="Arial,sans-serif" font-size="3.6" font-weight="700" text-anchor="middle" fill="#fff">MOCK</text>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
