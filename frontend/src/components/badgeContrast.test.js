import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { describe, expect, it } from 'vitest';

// Status badges are small text (13 px), so WCAG AA asks for 4.5:1 between the text and its tint.
// The tests run without CSS, so this reads global.css and resolves the colour tokens itself.
const css = readFileSync(resolvePath(process.cwd(), 'src/styles/global.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens = Object.fromEntries(
  [...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]),
);

function resolve(value) {
  const variable = /^var\((--[\w-]+)\)$/.exec(value);
  return variable ? resolve(tokens[variable[1]]) : value;
}

function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [r, g, b] = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

const badges = [...css.matchAll(/\.badge--([\w-]+)\s*\{([^}]*)\}/g)].map(([, tone, body]) => ({
  tone,
  color: resolve(/(?:^|;)\s*color:\s*([^;]+);/.exec(body)?.[1].trim()),
  background: resolve(/background:\s*([^;]+);/.exec(body)?.[1].trim()),
}));

describe('status badge contrast', () => {
  it('defines every tone StatusBadge uses', () => {
    expect(badges.map((badge) => badge.tone).sort()).toEqual(['danger', 'info', 'neutral', 'success', 'warning']);
  });

  it.each(badges)('$tone text is at least 4.5:1 on its tint', ({ color, background }) => {
    expect(color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(background).toMatch(/^#[0-9a-f]{6}$/i);
    expect(contrast(color, background)).toBeGreaterThanOrEqual(4.5);
  });
});
