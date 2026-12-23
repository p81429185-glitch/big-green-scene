/**
 * Narzędzia kolorów dla próbnika (ColorPicker) i ustawień brandingu.
 * Próbnik pracuje na #rrggbb; część ustawień jest zapisywana jako rgba() ze stałą przezroczystością.
 */

export interface Hsv {
  /** Odcień 0–360. */
  h: number;
  /** Nasycenie 0–100. */
  s: number;
  /** Jasność 0–100. */
  v: number;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const hex2 = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0");

/** `#rgb`, `#rrggbb` albo to samo bez `#` → `#rrggbb` małymi literami; inaczej null. */
export function parseHex(input: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(input ?? "").trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].replace(/./g, "$&$&") : m[1];
  return "#" + h.toLowerCase();
}

/** Dowolna wartość z ustawień (`#hex`, `rgb()`, `rgba()`) → `#rrggbb` (przezroczystość jest pomijana). */
export function toHex(value: string | null | undefined, fallback = "#16a34a"): string {
  const s = String(value ?? "").trim();
  const hex = parseHex(s);
  if (hex) return hex;
  const m = /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)/i.exec(s);
  if (m) return "#" + hex2(+m[1]) + hex2(+m[2]) + hex2(+m[3]);
  return fallback;
}

export function hexToRgb(hex: string): [number, number, number] {
  const h = toHex(hex, "#000000");
  return [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
}

/** `#rrggbb` + przezroczystość → `rgba(r,g,b,a)` (format zapisywany w brand_settings). */
export function withAlpha(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function hexToHsv(hex: string): Hsv {
  const [r, g, b] = hexToRgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return { h, s: max ? (d / max) * 100 : 0, v: max * 100 };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const sat = clamp(s, 0, 100) / 100;
  const val = clamp(v, 0, 100) / 100;
  const hue = ((h % 360) + 360) % 360;
  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x] : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return "#" + hex2((r + m) * 255) + hex2((g + m) * 255) + hex2((b + m) * 255);
}

/** Pola kolorów w brand_settings. */
export type BrandColorKey = "player_color" | "icon_color" | "progress_color" | "play_bg_color" | "skip_bg_color";

/** Tła przycisków są półprzezroczyste — próbnik wybiera sam kolor, przezroczystość jest stała. */
const BRAND_COLOR_ALPHA: Partial<Record<BrandColorKey, number>> = {
  play_bg_color: 0.8,
  skip_bg_color: 0.45,
};

/** Kolor wybrany w próbniku (`#rrggbb`) → wartość zapisywana w danym polu brand_settings. */
export function brandColorValue(key: BrandColorKey, hex: string): string {
  const alpha = BRAND_COLOR_ALPHA[key];
  return alpha === undefined ? toHex(hex) : withAlpha(hex, alpha);
}
