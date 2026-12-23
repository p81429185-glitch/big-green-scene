import type { VslSettings } from "@/lib/vsl/types";
import { PLAYER_RUNTIME } from "./playerRuntime";
import { VSL_RUNTIME } from "./vslRuntime";
import { buildVslParts } from "./vslSnippet";

/**
 * Generator samodzielnego snippetu HTML+CSS+JS playera, wklejanego przez klientów
 * na ich strony (bez Reacta, bez zależności po stronie hosta).
 *
 * Faza 0 planu z docs/embed/02-plan-i-testy.md (+ F1.1):
 *  - poster i przycisk play widoczne od razu, spinner dopiero po kliknięciu (F0.1),
 *  - hls.js ładowany asynchronicznie i tylko gdy potrzebny (F0.2, F0.3),
 *  - „rozgrzewka" przy zbliżeniu do viewportu, segmenty dopiero po kliknięciu (F1.1),
 *  - „Ogranicz do domeny" jako bramka, bez podmiany źródła przy Mux (F0.5),
 *  - responsywny kontener, kontrolki dotykowe, fullscreen z fallbackiem iOS (F0.6–F0.8),
 *  - poster z image.mux.com dla filmów z Mux (F0.10), escapowanie wartości (F0.12).
 */

/** Przypięta wersja (jsDelivr serwuje ją jako `immutable`). Pełny build — light nie obsługuje osobnych ścieżek audio ani napisów w manifeście. */
export const HLS_JS_URL = "https://cdn.jsdelivr.net/npm/hls.js@1.5.7/dist/hls.min.js";
/**
 * SRI dla pliku wyżej (L10). Skrót policzony z pobranego pliku (412 351 B), identyczny na jsDelivr i unpkg:
 *   curl -s <HLS_JS_URL> | openssl dgst -sha384 -binary | openssl base64 -A
 * Przy zmianie wersji hls.js trzeba go policzyć od nowa — inaczej przeglądarka odrzuci skrypt (runtime spadnie do MP4).
 */
export const HLS_JS_SRI = "sha384-1B+J55elPxu+trIhW7QThjZg3evX8C5P6zjB82Xnn46RKPAXpL+vkanRSjCidsJv";

const MUX_STREAM_HOST = "https://stream.mux.com";
const MUX_IMAGE_HOST = "https://image.mux.com";

const POSTER_WIDTHS_LANDSCAPE = [640, 960, 1280, 1920];
const POSTER_WIDTHS_PORTRAIT = [360, 720, 1080];
/** Pionowy player nigdy nie jest szerszy niż 80vh * 9/16, czyli w praktyce do ok. 600 px. */
const PORTRAIT_MAX_CSS_WIDTH = 600;
/** Szacowana szerokość playera w trybie responsywnym (kolumna treści). Większe playery dostają ostrzejszy poster z JS (U9). */
const RESPONSIVE_POSTER_CSS_WIDTH = 800;
/** Limit wysokości playera jako procent wysokości okna: pion 80%, pozostałe 90% (U7). */
const MAX_VH_PORTRAIT = 80;
const MAX_VH_LANDSCAPE = 90;
/** Szerokość zapasowa, gdy kontener hosta nie nadaje szerokości (flex bez flex:1, float, inline-block) — U3. */
const FALLBACK_MIN_WIDTH = 320;

const ASPECT_RATIOS: Record<string, [number, number]> = {
  "16:9": [16, 9],
  "9:16": [9, 16],
  "1:1": [1, 1],
  "4:3": [4, 3],
};

const TEXTS = {
  pl: "Odtwórz",
  pa: "Wstrzymaj",
  mu: "Wycisz",
  um: "Włącz dźwięk",
  no: "Normalna",
  d: "Ten film nie jest dostępny na tej stronie.",
  e: "Nie udało się załadować filmu.",
  o: "Brak połączenia z internetem.",
  r: "Spróbuj ponownie",
};

export interface PlayerCodeOptions {
  brandColor: string;
  brandIconColor: string;
  brandProgressColor: string;
  brandLogoUrl: string;
  brandPlayBgColor: string;
  brandSkipBgColor: string;
  /** "responsive" albo "fixed". */
  sizeMode: string;
  embedWidth: string;
  /** Zachowane dla zgodności; wysokość wynika z proporcji filmu (F0.6). */
  embedHeight?: string;
  videoId: string;
  supabaseUrl: string;
  anonKey: string;
  thumbnailUrl: string | null;
  /** true = bez „Ogranicz do domeny". */
  skipDomainCheck: boolean;
  storagePath: string;
  muxPlaybackId?: string | null;
  muxStatus?: string | null;
  audioTrackUrl?: string | null;
  aspectRatio?: string | null;
  /** Tytuł filmu — trafia do `alt` postera i `aria-label` kontenera. */
  title?: string | null;
  /** Stały identyfikator kontenera (dialog trzyma jeden na czas życia, testy wymuszają własny). Domyślnie losowy. */
  uid?: string;
  /**
   * "high" (domyślnie) — poster z `fetchpriority="high"`: player na górze strony, poster jest zwykle elementem LCP.
   * "lazy" — `loading="lazy"`: player daleko poniżej pierwszego ekranu, poster nie konkuruje z zasobami strony (U9).
   */
  posterLoading?: "high" | "lazy";
  /** Tryb VSL. Brak albo `enabled: false` = snippet identyczny co do bajtu z wersją bez VSL. */
  vsl?: VslSettings | null;
  /** Podgląd w panelu: VSL działa, ale bez analityki, zdarzeń dla strony i localStorage. */
  vslPreview?: boolean;
}

/** Escapuje tekst do użycia w treści i atrybutach HTML; znaki spoza ASCII jako encje (snippet jest czystym ASCII). */
export function escapeHtml(value: unknown): string {
  let out = "";
  for (const ch of String(value ?? "")) {
    const code = ch.codePointAt(0) as number;
    if (ch === "&") out += "&amp;";
    else if (ch === "<") out += "&lt;";
    else if (ch === ">") out += "&gt;";
    else if (ch === '"') out += "&quot;";
    else if (ch === "'") out += "&#39;";
    else if (code < 0x20 || code > 0x7e) out += `&#${code};`;
    else out += ch;
  }
  return out;
}

/** JSON bezpieczny wewnątrz `<script>`: bez `<`, `>`, `&` i znaków spoza ASCII. */
export function toScriptJson(value: unknown): string {
  return JSON.stringify(value).replace(
    /[<>&]|[^\x20-\x7e]/g,
    (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

/** Przepuszcza tylko kolory CSS: #hex, rgb()/rgba()/hsl()/hsla() z liczbami oraz nazwy. Żadnych innych funkcji, np. url() (L19). */
function cssColor(value: unknown, fallback: string): string {
  const s = String(value ?? "").trim();
  if (s.length > 64) return fallback;
  const ok =
    /^#[0-9a-f]{3,8}$/i.test(s) ||
    /^[a-z]{3,30}$/i.test(s) ||
    /^(rgb|hsl)a?\((?:[\d\s.,%/+-]|deg|none)+\)$/i.test(s);
  return ok ? s : fallback;
}

/** Względna luminancja (WCAG) koloru #rgb, #rrggbb albo rgb()/rgba() bez przezroczystości; null, gdy nie da się jej policzyć. */
function luminance(color: string): number | null {
  const s = color.trim().toLowerCase();
  let rgb: number[] | null = null;
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(s);
  const fn = /^rgba?\(\s*(\d+)\s*[,\s]\s*(\d+)\s*[,\s]\s*(\d+)\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/.exec(s);
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/./g, "$&$&") : hex[1];
    rgb = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else if (fn) {
    const alpha = fn[4] === undefined ? 1 : Number(fn[4]) / (fn[5] ? 100 : 1);
    if (alpha >= 0.9) rgb = [fn[1], fn[2], fn[3]].map(Number);
  }
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => {
    const x = Math.min(255, c) / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Kolor czytelny na ciemnym gradiencie (kontrast z czernią ≥ ok. 4,5:1); inaczej wartość zapasowa. */
function onDark(color: string, fallback: string): string {
  const l = luminance(color);
  return l !== null && l >= 0.18 ? color : fallback;
}

/** Przepuszcza tylko adresy http(s), względne do hosta i data:image. */
function safeUrl(value: unknown): string {
  const s = String(value ?? "").trim();
  if (/^(https?:)?\/\//i.test(s) || /^\/[^/]/.test(s) || /^data:image\//i.test(s)) return s;
  return "";
}

/** encodeURIComponent, które nie rzuca URIError na niepoprawnym Unicode (samotny surogat) — zwraca wtedy "" (L21). */
function encodeSegment(value: string): string {
  try {
    return encodeURIComponent(value);
  } catch {
    return "";
  }
}

function isMuxReady(playbackId?: string | null, status?: string | null): playbackId is string {
  return !!playbackId && status === "ready" && !!encodeSegment(playbackId);
}

/**
 * Miniatura z Mux Image API w zadanej szerokości (zachowuje proporcje filmu).
 * `time=1` — ten sam kadr co miniatura w aplikacji (useVideoStore: 1. sekunda);
 * bez tego Mux bierze środek filmu i przed startem widać „inną scenę".
 */
export function muxPosterUrl(playbackId: string, width: number): string {
  return `${MUX_IMAGE_HOST}/${encodeSegment(playbackId)}/thumbnail.webp?width=${width}&time=1`;
}

/**
 * Normalizuje wpis „Ogranicz do domeny" do samego hosta, tak jak porównuje go
 * edge function (`hostname === domena || hostname.endsWith("." + domena)`).
 * Zwraca "" dla wpisu, z którego nie da się wyciągnąć hosta.
 *
 *  - wiodące `www.` jest usuwane: wpis skopiowany z paska adresu dopuszcza też domenę bez www (L16),
 *  - sama końcówka („pl", „com") i same cyfry są odrzucane — dopuszczałyby zbyt wiele (L17).
 */
export function normalizeDomain(input: string | null | undefined): string {
  let s = String(input ?? "").trim().toLowerCase();
  if (!s) return "";
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(s)) s = "http://" + s.replace(/^\/+/, "");
  s = s.replace("://*.", "://");
  let host = "";
  try {
    host = new URL(s).hostname;
  } catch {
    return "";
  }
  host = host.replace(/\.$/, "");
  const label = "[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?";
  if (!new RegExp(`^${label}(\\.${label})*$`).test(host) || host.length > 253) return "";
  if (host === "localhost") return host;
  if (!host.includes(".")) return "";
  if (/^[\d.]+$/.test(host)) {
    // WHATWG URL zamienia „1234" na adres 0.0.4.210 — adres IP przyjmujemy tylko wpisany wprost.
    const typed = s
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
      .split(/[/?#]/)[0]
      .replace(/^.*@/, "")
      .replace(/:\d*$/, "")
      .replace(/\.$/, "");
    return typed === host ? host : "";
  }
  return host.replace(/^www\.(?=[^.]+\.)/, "");
}

/** Proporcje kontenera dla wartości `videos.aspect_ratio`; nieznane i błędne → 16:9. */
export function playerAspect(aspectRatio: string | null | undefined): [number, number] {
  const key = aspectRatio || "16:9";
  return Object.prototype.hasOwnProperty.call(ASPECT_RATIOS, key) ? ASPECT_RATIOS[key] : ASPECT_RATIOS["16:9"];
}

/** Szerokość w trybie „Stały rozmiar": 120–7680 px (zaokrąglona); 0 = wartość nie do przyjęcia (generator użyje 640). */
export function fixedPlayerWidth(value: unknown): number {
  const parsed = Math.round(Number(value));
  return Number.isFinite(parsed) && parsed >= 120 ? Math.min(parsed, 7680) : 0;
}

/**
 * Lista domen z pola „Ogranicz do domeny": wpisy rozdzielone przecinkami, średnikami albo białymi znakami.
 * `invalid` = pierwszy wpis, którego nie da się zamienić na host (dialog pokazuje wtedy błąd).
 */
export function normalizeDomainList(input: string | null | undefined): { domains: string[]; invalid: string } {
  const domains: string[] = [];
  let invalid = "";
  for (const part of String(input ?? "").split(/[\s,;]+/)) {
    if (!part) continue;
    const host = normalizeDomain(part);
    if (!host) invalid = invalid || part;
    else if (!domains.includes(host)) domains.push(host);
  }
  return { domains, invalid };
}

/** Losowy identyfikator kontenera playera (`p` + 8 znaków). */
export function newPlayerUid(): string {
  return "p" + Math.random().toString(36).slice(2, 10).padEnd(8, "0");
}

function playerCss(p: string, posterFit: string, padPercent: number): string {
  const fullscreen =
    "{width:100%!important;height:100%!important;max-width:none!important;max-height:none!important;margin:0!important;border-radius:0!important;aspect-ratio:auto!important}";
  // Większe kontrolki w pełnym ekranie (U22). Dwa razy, bo nieznany selektor unieważnia całą regułę.
  const fsRules = (fs: string) =>
    `${p}${fs}${fullscreen}` +
    `${p}${fs} .bgs-b{min-width:48px;height:48px;font-size:14px}` +
    `${p}${fs} .bgs-b svg{width:22px;height:22px}` +
    `${p}${fs} .bgs-t{font-size:14px}`;
  // Po „{" zawsze spacja przed selektorem z „#": sekwencja „{#" otwiera komentarz w Twig/Jinja/Nunjucks/HubL (L20).
  return [
    `${p},${p} *{box-sizing:border-box}`,
    `${p}{-webkit-tap-highlight-color:transparent;touch-action:manipulation;line-height:1;color:var(--bgs-ic);-webkit-user-select:none;user-select:none}`,
    // Przeglądarki bez CSS aspect-ratio (Safari/iOS ≤ 14, Chrome < 88): wysokość z paddingu, bo dzieci są absolutne (L9).
    `@supports not (aspect-ratio:1/1){ ${p}::before{content:"";display:block;padding-top:${padPercent}%}}`,
    `${p} .bgs-v,${p} .bgs-ps{position:absolute;top:0;left:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;border-radius:0;box-shadow:none;display:block}`,
    `${p} .bgs-v{object-fit:contain;cursor:pointer;background:transparent}`,
    // Kursor znika razem z kontrolkami w trakcie odtwarzania (także w pełnym ekranie).
    `${p}.bgs-st.bgs-act:not(.bgs-on) .bgs-v{cursor:none}`,
    `${p} .bgs-ps{object-fit:${posterFit};pointer-events:none;z-index:1;background:#000;transition:opacity .25s}`,
    `${p}.bgs-st .bgs-ps{opacity:0;visibility:hidden}`,
    `${p} .bgs-lg{position:absolute;top:12px;right:12px;width:auto;height:30px;max-width:40%;margin:0;padding:0;border:0;box-shadow:none;z-index:10;pointer-events:none}`,
    `${p} button{-webkit-appearance:none;appearance:none;display:flex;align-items:center;justify-content:center;width:auto;height:auto;min-width:0;min-height:0;margin:0;padding:0;border:0;border-radius:0;background:none;box-shadow:none;color:inherit;font:inherit;line-height:1;letter-spacing:0;text-transform:none;text-shadow:none;cursor:pointer}`,
    `${p} svg{display:block;flex:none;pointer-events:none}`,
    // Duży przycisk play: po starcie odtwarzania znika także z kolejności Tab (visibility), nie tylko wizualnie (U5).
    `${p} .bgs-bp{position:absolute;top:50%;left:50%;width:64px;height:64px;margin:-32px 0 0 -32px;border-radius:50%;background:var(--bgs-pb);z-index:6;transition:opacity .2s,visibility .2s}`,
    `${p} .bgs-bp svg{width:28px;height:28px}`,
    `${p}.bgs-act .bgs-bp{opacity:0;visibility:hidden;pointer-events:none}`,
    `${p} .bgs-sp{display:none;position:absolute;top:50%;left:50%;width:48px;height:48px;margin:-24px 0 0 -24px;border:3px solid rgba(255,255,255,.35);border-top-color:var(--bgs-ic);border-radius:50%;z-index:6;pointer-events:none;animation:bgs-spin .8s linear infinite}`,
    `${p}.bgs-busy .bgs-sp{display:block}`,
    `@keyframes bgs-spin{to{transform:rotate(360deg)}}`,
    // Przyciski ±15 s: przed pierwszym odtworzeniem niedostępne (także dla Tab), potem pokazywane z kontrolkami.
    `${p} .bgs-sk{position:absolute;top:50%;width:44px;height:44px;margin-top:-22px;border-radius:50%;background:var(--bgs-sb);z-index:5;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .3s}`,
    `${p} .bgs-sk svg{width:18px;height:18px}`,
    `${p} .bgs-skb{left:15%}`,
    `${p} .bgs-skf{right:15%}`,
    `${p}.bgs-st .bgs-sk{visibility:visible}`,
    `${p}.bgs-on.bgs-st .bgs-sk{opacity:1;pointer-events:auto}`,
    // Pasek kontrolek: niewidoczny i nieosiągalny do pierwszego kliknięcia play (klasa bgs-go) — przed startem jest tylko duży przycisk (U5, U14).
    `${p} .bgs-c{position:absolute;left:0;right:0;bottom:0;z-index:7;display:flex;align-items:center;gap:2px;padding:0 8px;background:var(--bgs-bar);font:12px/1 sans-serif;opacity:0;visibility:hidden;pointer-events:none;transition:opacity .3s}`,
    `${p}.bgs-go .bgs-c{visibility:visible}`,
    `${p}.bgs-on.bgs-go .bgs-c{opacity:1;pointer-events:auto}`,
    `${p} .bgs-b{flex:none;min-width:36px;height:36px;padding:0 4px;border-radius:4px;font:600 11px/1 sans-serif}`,
    `${p} .bgs-b svg{width:18px;height:18px}`,
    `${p} .bgs-i2,${p} .bgs-xm{display:none}`,
    `${p}.bgs-act .bgs-i1{display:none}`,
    `${p}.bgs-act .bgs-i2{display:block}`,
    `${p}.bgs-mut .bgs-wv{display:none}`,
    `${p}.bgs-mut .bgs-xm{display:block}`,
    `${p} .bgs-t{flex:none;min-width:80px;padding:0 4px;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}`,
    // Pasek postępu: tor liczony z koloru ikon (widoczny także przy jasnym pasku — U19), uchwyt przy hover/przeciąganiu/dotyku (U10).
    `${p} .bgs-pr{position:relative;flex:1 1 40px;min-width:0;height:24px;margin:0 4px;display:flex;align-items:center;cursor:pointer;touch-action:none}`,
    `${p} .bgs-pt{position:relative;width:100%;height:4px;border-radius:2px;pointer-events:none}`,
    `${p} .bgs-pt::before{content:"";position:absolute;top:0;left:0;right:0;bottom:0;border-radius:2px;background:currentColor;opacity:.3}`,
    `${p} .bgs-pf{position:relative;width:0;height:100%;border-radius:2px;background:var(--bgs-pg)}`,
    `${p} .bgs-pf::after{content:"";position:absolute;top:50%;right:-6px;width:12px;height:12px;margin-top:-6px;border-radius:50%;background:inherit;transform:scale(0);transition:transform .1s}`,
    `${p} .bgs-pr:hover .bgs-pf::after,${p}.bgs-dr .bgs-pf::after{transform:scale(1)}`,
    `${p}.bgs-dr .bgs-pt{height:6px}`,
    `${p} .bgs-vol{flex:none;width:60px;height:4px;margin:0 4px;padding:0;cursor:pointer;accent-color:var(--bgs-pg)}`,
    `${p} .bgs-mw{position:relative;flex:none}`,
    `${p} .bgs-m{display:none;position:absolute;bottom:100%;right:0;min-width:104px;max-height:200px;overflow-y:auto;padding:4px 0;background:rgba(0,0,0,.9);border-radius:6px;z-index:20}`,
    `${p} .bgs-m.bgs-o{display:block}`,
    `${p} .bgs-mi{display:block;width:100%;height:30px;padding:0 12px;color:#fff;font:11px/30px sans-serif;text-align:left;white-space:nowrap}`,
    `${p} .bgs-mi:hover{background:rgba(255,255,255,.15)}`,
    // Bieżący wybór w menu (U12): pogrubienie, tło i „ptaszek" narysowany ramką (bez znaków spoza ASCII).
    `${p} .bgs-mi.bgs-sel{font-weight:700;background:rgba(255,255,255,.2)}`,
    `${p} .bgs-mi.bgs-sel::after{content:"";display:inline-block;width:4px;height:8px;margin:0 0 2px 8px;border:solid #fff;border-width:0 2px 2px 0;transform:rotate(45deg)}`,
    // ── wąski player (< 480 px, czyli każdy telefon w pionie) — U2 ──
    // Zamiast pełnego bloku w kolorze marki: przezroczysty gradient, postęp nad rzędem przycisków, kolor marki na wypełnieniu postępu i ▶.
    `${p}.bgs-n .bgs-c{flex-wrap:wrap;gap:0;padding:6px 4px 0;background:linear-gradient(to top,rgba(0,0,0,.8),rgba(0,0,0,.5) 60%,rgba(0,0,0,0));color:var(--bgs-ni)}`,
    `${p}.bgs-n .bgs-pr{order:-1;flex:1 0 100%;height:14px;margin:0;padding:0 8px}`,
    `${p}.bgs-n .bgs-pf{background:var(--bgs-np)}`,
    `${p}.bgs-n .bgs-vol{display:none}`,
    `${p}.bgs-n .bgs-mu{margin-left:auto}`,
    // Menu na całą szerokość nad paskiem, pozycje w rzędach (10 prędkości = 2 rzędy zamiast przewijanej listy) — U12.
    `${p}.bgs-n .bgs-mw{position:static}`,
    `${p}.bgs-n .bgs-m{left:4px;right:4px;min-width:0;padding:4px}`,
    `${p}.bgs-n .bgs-m.bgs-o{display:flex;flex-wrap:wrap}`,
    `${p}.bgs-n .bgs-mi{flex:1 0 20%;width:auto;padding:0 2px;border-radius:4px;text-align:center}`,
    `${p}.bgs-n .bgs-qm .bgs-mi{flex-basis:33%}`,
    `${p}.bgs-n .bgs-mi.bgs-sel::after{display:none}`,
    `${p}.bgs-n .bgs-mi[data-s]{font-size:0}`,
    `${p}.bgs-n .bgs-mi[data-s]::before{content:attr(data-s);font-size:12px}`,
    // Po starcie środkowe przyciski i spinner stoją nad paskiem, a nie pod nim (▶ nie nachodzi na pasek przy ≤ 320 px).
    `${p}.bgs-n.bgs-st .bgs-bp,${p}.bgs-n.bgs-st .bgs-sk,${p}.bgs-n.bgs-st .bgs-sp{top:calc(50% - 28px)}`,
    `${p}.bgs-x .bgs-t{display:none}`,
    `${p}.bgs-x .bgs-bp{width:48px;height:48px;margin:-24px 0 0 -24px}`,
    `${p}.bgs-x .bgs-bp svg{width:22px;height:22px}`,
    `${p}.bgs-xx .bgs-mw,${p}.bgs-xx .bgs-sk{display:none}`,
    // Dotyk: cele 44 px (w wąskim playerze 44×40, żeby pasek zajmował 60 px zamiast 70). Pasek postępu dostaje strefę chwytu
    // 42–44 px wysuniętą NAD pasek (nie powiększa zasłoniętego obszaru) — U10.
    `@media (pointer:coarse){ ${p} .bgs-b{min-width:44px;height:44px}${p}.bgs-n .bgs-b{height:40px}${p} .bgs-vol{display:none}${p} .bgs-mi{height:44px;line-height:44px;font-size:13px}${p} .bgs-pr{height:44px}${p}.bgs-n .bgs-pr::before{content:"";position:absolute;left:0;right:0;top:-24px;bottom:-4px}${p} .bgs-pf::after{transform:scale(1)}${p}.bgs-n .bgs-mi[data-s]::before{font-size:13px}}`,
    fsRules(":fullscreen"),
    fsRules(":-webkit-full-screen"),
    `${p} .bgs-er{position:absolute;top:0;left:0;right:0;bottom:0;z-index:30;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:16px;background:rgba(0,0,0,.85);color:#bbb;font:14px/1.4 sans-serif;text-align:center}`,
    `${p} .bgs-rb{min-height:44px;margin-top:12px;padding:0 20px;border-radius:4px;background:var(--bgs-bar);color:var(--bgs-ic);font:13px/1 sans-serif}`,
    // Pod komunikatem błędu kontrolki nie prześwitują i nie łapią fokusu (U18).
    `${p}.bgs-e .bgs-c,${p}.bgs-e .bgs-sk,${p}.bgs-e .bgs-bp,${p}.bgs-e .bgs-sp{visibility:hidden}`,
    // Wyraźny pierścień fokusu na każdym tle (osobna reguła: starsze przeglądarki bez :focus-visible ją pominą).
    `${p} :focus-visible{outline:2px solid #fff;outline-offset:1px;box-shadow:0 0 0 4px rgba(0,0,0,.55)}`,
  ].join("");
}

const ICON = {
  play: `<polygon points="5,3 19,12 5,21"/>`,
  pause: `<rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/>`,
  back: `<path d="M1 4v6h6"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>`,
  fwd: `<path d="M23 4v6h-6"/><path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10"/>`,
  num15: `<text x="12" y="16" text-anchor="middle" fill="currentColor" stroke="none" font-size="8" font-family="sans-serif">15</text>`,
  volume: `<polygon points="11,5 6,9 2,9 2,15 6,15 11,19"/><path class="bgs-wv" d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/><path class="bgs-xm" d="M16 9l6 6M22 9l-6 6"/>`,
  fullscreen: `<polyline points="15,3 21,3 21,9"/><polyline points="9,21 3,21 3,15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>`,
};

function svgFill(body: string, size: number, cls = ""): string {
  return `<svg${cls ? ` class="${cls}"` : ""} width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${body}</svg>`;
}

function svgStroke(body: string, size: number): string {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">${body}</svg>`;
}

/** Kolory brandingu z opcji generatora (podzbiór `PlayerCodeOptions`). */
export type PlayerBrandColors = Pick<
  PlayerCodeOptions,
  "brandColor" | "brandIconColor" | "brandProgressColor" | "brandPlayBgColor" | "brandSkipBgColor"
>;

/**
 * Zmienne CSS `--bgs-*` kontenera playera dla podanych kolorów, w kolejności zapisu w atrybucie `style`.
 * Jedno źródło dla generatora i dla podglądu w dialogu osadzania: podgląd podmienia same zmienne
 * w działającej ramce (bez przeładowania playera), więc wartości muszą być dokładnie te same co w snippecie.
 */
export function playerBrandVars(colors: PlayerBrandColors): Array<[string, string]> {
  const iconColor = cssColor(colors.brandIconColor, "#ffffff");
  const progressColor = cssColor(colors.brandProgressColor, "#ffffff");
  const barColor = cssColor(colors.brandColor, "#16a34a");
  return [
    ["--bgs-bar", barColor],
    ["--bgs-ic", iconColor],
    ["--bgs-pg", progressColor],
    ["--bgs-pb", cssColor(colors.brandPlayBgColor, "rgba(22,163,74,0.8)")],
    ["--bgs-sb", cssColor(colors.brandSkipBgColor, "rgba(0,0,0,0.45)")],
    // Wąski player ma ciemny gradient zamiast paska w kolorze marki — ikony i postęp muszą być na nim czytelne (U2, U19).
    ["--bgs-ni", onDark(iconColor, "#fff")],
    ["--bgs-np", onDark(progressColor, onDark(barColor, "#fff"))],
  ];
}

/**
 * Snippet bez wartości zmiennych `--bgs-*` — do sprawdzenia, czy dwa snippety różnią się tylko kolorami
 * (wtedy podgląd nie musi przeładowywać ramki).
 */
export function stripPlayerBrandVars(code: string): string {
  return code.replace(/--bgs-[a-z]{2,3}:[^;"]*/g, "");
}

export function generatePlayerCode(options: PlayerCodeOptions): string {
  const uid = options.uid && /^[a-zA-Z][\w-]*$/.test(options.uid) ? options.uid : newPlayerUid();
  const p = `#${uid}`;

  const muxReady = isMuxReady(options.muxPlaybackId, options.muxStatus);
  const restricted = !options.skipDomainCheck;
  const hlsSrc = muxReady ? `${MUX_STREAM_HOST}/${encodeSegment(options.muxPlaybackId as string)}.m3u8` : "";
  // Przy „Ogranicz do domeny" publiczny URL pliku nie trafia do snippetu — źródło (albo fallback) daje bramka.
  const directUrl =
    options.storagePath && !restricted
      ? `${options.supabaseUrl}/storage/v1/object/public/videos/${options.storagePath}`
      : "";

  // --- proporcje i rozmiar kontenera (F0.6) ---
  const [arW, arH] = playerAspect(options.aspectRatio);
  const portrait = arH > arW;
  const fixed = options.sizeMode === "fixed";
  const fixedWidth = fixedPlayerWidth(options.embedWidth) || 640;
  const base = fixed ? `${fixedWidth}px` : "100%";
  // Player nigdy nie jest wyższy niż okno: pion do 80% wysokości ekranu, pozostałe proporcje do 90% (U7).
  // Na telefonie w pionie limit nie działa (szerokość kolumny jest mniejsza), więc player zajmuje pełną szerokość.
  const heightCap = `calc(${portrait ? MAX_VH_PORTRAIT : MAX_VH_LANDSCAPE}vh * ${arW} / ${arH})`;
  // Wyśrodkowanie tylko tam, gdzie limit może zwęzić player względem kontenera; stały rozmiar poziomy zostaje przy lewej krawędzi.
  const widthCss = `width:${base};width:min(${base},${heightCap});${portrait || !fixed ? "margin-left:auto;margin-right:auto;" : ""}`;

  const vars = playerBrandVars(options)
    .map(([name, value]) => `${name}:${value}`)
    .join(";");
  const rootStyle = `position:relative;${widthCss}max-width:100%;aspect-ratio:${arW}/${arH};background:#000;border-radius:8px;overflow:hidden;font-family:sans-serif;direction:ltr;${vars}`;

  // --- poster (F0.1, F0.10) ---
  const title = String(options.title ?? "").trim();
  const alt = escapeHtml(title);
  // Player na górze strony: poster jest zwykle elementem LCP. Daleko poniżej — lepiej nie konkurować z zasobami strony (U9).
  const posterLoad = options.posterLoading === "lazy" ? `loading="lazy"` : `fetchpriority="high"`;
  let posterHtml = "";
  let posterFit = "contain";
  let posterCssWidth = 0;
  if (muxReady) {
    const widths = portrait ? POSTER_WIDTHS_PORTRAIT : POSTER_WIDTHS_LANDSCAPE;
    const id = options.muxPlaybackId as string;
    const srcset = widths.map((w) => `${muxPosterUrl(id, w)} ${w}w`).join(", ");
    // Realistyczna szerokość zamiast „100vw": na desktopie player to zwykle kolumna treści, nie całe okno.
    // Gdy player okaże się szerszy, runtime podniesie `sizes` do faktycznej szerokości (pole `pw` konfiguracji).
    posterCssWidth = portrait
      ? Math.min(fixed ? fixedWidth : PORTRAIT_MAX_CSS_WIDTH, PORTRAIT_MAX_CSS_WIDTH)
      : fixed
        ? fixedWidth
        : RESPONSIVE_POSTER_CSS_WIDTH;
    const sizes = `(max-width: ${posterCssWidth}px) 100vw, ${posterCssWidth}px`;
    posterHtml = `<img class="bgs-ps" src="${escapeHtml(muxPosterUrl(id, widths[1]))}" srcset="${escapeHtml(srcset)}" sizes="${sizes}" alt="${alt}" ${posterLoad} decoding="async">`;
  } else {
    const thumb = safeUrl(options.thumbnailUrl);
    if (thumb) {
      // Miniatura ze Storage to kadr rozciągnięty do 320x180 — `fill` przywraca proporcje filmu.
      posterFit = "fill";
      posterHtml = `<img class="bgs-ps" src="${escapeHtml(thumb)}" alt="${alt}" ${posterLoad} decoding="async">`;
    }
  }

  const logoUrl = safeUrl(options.brandLogoUrl);
  const logoHtml = logoUrl ? `<img class="bgs-lg" src="${escapeHtml(logoUrl)}" alt="">` : "";

  const audioUrl = safeUrl(options.audioTrackUrl);
  const audioHtml = audioUrl ? `<audio class="bgs-a" src="${escapeHtml(audioUrl)}" preload="none"></audio>` : "";

  const vsl = buildVslParts(options.vsl, {
    uid,
    videoId: options.videoId,
    title,
    supabaseUrl: options.supabaseUrl,
    preview: options.vslPreview === true,
    cssColor,
  });

  const config = {
    id: uid,
    hls: hlsSrc,
    src: directUrl,
    gate: restricted
      ? { u: `${options.supabaseUrl}/functions/v1/get-embed-url`, k: options.anonKey, v: options.videoId }
      : null,
    lib: HLS_JS_URL,
    sri: HLS_JS_SRI,
    // Szerokość zapasowa dla kontenera bez szerokości (tylko tryb responsywny — stały ma własną).
    mw: fixed ? "" : portrait ? `min(${FALLBACK_MIN_WIDTH}px,${heightCap})` : `${FALLBACK_MIN_WIDTH}px`,
    pw: posterCssWidth,
    t: TEXTS,
    ...(vsl ? { vsl: vsl.config } : {}),
  };

  const ariaLabel = escapeHtml(title ? `Odtwarzacz wideo: ${title}` : "Odtwarzacz wideo");
  const t = (s: string) => escapeHtml(s);
  const padPercent = +((arH / arW) * 100).toFixed(4);

  // Otoczka tylko pod CTA: przycisk staje pod playerem, a układ strony hosta nadal widzi jeden element.
  const wrapWidth = fixed && !portrait ? base : "100%";

  return [
    vsl?.wrap ? `<div class="bgs-wrap" style="width:${wrapWidth};max-width:100%">` : "",
    `<div id="${uid}" class="bgs-player" role="region" aria-label="${ariaLabel}" style="${escapeHtml(rootStyle)}">`,
    `<style>${playerCss(p, posterFit, padPercent)}${vsl ? vsl.css : ""}</style>`,
    `<video class="bgs-v" playsinline webkit-playsinline preload="none"${audioHtml ? " muted" : ""}></video>`,
    audioHtml,
    posterHtml,
    logoHtml,
    `<button type="button" class="bgs-sk bgs-skb" aria-label="${t("Cofnij 15 sekund")}">${svgStroke(ICON.back + ICON.num15, 18)}</button>`,
    `<button type="button" class="bgs-sk bgs-skf" aria-label="${t("Do przodu 15 sekund")}">${svgStroke(ICON.fwd + ICON.num15, 18)}</button>`,
    `<button type="button" class="bgs-bp" aria-label="${t(TEXTS.pl)}">${svgFill(ICON.play, 28)}</button>`,
    `<div class="bgs-sp" aria-hidden="true"></div>`,
    `<div class="bgs-c">`,
    `<button type="button" class="bgs-b bgs-pl" aria-label="${t(TEXTS.pl)}">${svgFill(ICON.play, 18, "bgs-i1")}${svgFill(ICON.pause, 18, "bgs-i2")}</button>`,
    // Długość filmu dopisuje runtime, gdy ją pozna (bez „0:00 / 0:00" — U14).
    `<span class="bgs-t">0:00</span>`,
    `<div class="bgs-pr" role="slider" tabindex="0" aria-label="${t("Postęp odtwarzania")}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="bgs-pt"><div class="bgs-pf"></div></div></div>`,
    `<button type="button" class="bgs-b bgs-mu" aria-label="${t(TEXTS.mu)}">${svgStroke(ICON.volume, 18)}</button>`,
    `<input type="range" class="bgs-vol" min="0" max="1" step="0.05" value="1" aria-label="${t("Głośność")}">`,
    `<div class="bgs-mw"><button type="button" class="bgs-b bgs-sb" aria-label="${t("Prędkość odtwarzania")}" aria-haspopup="true" aria-expanded="false">1x</button><div class="bgs-m bgs-sm" role="menu"></div></div>`,
    `<div class="bgs-mw bgs-qw" style="display:none"><button type="button" class="bgs-b bgs-qb" aria-label="${t("Jakość")}" aria-haspopup="true" aria-expanded="false">Auto</button><div class="bgs-m bgs-qm" role="menu"></div></div>`,
    `<button type="button" class="bgs-b bgs-fs" aria-label="${t("Pełny ekran")}">${svgStroke(ICON.fullscreen, 18)}</button>`,
    `</div>`,
    `<script>(function(C){\n${PLAYER_RUNTIME}${vsl ? `\n${VSL_RUNTIME}` : ""}\n})(${toScriptJson(config)});</script>`,
    `</div>`,
    vsl?.wrap ? `</div>` : "",
  ]
    .filter(Boolean)
    // Bez znaków nowej linii między elementami: edytory CMS (np. wpautop) nie wstrzykną <br>/<p> do środka playera.
    .join("");
}

export interface PopoverCodeOptions {
  videoUrl: string;
  thumbnailUrl: string | null;
  muxPlaybackId?: string | null;
  muxStatus?: string | null;
  /** "thumbnail" albo "textlink". */
  mode: string;
  width: string;
  height: string;
  responsive: boolean;
  text: string;
}

/** Zakładka „Popover": link z miniaturą albo tekstem. Bez miniatury nie wstawia już `<img src="…mp4">` (P25). */
export function generatePopoverCode(options: PopoverCodeOptions): string {
  const href = escapeHtml(safeUrl(options.videoUrl));
  const open = `<a href="${href}" target="_blank" rel="noopener">`;
  const textLink = `${open}${escapeHtml(options.text || "Kliknij, aby obejrzeć wideo")}</a>`;
  if (options.mode !== "thumbnail") return textLink;

  const width = Math.max(1, Math.round(Number(options.width)) || 150);
  const height = Math.max(1, Math.round(Number(options.height)) || 84);
  const thumb =
    safeUrl(options.thumbnailUrl) ||
    (isMuxReady(options.muxPlaybackId, options.muxStatus) ? muxPosterUrl(options.muxPlaybackId, 640) : "");
  if (!thumb) return textLink;

  const src = escapeHtml(thumb);
  // Atrybuty width/height rezerwują miejsce (proporcje) także w wariancie responsywnym — brak przesunięcia układu (L27).
  return options.responsive
    ? `${open}\n  <img src="${src}" width="${width}" height="${height}" style="width:100%;max-width:${width}px;height:auto;" alt="Wideo" />\n</a>`
    : `${open}\n  <img src="${src}" width="${width}" height="${height}" alt="Wideo" />\n</a>`;
}
