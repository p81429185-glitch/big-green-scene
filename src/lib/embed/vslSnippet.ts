/**
 * Część generatora dla trybu VSL: walidacja wartości od użytkownika, CSS i konfiguracja `C.vsl`.
 * Kod wykonywany na stronie hosta jest w vslRuntime.ts.
 */
import { normalizeVslSettings, type VslSettings } from "@/lib/vsl/types";

const VSL_TEXTS = { c: "Kontynuuj oglądanie", z: "Od początku" };

/**
 * Adres przycisku CTA: http(s), mailto, tel, adres względny albo #kotwica. Wszystko inne (javascript:, data:, …) → "".
 * Znaki sterujące odrzucamy, bo przeglądarka usuwa je z adresu ("java\tscript:" działa jak "javascript:").
 */
export function safeCtaUrl(value: unknown): string {
  const s = String(value ?? "").trim();
  // eslint-disable-next-line no-control-regex
  if (!s || s.length > 2000 || /[\x00-\x1f\x7f-\x9f\\]/.test(s)) return "";
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(s)?.[1].toLowerCase();
  if (scheme === "mailto" || scheme === "tel") return s.length > scheme.length + 1 ? s : "";
  if (scheme && scheme !== "http" && scheme !== "https") return "";
  if (scheme && !/^https?:\/\/[^/?#]/i.test(s)) return "";
  try {
    const url = new URL(s, "https://host.invalid/");
    return url.protocol === "http:" || url.protocol === "https:" ? s : "";
  } catch {
    return "";
  }
}

/**
 * Selektor elementów do odsłonięcia, bezpieczny do wstawienia w `<style>`: nie zamknie reguły, funkcji `:is()` ani znacznika.
 * Zwraca "" dla pustego albo odrzuconego. Znaki spoza ASCII zostają bez zmian (escapuje je dopiero CSS).
 */
export function safeRevealSelector(value: unknown): string {
  const s = String(value ?? "").trim();
  // eslint-disable-next-line no-control-regex
  if (!s || s.length > 300 || /[{}<;`\\\x00-\x1f\x7f]|\/\*|\*\/|-->/.test(s)) return "";
  const stack: string[] = [];
  let quote = "";
  for (const ch of s) {
    if (quote) {
      if (ch === quote) quote = "";
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") stack.push(ch === "(" ? ")" : "]");
    else if ((ch === ")" || ch === "]") && stack.pop() !== ch) return "";
  }
  if (quote || stack.length || /^,|,\s*(,|$)/.test(s)) return "";
  return s;
}

/** Klasa na <html> ukrywająca elementy: ze skrótu selektora, więc dwa playery odsłaniające to samo dzielą jedną klasę. */
export function revealClass(selector: string): string {
  let h = 5381;
  for (let i = 0; i < selector.length; i++) h = ((h * 33) ^ selector.charCodeAt(i)) >>> 0;
  return `bgs-h-${h.toString(16)}`;
}

function cssAscii(value: string): string {
  let out = "";
  for (const ch of value) {
    const code = ch.codePointAt(0) as number;
    out += code > 0x7e ? `\\${code.toString(16)} ` : ch;
  }
  return out;
}

export interface VslSnippetParts {
  /** CSS dopisywany do arkusza playera. */
  css: string;
  /** Wartość `C.vsl`. */
  config: Record<string, unknown>;
  /** Czy player potrzebuje otoczki, w której pod filmem stanie przycisk CTA. */
  wrap: boolean;
}

interface VslSnippetInput {
  uid: string;
  videoId: string;
  title: string;
  supabaseUrl: string;
  preview: boolean;
  cssColor: (value: unknown, fallback: string) => string;
}

/** null = VSL wyłączony (snippet bez żadnych zmian). */
export function buildVslParts(raw: VslSettings | null | undefined, o: VslSnippetInput): VslSnippetParts | null {
  if (!raw || raw.enabled !== true) return null;
  const s = normalizeVslSettings(raw);
  const p = `#${o.uid}`;
  const overlayText = s.autoplay.enabled ? s.autoplay.text.trim() || "Kliknij, aby włączyć dźwięk" : "";
  const ctaUrl = s.cta.enabled ? safeCtaUrl(s.cta.url) : "";
  const ctaText = s.cta.text.trim();
  const cta =
    ctaUrl && ctaText
      ? { t: ctaText, u: ctaUrl, s: s.cta.atSeconds, n: s.cta.newTab && !/^(#|mailto:|tel:)/i.test(ctaUrl) ? 1 : 0 }
      : null;
  const selector = s.reveal.enabled ? safeRevealSelector(s.reveal.selector) : "";
  const k = s.controls;

  const css: string[] = [];
  if (selector) {
    // Zależne od klasy, którą na <html> dodaje dopiero skrypt playera: bez JS treść strony jest widoczna.
    css.push(`html.${revealClass(selector)} :is(${cssAscii(selector)}){display:none!important}`);
  }
  if (overlayText) {
    css.push(
      `${p} .bgs-vo{display:none;position:absolute;top:0;left:0;width:100%;height:100%;z-index:8;padding:16px;cursor:pointer}`,
      `${p}.bgs-vp.bgs-st .bgs-vo{display:flex}`,
      `${p} .bgs-vi{display:flex;align-items:center;gap:12px;max-width:100%;padding:14px 22px;border-radius:12px;background:var(--bgs-pb);color:var(--bgs-ic);font:700 18px/1.3 sans-serif;text-align:left;overflow-wrap:anywhere;box-shadow:0 6px 24px rgba(0,0,0,.35)}`,
      `${p} .bgs-vi svg{width:30px;height:30px}`,
      `${p} .bgs-vo:hover .bgs-vi{filter:brightness(1.08)}`,
      `${p} .bgs-vo:focus-visible{outline-offset:-4px}`,
      `${p}.bgs-n .bgs-vi{gap:10px;padding:12px 16px;font-size:16px}`,
      `${p}.bgs-x .bgs-vi{padding:8px 12px;font-size:13px}`,
      `${p}.bgs-x .bgs-vi svg{width:22px;height:22px}`,
      // Podgląd bez dźwięku: tylko nakładka. Zanim ruszy obraz, zostaje poster z dużym play (bez spinnera).
      `${p}.bgs-vp .bgs-c,${p}.bgs-vp .bgs-sk,${p}.bgs-vp .bgs-sp,${p}.bgs-vp.bgs-st .bgs-bp{visibility:hidden}`,
      `${p}.bgs-vp.bgs-act:not(.bgs-st) .bgs-bp{opacity:1;visibility:visible;pointer-events:auto}`,
    );
  }
  if (s.resume.enabled) {
    css.push(
      `${p} .bgs-vr{position:absolute;top:0;left:0;width:100%;height:100%;z-index:12;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:12px;background:rgba(0,0,0,.6)}`,
      `${p} .bgs-vr button{flex-wrap:wrap;gap:4px 10px;width:100%;max-width:300px;min-height:48px;padding:10px 18px;border-radius:10px;font:700 16px/1.25 sans-serif}`,
      `${p} .bgs-vr .bgs-vc{background:var(--bgs-pb);color:var(--bgs-ic)}`,
      `${p} .bgs-vr .bgs-vz{background:rgba(255,255,255,.16);color:#fff}`,
      `${p} .bgs-vr button:hover{filter:brightness(1.12)}`,
      `${p} .bgs-vr small{font:400 14px/1.25 sans-serif;opacity:.9;font-variant-numeric:tabular-nums}`,
      `${p}.bgs-x .bgs-vr{gap:6px;padding:6px}`,
      `${p}.bgs-x .bgs-vr button{min-height:44px;padding:6px 10px;font-size:14px}`,
      `${p}.bgs-vq .bgs-bp,${p}.bgs-e .bgs-vr{visibility:hidden}`,
    );
  }
  if (k.hideProgress) css.push(`${p} .bgs-pr,${p} .bgs-t{display:none}`, `${p} .bgs-mu{margin-left:auto}`);
  if (k.hideSpeed) css.push(`${p} .bgs-mw:not(.bgs-qw){display:none}`);
  if (k.hideSkip) css.push(`${p} .bgs-sk{display:none}`);
  if (cta) {
    const c = `${p}+.bgs-cta`;
    // W pełnym ekranie przycisk stoi wewnątrz playera, nad paskiem kontrolek.
    const f = `${p}>.bgs-cta`;
    css.push(
      `${f}{position:absolute;left:16px;right:16px;bottom:84px;z-index:9;text-align:center;pointer-events:none}`,
      `${f} a{pointer-events:auto}`,
      `${c}{margin:16px 0 0;text-align:center;animation:bgs-in .35s ease-out}`,
      `${c} a,${f} a{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;min-height:56px;min-width:min(280px,100%);max-width:100%;margin:0;padding:14px 32px;border:0;border-radius:10px;background:${o.cssColor(s.cta.color, "#16a34a")};color:${o.cssColor(s.cta.textColor, "#ffffff")};font:700 18px/1.3 sans-serif;text-align:center;text-decoration:none;overflow-wrap:anywhere;cursor:pointer}`,
      `${c} a:hover,${f} a:hover{filter:brightness(1.08)}`,
      `${c} a:focus-visible,${f} a:focus-visible{outline:3px solid currentColor;outline-offset:-6px}`,
      `@media (max-width:640px){ ${c} a{width:100%}}`,
      `@media (prefers-reduced-motion:reduce){ ${c}{animation:none}}`,
      `@keyframes bgs-in{from{opacity:0}to{opacity:1}}`,
    );
  }

  return {
    css: css.join(""),
    wrap: !!cta,
    config: {
      v: o.videoId,
      ti: o.title,
      ap: overlayText,
      re: s.resume.enabled ? 1 : 0,
      cta,
      rv: selector ? { q: selector, s: s.reveal.atSeconds, c: revealClass(selector) } : null,
      bf: k.blockForwardSeek ? 1 : 0,
      ev: s.events.enabled ? 1 : 0,
      an: s.analytics.enabled && !o.preview ? `${o.supabaseUrl}/functions/v1/vsl-track` : "",
      pv: o.preview ? 1 : 0,
      t: VSL_TEXTS,
    },
  };
}
