/**
 * Wspólny kontrakt trybu VSL (player ↔ panel ustawień ↔ analityka).
 * Zasada nadrzędna: `enabled: false` = snippet embed identyczny co do bajtu z wersją bez VSL.
 */
export interface VslSettings {
  enabled: boolean;
  /** Start bez dźwięku po wejściu playera w ekran; kliknięcie nakładki włącza dźwięk i cofa film do początku. */
  autoplay: { enabled: boolean; text: string };
  /** Powracający widz: „Kontynuuj” albo „Od początku”. */
  resume: { enabled: boolean };
  /** Przycisk pod filmem (na stronie hosta), pokazywany od podanej sekundy filmu. */
  cta: {
    enabled: boolean;
    text: string;
    url: string;
    atSeconds: number;
    color: string;
    textColor: string;
    newTab: boolean;
  };
  /** Elementy strony hosta (selektor CSS) ukryte do podanej sekundy filmu, np. sekcja z ceną. */
  reveal: { enabled: boolean; selector: string; atSeconds: number };
  /** Ograniczenia sterowania. */
  controls: { hideProgress: boolean; hideSpeed: boolean; hideSkip: boolean; blockForwardSeek: boolean };
  /** Zdarzenia dla strony hosta: CustomEvent + dataLayer (GTM) + fbq trackCustom, jeśli są na stronie. */
  events: { enabled: boolean };
  /** Anonimowa analityka do funkcji `vsl-track`. */
  analytics: { enabled: boolean };
}

export const DEFAULT_VSL_SETTINGS: VslSettings = {
  enabled: false,
  autoplay: { enabled: true, text: "Kliknij, aby włączyć dźwięk" },
  resume: { enabled: true },
  cta: {
    enabled: false,
    text: "Umów rozmowę",
    url: "",
    atSeconds: 60,
    color: "#16a34a",
    textColor: "#ffffff",
    newTab: false,
  },
  reveal: { enabled: false, selector: "", atSeconds: 60 },
  controls: { hideProgress: false, hideSpeed: true, hideSkip: true, blockForwardSeek: false },
  events: { enabled: true },
  analytics: { enabled: true },
};

/** Liczba kubełków retencji: kubełek i = i-ty procent filmu (0–99). */
export const VSL_BUCKETS = 100;

/**
 * Treść POST do `${supabaseUrl}/functions/v1/vsl-track` (JSON wysyłany jako text/plain, sendBeacon albo fetch keepalive —
 * bez preflightu i bez nagłówków autoryzacji). Każda wysyłka niesie pełny, narastający stan sesji, więc serwer
 * scala przez OR/max i kolejność ani powtórzenia nie mają znaczenia.
 */
export interface VslTrackPayload {
  /** id filmu (uuid) */
  v: string;
  /** id sesji = jedno załadowanie playera (uuid) */
  s: string;
  /** losowy id przeglądarki z localStorage; "" gdy niedostępny */
  n: string;
  /** flagi: odtworzono (także bez dźwięku), włączono dźwięk/start z dźwiękiem, pokazano CTA, kliknięto CTA, obejrzano do końca */
  p: 0 | 1;
  u: 0 | 1;
  cs: 0 | 1;
  cc: 0 | 1;
  f: 0 | 1;
  /** VSL_BUCKETS znaków "0"/"1": obejrzane kubełki */
  w: string;
  /** długość filmu w sekundach (0 = nieznana) */
  d: number;
  /** host strony osadzenia, utm_source, utm_campaign (max 100 znaków każdy), typ urządzenia */
  h: string;
  us: string;
  uc: string;
  dv: "m" | "d";
}

function bool(v: unknown, d: boolean): boolean {
  return typeof v === "boolean" ? v : d;
}
function str(v: unknown, d: string, max: number): string {
  return typeof v === "string" ? v.slice(0, max) : d;
}
function sec(v: unknown, d: number): number {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 86400) : d;
}
function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Uzupełnia braki domyślnymi i odrzuca złe typy (dane z bazy/localStorage). Escapowanie i walidacja URL/koloru należą do generatora. */
export function normalizeVslSettings(raw: unknown): VslSettings {
  const D = DEFAULT_VSL_SETTINGS;
  const r = obj(raw);
  const a = obj(r.autoplay), re = obj(r.resume), c = obj(r.cta), rv = obj(r.reveal);
  const k = obj(r.controls), e = obj(r.events), an = obj(r.analytics);
  return {
    enabled: bool(r.enabled, D.enabled),
    autoplay: { enabled: bool(a.enabled, D.autoplay.enabled), text: str(a.text, D.autoplay.text, 120) },
    resume: { enabled: bool(re.enabled, D.resume.enabled) },
    cta: {
      enabled: bool(c.enabled, D.cta.enabled),
      text: str(c.text, D.cta.text, 120),
      url: str(c.url, D.cta.url, 2000),
      atSeconds: sec(c.atSeconds, D.cta.atSeconds),
      color: str(c.color, D.cta.color, 64),
      textColor: str(c.textColor, D.cta.textColor, 64),
      newTab: bool(c.newTab, D.cta.newTab),
    },
    reveal: {
      enabled: bool(rv.enabled, D.reveal.enabled),
      selector: str(rv.selector, D.reveal.selector, 300),
      atSeconds: sec(rv.atSeconds, D.reveal.atSeconds),
    },
    controls: {
      hideProgress: bool(k.hideProgress, D.controls.hideProgress),
      hideSpeed: bool(k.hideSpeed, D.controls.hideSpeed),
      hideSkip: bool(k.hideSkip, D.controls.hideSkip),
      blockForwardSeek: bool(k.blockForwardSeek, D.controls.blockForwardSeek),
    },
    events: { enabled: bool(e.enabled, D.events.enabled) },
    analytics: { enabled: bool(an.enabled, D.analytics.enabled) },
  };
}
