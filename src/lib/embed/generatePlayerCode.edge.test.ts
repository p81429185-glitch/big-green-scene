/* eslint-disable @typescript-eslint/no-explicit-any -- atrapy przeglądarki i dostęp do pól spoza typów DOM */
/**
 * Testy przypadków granicznych generatora embedu i runtime'u playera (QA logiki).
 *
 * Raport ze znaleziskami: docs/embed/03-testy-logika.md (ID L1, L2, … w nazwach testów).
 *
 * Konwencja:
 *  - `it(...)`  — zachowanie sprawdzone i poprawne (albo świadomie udokumentowany stan obecny),
 *  - `bug(...)` — test ZNANEGO BŁĘDU. To alias `it.fails`: asercja opisuje zachowanie OCZEKIWANE,
 *    dziś nie jest spełniona, więc Vitest raportuje test jako zaliczony. Po naprawie błędu taki test
 *    zacznie „failować" — wtedy wystarczy zamienić `bug(` na `it(`.
 *    Stan po rundzie poprawek (docs/embed/05-poprawki.md): wszystkie znane błędy z tego pliku są naprawione,
 *    więc żaden test nie używa dziś `bug(`; alias zostaje dla kolejnych znalezisk.
 *
 * Runtime jest wykonywany naprawdę (new Function na kodzie wyciętym ze snippetu) w jsdom,
 * z atrapami: HTMLMediaElement (play/pause/stan), window.Hls, fetch, IntersectionObserver, ResizeObserver.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as acorn from "acorn";
import { createElement } from "react";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import {
  generatePlayerCode,
  generatePopoverCode,
  normalizeDomain,
  normalizeDomainList,
  HLS_JS_URL,
  HLS_JS_SRI,
  type PlayerCodeOptions,
} from "./generatePlayerCode";
import { PLAYER_RUNTIME } from "./playerRuntime";

const bug = it.fails;

// ───────────────────────── atrapy modułów dla EmbedDialog ─────────────────────────
const h = vi.hoisted(() => {
  const db = {
    ops: [] as Array<{ table: string; type: string; payload: any; filters: any[]; options?: any }>,
    selectResult: { data: null as any, error: null as any },
    writeError: null as any,
  };
  const toast = { success: vi.fn(), error: vi.fn() };
  return { db, toast };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      const op = { table, type: "select", payload: null as any, filters: [] as any[] };
      const b: any = {
        select() {
          return b;
        },
        update(p: any) {
          op.type = "update";
          op.payload = p;
          return b;
        },
        upsert(p: any, o: any) {
          op.type = "upsert";
          op.payload = p;
          (op as any).options = o;
          h.db.ops.push(op);
          return Promise.resolve({ data: null, error: h.db.writeError });
        },
        insert(p: any) {
          op.type = "insert";
          op.payload = p;
          h.db.ops.push(op);
          return Promise.resolve({ data: null, error: h.db.writeError });
        },
        eq(k: string, v: any) {
          op.filters.push([k, v]);
          return b;
        },
        maybeSingle() {
          h.db.ops.push(op);
          return Promise.resolve(h.db.selectResult);
        },
        then(res: any, rej: any) {
          h.db.ops.push(op);
          return Promise.resolve({ data: null, error: h.db.writeError }).then(res, rej);
        },
      };
      return b;
    },
  },
}));
vi.mock("@/hooks/useBrandSettings", () => {
  const settings = {
    logo_url: "",
    player_color: "#16a34a",
    icon_color: "#ffffff",
    progress_color: "#ffffff",
    play_bg_color: "rgba(22,163,74,0.8)",
    skip_bg_color: "rgba(0,0,0,0.45)",
    font_family: "Inter",
  };
  return { useBrandSettings: () => ({ settings }) };
});
vi.mock("sonner", () => ({ toast: h.toast }));

import EmbedDialog from "@/components/dashboard/EmbedDialog";

// ───────────────────────── dane wspólne ─────────────────────────
const REPO = process.cwd();
const SUPABASE_URL = "https://example.supabase.co";
const PLAYBACK_ID = "DS00Spx1CV902MCtPj5WknGlR102V5HFkDe";
const THUMB = `${SUPABASE_URL}/storage/v1/object/public/thumbnails/vid-1.jpg`;
const MP4 = `${SUPABASE_URL}/storage/v1/object/public/videos/user-1/video.mp4`;
const AUDIO = `${SUPABASE_URL}/storage/v1/object/public/audio-tracks/a.mp3`;
const HLS_URL = `https://stream.mux.com/${PLAYBACK_ID}.m3u8`;
const T_DENIED = "Ten film nie jest dostępny na tej stronie.";
const T_ERROR = "Nie udało się załadować filmu.";

const base: PlayerCodeOptions = {
  brandColor: "#16a34a",
  brandIconColor: "#ffffff",
  brandProgressColor: "#ffffff",
  brandLogoUrl: "",
  brandPlayBgColor: "rgba(22,163,74,0.8)",
  brandSkipBgColor: "rgba(0,0,0,0.45)",
  sizeMode: "responsive",
  embedWidth: "640",
  embedHeight: "360",
  videoId: "vid-1",
  supabaseUrl: SUPABASE_URL,
  anonKey: "anon-key",
  thumbnailUrl: THUMB,
  skipDomainCheck: true,
  storagePath: "user-1/video.mp4",
  muxPlaybackId: PLAYBACK_ID,
  muxStatus: "ready",
  audioTrackUrl: null,
  aspectRatio: "16:9",
};

const gen = (o: Partial<PlayerCodeOptions> = {}) => generatePlayerCode({ ...base, ...o });

function parse(html: string) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const root = tpl.content.firstElementChild as HTMLElement;
  const script = root.querySelector("script") as HTMLScriptElement;
  const code = script.textContent || "";
  const config = JSON.parse(code.slice(code.lastIndexOf("})(") + 3, code.lastIndexOf(");")));
  return { tpl, root, script, code, config };
}

// ───────────────────────── atrapy środowiska przeglądarki ─────────────────────────
interface MediaState {
  paused: boolean;
  ended: boolean;
  readyState: number;
  duration: number;
  currentTime: number;
  error: any;
  play: number;
  pause: number;
  reject: string;
  srcs: string[];
  seeks: number[];
}

function fire(el: EventTarget, type: string) {
  el.dispatchEvent(new Event(type, { bubbles: false }));
}

/** Minimalny model HTMLMediaElement: play()/pause() zmieniają stan i emitują zdarzenia jak przeglądarka. */
function fakeMedia(el: HTMLMediaElement, nativeHls = false): MediaState {
  const st: MediaState = {
    paused: true,
    ended: false,
    readyState: 0,
    duration: NaN,
    currentTime: 0,
    error: null,
    play: 0,
    pause: 0,
    reject: "",
    srcs: [],
    seeks: [],
  };
  let src = "";
  const def = (name: string, get: () => any, set?: (x: any) => void) =>
    Object.defineProperty(el, name, { configurable: true, get, set: set || (() => {}) });
  def("paused", () => st.paused);
  def("ended", () => st.ended);
  def("readyState", () => st.readyState);
  def("duration", () => st.duration);
  def("error", () => st.error);
  def(
    "currentTime",
    () => st.currentTime,
    (t) => {
      st.currentTime = t;
      st.seeks.push(t);
    },
  );
  def(
    "src",
    () => src,
    (u) => {
      src = u;
      st.srcs.push(u);
    },
  );
  (el as any).play = () => {
    st.play++;
    if (st.reject) return Promise.reject(Object.assign(new Error(st.reject), { name: st.reject }));
    if (st.paused || st.ended) {
      st.paused = false;
      st.ended = false;
      fire(el, "play");
      if (st.readyState < 3) fire(el, "waiting");
    }
    // Jak w przeglądarce: obietnica wisi do faktycznego startu odtwarzania.
    return new Promise(() => {});
  };
  (el as any).pause = () => {
    st.pause++;
    if (!st.paused) {
      st.paused = true;
      fire(el, "pause");
    }
  };
  (el as any).canPlayType = (type: string) => (nativeHls && /mpegurl/i.test(type) ? "maybe" : "");
  return st;
}

class FakeHls {
  static instances: FakeHls[] = [];
  static supported = true;
  static isSupported() {
    return FakeHls.supported;
  }
  static Events = { MANIFEST_PARSED: "hlsManifestParsed", LEVEL_UPDATED: "hlsLevelUpdated", ERROR: "hlsError" };
  static ErrorTypes = { NETWORK_ERROR: "networkError", MEDIA_ERROR: "mediaError", OTHER_ERROR: "otherError" };

  handlers: Record<string, Array<(e: string, d?: any) => void>> = {};
  log: string[] = [];
  destroyed = false;
  /** Czy kontroler strumienia ładuje fragmenty (stan po startLoad/stopLoad). */
  started = false;
  /** Czy playlista poziomu startowego jest już pobrana (wtedy startLoad() od razu prosi o segment). */
  details = false;
  currentLevel = -1;
  media: any = null;
  levels: any[] = [
    { width: 640, height: 360, uri: "https://manifest-gcp-us-east1-vop1.fastly.mux.com/x/360.m3u8" },
    { width: 1280, height: 720, uri: "https://manifest-gcp-us-east1-vop1.fastly.mux.com/x/720.m3u8" },
    { width: 1920, height: 1080, uri: "https://manifest-gcp-us-east1-vop1.fastly.mux.com/x/1080.m3u8" },
  ];
  constructor(public config: any) {
    FakeHls.instances.push(this);
  }
  on(e: string, f: (e: string, d?: any) => void) {
    (this.handlers[e] = this.handlers[e] || []).push(f);
  }
  attachMedia(v: any) {
    this.media = v;
    this.log.push("attachMedia");
  }
  loadSource(u: string) {
    this.log.push("loadSource:" + u);
  }
  startLoad(p?: number) {
    this.started = true;
    this.log.push("startLoad:" + (p === undefined ? "" : p));
    if (this.details) this.log.push("frag");
  }
  stopLoad() {
    this.started = false;
    this.log.push("stopLoad");
  }
  /**
   * Dotarła playlista poziomu. Wiernie wg hls.js 1.5.7 (stream-controller.onLevelLoaded): najpierw LEVEL_UPDATED,
   * dopiero potem tick(), który — jeśli ładowanie nie zostało w międzyczasie zatrzymane — prosi o pierwszy segment („frag").
   */
  levelLoaded(details: any = { live: false, totalduration: 100, fragments: [{ url: "https://chunk-gcp-us-east1-vop1.fastly.mux.com/v1/chunk/x/0.ts" }] }) {
    this.details = true;
    this.emit(FakeHls.Events.LEVEL_UPDATED, { details, level: 0 });
    if (this.started) this.log.push("frag");
  }
  /**
   * Wiernie wg źródeł hls.js 1.5.7 (dist/hls.js): recoverMediaError() = detachMedia() + attachMedia();
   * onMediaDetaching woła stopLoad(), a onMediaAttached wznawia ładowanie tylko przy `config.autoStartLoad`.
   */
  recoverMediaError() {
    this.log.push("recoverMediaError");
    this.started = !!this.config.autoStartLoad;
  }
  destroy() {
    this.destroyed = true;
    this.started = false;
    this.log.push("destroy");
  }
  emit(e: string, d?: any) {
    (this.handlers[e] || []).slice().forEach((f) => f(e, d));
  }
  count(prefix: string) {
    return this.log.filter((l) => l.startsWith(prefix)).length;
  }
}

class FakeIO {
  static all: FakeIO[] = [];
  targets: Element[] = [];
  disconnected = false;
  constructor(
    public cb: (entries: any[]) => void,
    public opts: any,
  ) {
    FakeIO.all.push(this);
  }
  observe(t: Element) {
    this.targets.push(t);
  }
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
  fire(isIntersecting = true) {
    this.cb(this.targets.map((target) => ({ isIntersecting, target })));
  }
}

class FakeRO {
  static all: FakeRO[] = [];
  targets: Element[] = [];
  constructor(public cb: () => void) {
    FakeRO.all.push(this);
  }
  observe(t: Element) {
    this.targets.push(t);
  }
  disconnect() {}
}

interface FetchCall {
  url: string;
  init: any;
  respond: (status: number, json: any) => Promise<void>;
  /** Odpowiedź, której nie da się sparsować jako JSON (np. strona HTML 502 z bramki). */
  respondHtml: (status: number) => Promise<void>;
  /** Odpowiedź tekstowa (pobranie hls.js przez fetch na stronie z loaderem AMD). */
  respondText: (text: string) => Promise<void>;
  reject: () => Promise<void>;
}
let fetchCalls: FetchCall[] = [];
let windowListeners: Array<[string, any, any]> = [];
const realAdd = window.addEventListener.bind(window);

const flush = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

function setupBrowser() {
  vi.useFakeTimers();
  document.body.innerHTML = "";
  document.head.innerHTML = "";
  delete (window as any).Hls;
  delete (window as any).define;
  delete (window as any).require;
  FakeHls.instances = [];
  FakeHls.supported = true;
  FakeIO.all = [];
  FakeRO.all = [];
  fetchCalls = [];
  windowListeners = [];
  vi.stubGlobal("IntersectionObserver", FakeIO);
  vi.stubGlobal("ResizeObserver", FakeRO);
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init: any) => {
      return new Promise((res, rej) => {
        fetchCalls.push({
          url,
          init,
          respond: async (status, json) => {
            res({ status, json: () => Promise.resolve(json) });
            await flush();
          },
          respondText: async (text) => {
            res({ status: 200, text: () => Promise.resolve(text) });
            await flush();
          },
          respondHtml: async (status) => {
            res({ status, json: () => Promise.reject(new SyntaxError("Unexpected token <")) });
            await flush();
          },
          reject: async () => {
            rej(new TypeError("Failed to fetch"));
            await flush();
          },
        });
      });
    }),
  );
  // Runtime nie ma destroy() — zapamiętujemy nasłuchy na window, żeby odpiąć je po teście.
  window.addEventListener = ((type: string, fn: any, o: any) => {
    windowListeners.push([type, fn, o]);
    realAdd(type, fn, o);
  }) as any;
  Object.defineProperty(document, "readyState", { configurable: true, get: () => "complete" });
}

function teardownBrowser() {
  for (const [type, fn, o] of windowListeners) window.removeEventListener(type, fn, o);
  window.addEventListener = realAdd as any;
  delete (document as any).readyState;
  delete (document as any).currentScript;
  delete (document as any).fullscreenElement;
  delete (document as any).exitFullscreen;
  delete (navigator as any).connection;
  delete (navigator as any).userAgent;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as any).Hls;
  document.body.innerHTML = "";
  document.head.innerHTML = "";
}

interface Player {
  root: HTMLElement;
  video: HTMLVideoElement;
  vst: MediaState;
  audio: HTMLAudioElement | null;
  ast: MediaState | null;
  code: string;
  config: any;
  run: () => void;
  q: (c: string) => HTMLElement;
  has: (c: string) => boolean;
  io: () => FakeIO;
  hls: () => FakeHls;
  errorText: () => string | null;
}

function mount(o: Partial<PlayerCodeOptions> = {}, env: { nativeHls?: boolean; run?: boolean; html?: string } = {}): Player {
  const html = env.html || gen(o);
  const { root, code, config } = parse(html);
  document.body.appendChild(root);
  const video = root.querySelector("video") as HTMLVideoElement;
  const vst = fakeMedia(video, env.nativeHls);
  const audio = root.querySelector("audio") as HTMLAudioElement | null;
  const ast = audio ? fakeMedia(audio) : null;
  const ioIndex = FakeIO.all.length;
  const run = () => new Function(code)();
  if (env.run !== false) run();
  return {
    root,
    video,
    vst,
    audio,
    ast,
    code,
    config,
    run,
    q: (c) => root.querySelector(".bgs-" + c) as HTMLElement,
    has: (c) => root.classList.contains("bgs-" + c),
    io: () => FakeIO.all[ioIndex],
    hls: () => FakeHls.instances[FakeHls.instances.length - 1],
    errorText: () => {
      const er = root.querySelector(".bgs-er");
      return er ? (er.firstElementChild as HTMLElement).textContent : null;
    },
  };
}

const hlsScripts = () => Array.from(document.head.querySelectorAll("script[data-bgs-hls]")) as HTMLScriptElement[];
const preconnects = () =>
  (Array.from(document.head.querySelectorAll('link[rel="preconnect"]')) as HTMLLinkElement[]).map((l) => l.getAttribute("href"));

/** Kończy pobieranie hls.js: sukces (ustawia window.Hls) albo błąd sieci. */
function finishHlsScript(ok = true, defineGlobal = true) {
  const scripts = hlsScripts();
  const s = scripts[scripts.length - 1];
  if (!s) throw new Error("brak <script data-bgs-hls> w <head>");
  if (ok && defineGlobal) (window as any).Hls = FakeHls;
  s.dispatchEvent(new Event(ok ? "load" : "error"));
  // Runtime tworzy instancję Hls w osobnym zadaniu po ewaluacji skryptu (setTimeout 0) — U11.
  vi.advanceTimersByTime(0);
}

function ptr(el: Element, type: string, init: { pointerType?: string; clientX?: number; button?: number } = {}) {
  const e = new MouseEvent(type, {
    bubbles: type !== "pointerenter" && type !== "pointerleave",
    cancelable: true,
    clientX: init.clientX || 0,
    button: init.button || 0,
  });
  Object.defineProperty(e, "pointerType", { value: init.pointerType || "mouse" });
  Object.defineProperty(e, "pointerId", { value: 1 });
  el.dispatchEvent(e);
  return e;
}
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

/**
 * Pełna rozgrzewka: hls.js → manifest → playlista poziomu pobrana „na zapas" i zatrzymana przed pierwszym segmentem (U1).
 * Zwraca instancję FakeHls z logiem przyciętym do stanu „przed kliknięciem", żeby dalsze asercje liczyły tylko to,
 * co wydarzyło się po rozgrzewce.
 */
function warmToManifest(p: Player): FakeHls {
  p.io().fire(true);
  finishHlsScript(true);
  const hls = p.hls();
  hls.emit(FakeHls.Events.MANIFEST_PARSED);
  hls.levelLoaded();
  expect(hls.log.slice(2)).toEqual(["startLoad:-1", "stopLoad"]);
  hls.log.length = 2;
  return hls;
}

/** Pełny start odtwarzania przez hls.js: rozgrzewka, klik w duży przycisk, pierwsza klatka. */
function startPlaying(p: Player): FakeHls {
  const hls = warmToManifest(p);
  click(p.q("bp"));
  p.vst.readyState = 4;
  p.vst.duration = 100;
  fire(p.video, "playing");
  return hls;
}

const fatal = (type: string) => ({ fatal: true, type });

// ═════════════════════════════════════════════════════════════════════════════
// 1. Snippet statycznie: składnia, zgodność, bezpieczeństwo
// ═════════════════════════════════════════════════════════════════════════════
describe("snippet — składnia i zgodność przeglądarek (pkt 3)", () => {
  it("runtime to czysty ES5 (snippet nie przechodzi transpilacji Vite)", () => {
    expect(() => acorn.parse(`(function(C){\n${PLAYER_RUNTIME}\n})({})`, { ecmaVersion: 5 })).not.toThrow();
    for (const o of [{}, { skipDomainCheck: false }, { audioTrackUrl: AUDIO }, { muxPlaybackId: null }]) {
      expect(() => acorn.parse(parse(gen(o)).code, { ecmaVersion: 5 })).not.toThrow();
    }
  });

  it("runtime jest czystym ASCII, bez backticków, backslashy i sekwencji kończących skrypt", () => {
    // eslint-disable-next-line no-control-regex
    expect(PLAYER_RUNTIME).toMatch(/^[\x00-\x7f]*$/);
    expect(PLAYER_RUNTIME).not.toMatch(/[`\\]/);
    expect(PLAYER_RUNTIME).not.toMatch(/<\/script|<!--|-->|\]\]>/i);
    expect(PLAYER_RUNTIME.split("\n").some((l) => l.startsWith("//"))).toBe(false);
  });

  it("skrypt przeżywa usunięcie albo zamianę znaków nowej linii (minifikatory HTML, edytory CMS)", () => {
    const { code } = parse(gen({ skipDomainCheck: false, audioTrackUrl: AUDIO }));
    expect(() => new Function(code.split("\n").join(""))).not.toThrow();
    expect(() => new Function(code.split("\n").join(" "))).not.toThrow();
    expect(() => new Function(code.split("\n").join("\r\n"))).not.toThrow();
  });

  it("poza <script> snippet nie zawiera znaków nowej linii (wpautop nie wstrzyknie <br>/<p>)", () => {
    const html = gen({ audioTrackUrl: AUDIO, brandLogoUrl: "https://cdn.example.com/l.png", title: "Tytuł\nz enterem" });
    const outside = html.replace(/<script>[\s\S]*<\/script>/, "");
    expect(outside).not.toMatch(/[\r\n]/);
  });

  it("snippet mieści się w budżecie rozmiaru (≤ 10 KB gzip na osadzenie)", async () => {
    const { gzipSync } = await import("node:zlib");
    expect(gzipSync(gen({ skipDomainCheck: false, audioTrackUrl: AUDIO })).length).toBeLessThan(10 * 1024);
  });

  it("nie zawiera ograniczników szablonów {{ i {% (Liquid/Shopify, Vue, Handlebars)", () => {
    const html = gen({ skipDomainCheck: false, audioTrackUrl: AUDIO });
    expect(html).not.toContain("{{");
    expect(html).not.toContain("{%");
    expect(html).not.toContain("${");
    expect(html).not.toContain("<%");
  });

  it("[L20] nie zawiera `{#` — otwarcia komentarza Twig/Jinja/Nunjucks/HubL", () => {
    expect(gen()).not.toContain("{#");
  });

  it("[L9] kontener ma zapasową wysokość dla przeglądarek bez CSS aspect-ratio (Safari/iOS ≤ 14)", () => {
    // Wszystkie dzieci kontenera są position:absolute, więc bez aspect-ratio wysokość playera = 0 px.
    const html = gen();
    expect(html).toMatch(/@supports|padding-(top|bottom):\s*[\d.]+%/);
  });

  it("wszystkie dzieci kontenera są pozycjonowane absolutnie (potwierdzenie przesłanki L9)", () => {
    const { root } = parse(gen({ uid: "pflow0001", brandLogoUrl: "https://cdn.example.com/l.png" }));
    const css = (root.querySelector("style") as HTMLStyleElement).textContent || "";
    for (const cls of ["bgs-v", "bgs-ps", "bgs-lg", "bgs-bp", "bgs-sp", "bgs-sk", "bgs-c"]) {
      const rule = css.split("}").find((r) => r.includes(`.${cls}`) && r.includes("position:absolute"));
      expect(rule, cls).toBeTruthy();
    }
    expect(root.getAttribute("style")).not.toMatch(/(^|;)(min-)?height:/);
  });

  it("[L33] kontener wymusza direction:ltr (na stronach RTL pasek postępu wypełnia się od prawej, a seek liczony jest od lewej)", () => {
    expect(gen()).toMatch(/direction:\s*ltr/);
  });

  it("[L10] skrypt hls.js z CDN jest ładowany z integrity (SRI) i crossorigin", () => {
    expect(PLAYER_RUNTIME).toMatch(/\.integrity\s*=|integrity/);
    expect(parse(gen()).config.sri).toBe(HLS_JS_SRI);
    expect(HLS_JS_SRI).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
  });
});

describe("snippet — bezpieczeństwo i wstrzyknięcia (pkt 2)", () => {
  const PAYLOADS = [
    `</script><script>alert(1)</script>`,
    `"><img src=x onerror=alert(1)>`,
    `'><svg/onload=alert(1)>`,
    `--><script>alert(1)</script><!--`,
    `<!--<script>`,
    `javascript:alert(1)`,
    `\u2028\u2029\u0000\ud83d\ude00 \ud800 ]]>`,
    `</style><script>alert(1)</script>`,
    `\\"});alert(1);({"a":"`,
    `{{constructor.constructor('alert(1)')()}}`,
    "x".repeat(50_000),
  ];

  /** Snippet po sparsowaniu: dokładnie 1 element główny, 1 skrypt, żadnych atrybutów on*, żadnych obcych znaczników. */
  function assertInert(html: string) {
    const { tpl, root, code } = parse(html);
    expect(tpl.content.children).toHaveLength(1);
    expect(tpl.content.querySelectorAll("script")).toHaveLength(1);
    expect(tpl.content.querySelectorAll("style")).toHaveLength(1);
    expect(tpl.content.querySelectorAll("svg[onload],iframe,object,embed,link,meta,base,form")).toHaveLength(0);
    for (const el of Array.from(tpl.content.querySelectorAll("*"))) {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.name.startsWith("on"), `${el.tagName} ${attr.name}`).toBe(false);
        if (attr.name === "src" || attr.name === "href") expect(attr.value).not.toMatch(/^\s*javascript:/i);
      }
    }
    expect(() => new Function(code)).not.toThrow();
    expect(code).not.toMatch(/<\/script/i);
    expect(code).not.toContain("<!--");
    // eslint-disable-next-line no-control-regex
    expect(html).toMatch(/^[\x00-\x7f]*$/);
    return root;
  }

  const FIELDS: Array<keyof PlayerCodeOptions> = [
    "title",
    "brandColor",
    "brandIconColor",
    "brandProgressColor",
    "brandPlayBgColor",
    "brandSkipBgColor",
    "brandLogoUrl",
    "thumbnailUrl",
    "audioTrackUrl",
    "muxPlaybackId",
    "storagePath",
    "videoId",
    "anonKey",
    "supabaseUrl",
    "embedWidth",
    "embedHeight",
    "sizeMode",
    "aspectRatio",
    "uid",
  ];

  for (const field of FIELDS) {
    it(`pole „${field}" nie pozwala wstrzyknąć znaczników ani kodu (11 ładunków × 2 tryby)`, () => {
      for (const payload of PAYLOADS) {
        // Samotny surogat w playback ID wywraca encodeURIComponent — osobny test [L21] niżej.
        if (field === "muxPlaybackId" && payload.includes("\ud800")) continue;
        for (const skipDomainCheck of [true, false]) {
          assertInert(gen({ [field]: payload, skipDomainCheck } as Partial<PlayerCodeOptions>));
        }
      }
    });
  }

  it("[L21] playback ID z niepoprawnym Unicode (samotny surogat) nie wywraca generatora wyjątkiem URIError", () => {
    expect(() => gen({ muxPlaybackId: "abc\ud800def" })).not.toThrow();
  });

  it("wszystkie pola naraz z ładunkiem `</script>` — konfiguracja wraca bez zmian przez JSON", () => {
    const evil = `</script><script>alert(1)</script>"'\u2028`;
    const html = gen({ videoId: evil, anonKey: evil, storagePath: evil, supabaseUrl: `https://x.co/${evil}`, title: evil, skipDomainCheck: false });
    assertInert(html);
    const { config } = parse(html);
    expect(config.gate.v).toBe(evil);
    expect(config.gate.k).toBe(evil);
  });

  it("playback ID trafia do URL-i zakodowany (bez rozbicia srcset przecinkiem/spacją)", () => {
    const { root, config } = parse(gen({ muxPlaybackId: `a b,c"/../x?y#z` }));
    expect(config.hls).toBe("https://stream.mux.com/a%20b%2Cc%22%2F..%2Fx%3Fy%23z.m3u8");
    const srcset = (root.querySelector("img.bgs-ps") as HTMLImageElement).getAttribute("srcset") || "";
    expect(srcset.split(", ")).toHaveLength(4);
    for (const part of srcset.split(", ")) expect(part).toMatch(/^https:\/\/image\.mux\.com\/[^ ,]+ \d+w$/);
  });

  it("niebezpieczne schematy URL są odrzucane dla logo, miniatury i audio", () => {
    for (const url of ["javascript:alert(1)", " JaVaScRiPt:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "blob:https://x/y", "file:///etc/passwd", "java\nscript:alert(1)"]) {
      const { root } = parse(gen({ brandLogoUrl: url, thumbnailUrl: url, audioTrackUrl: url, muxPlaybackId: null }));
      expect(root.querySelector("img.bgs-lg"), url).toBeNull();
      expect(root.querySelector("img.bgs-ps"), url).toBeNull();
      expect(root.querySelector("audio"), url).toBeNull();
      expect((root.querySelector("video") as HTMLVideoElement).hasAttribute("muted")).toBe(false);
    }
  });

  it("uid spoza wzorca jest zastępowany losowym (brak wstrzyknięcia przez id i selektory CSS)", () => {
    for (const uid of [`x" onload="alert(1)`, "1abc", "a b", "a{}", "a,b", "", "a.b"]) {
      const { root } = parse(gen({ uid }));
      expect(root.id).toMatch(/^p[a-z0-9]{8}$/);
    }
    expect(parse(gen({ uid: "Abc_1-x" })).root.id).toBe("Abc_1-x");
  });

  it("do snippetu trafia tylko to, co potrzebne: bez bramki nie ma klucza anon ani video_id", () => {
    const open = gen({ anonKey: "SEKRET-ANON", videoId: "VIDEO-UUID" });
    expect(open).not.toContain("SEKRET-ANON");
    expect(open).not.toContain("VIDEO-UUID");
    expect(open).not.toContain("get-embed-url");
    const gated = gen({ anonKey: "SEKRET-ANON", videoId: "VIDEO-UUID", skipDomainCheck: false });
    expect(gated).toContain("SEKRET-ANON");
    expect(gated).not.toContain("user-1/video.mp4");
    expect(Object.keys(parse(gated).config).sort()).toEqual(["gate", "hls", "id", "lib", "mw", "pw", "src", "sri", "t"]);
    expect(Object.keys(parse(gated).config.gate).sort()).toEqual(["k", "u", "v"]);
  });

  it("stan obecny: przy „Ogranicz do domeny” publiczny manifest Mux i poster nadal są jawnie w snippecie (ochrona pozorna, F3.1)", () => {
    const gated = gen({ skipDomainCheck: false });
    expect(gated).toContain(`stream.mux.com/${PLAYBACK_ID}.m3u8`);
    expect(gated).toContain(`image.mux.com/${PLAYBACK_ID}/thumbnail.webp`);
  });

  it("[L19] kolor brandu nie może być funkcją url() (żądanie do obcego hosta ze strony klienta)", () => {
    const style = parse(gen({ brandColor: "url(//evil.example/p)" })).root.getAttribute("style") || "";
    expect(style).not.toContain("evil.example");
  });

  it("kolory: poprawne formaty przechodzą, śmieci wracają do wartości domyślnej", () => {
    const style = (c: string) => parse(gen({ brandColor: c })).root.getAttribute("style") || "";
    for (const ok of ["#fff", "#16a34a80", "rgb(1, 2, 3)", "rgba(1,2,3,.5)", "hsl(120 50% 50% / 0.5)", "rebeccapurple", "transparent"]) {
      expect(style(ok)).toContain(`--bgs-bar:${ok}`);
    }
    for (const bad of ["red;color:blue", "red}", `"red"`, "\\72 ed", "x".repeat(65), "", "   ", "red!important", "calc(1*2)", "#fff;--x:1"]) {
      expect(style(bad), bad).toContain("--bgs-bar:#16a34a");
    }
  });

  it("zakładka Popover: href i tekst są escapowane, niebezpieczny URL daje pusty href", () => {
    const pop = { thumbnailUrl: null, mode: "textlink", width: "150", height: "84", responsive: false, text: `<img src=x onerror=1>` };
    const tpl = document.createElement("template");
    tpl.innerHTML = generatePopoverCode({ ...pop, videoUrl: `javascript:alert(1)` });
    expect((tpl.content.querySelector("a") as HTMLAnchorElement).getAttribute("href")).toBe("");
    expect(tpl.content.querySelectorAll("img")).toHaveLength(0);
    tpl.innerHTML = generatePopoverCode({ ...pop, videoUrl: `https://x.co/a"onmouseover="alert(1)` });
    expect((tpl.content.querySelector("a") as HTMLAnchorElement).attributes).toHaveLength(3);
    expect((tpl.content.querySelector("a") as HTMLAnchorElement).getAttribute("rel")).toBe("noopener");
  });

  it("[L27] Popover „responsywny” rezerwuje miejsce na obrazek (T-21: CLS = 0)", () => {
    const html = generatePopoverCode({ videoUrl: MP4, thumbnailUrl: THUMB, mode: "thumbnail", width: "150", height: "84", responsive: true, text: "" });
    expect(html).toMatch(/aspect-ratio|height=/);
  });

  it("Popover: skrajne wymiary nie psują znaczników", () => {
    const pop = { videoUrl: MP4, thumbnailUrl: THUMB, mode: "thumbnail", responsive: false, text: "" };
    expect(generatePopoverCode({ ...pop, width: "-5", height: "abc" })).toContain('width="1" height="84"');
    expect(generatePopoverCode({ ...pop, width: `10" onload="x`, height: "" })).toContain('width="150" height="84"');
  });
});

describe("generator — proporcje i rozmiar, wartości nietypowe (pkt 1)", () => {
  const style = (o: Partial<PlayerCodeOptions>) => parse(gen(o)).root.getAttribute("style") || "";

  it("nieobsługiwane i błędne proporcje wracają do 16:9 i nigdy nie trafiają do CSS", () => {
    for (const ar of ["4:5", "21:9", "", " ", "0:0", "16/9", " 9:16", "9:16 ", "16:9;background:url(x)", "NaN:NaN", "-1:1", "1:0", "16:9:1", "９:１６"]) {
      const s = style({ aspectRatio: ar });
      expect(s, ar).toContain("aspect-ratio:16/9");
      expect(s).not.toContain("url(");
      expect(s, ar).toBe(style({ aspectRatio: "16:9" }));
      expect(s).not.toContain("80vh");
    }
    expect(style({ aspectRatio: undefined })).toContain("aspect-ratio:16/9");
  });

  it("stan obecny: 4:5 i 21:9 nie są obsługiwane (film 4:5 dostaje kontener 16:9 z czarnymi pasami)", () => {
    expect(style({ aspectRatio: "4:5" })).toContain("aspect-ratio:16/9");
    expect(style({ aspectRatio: "21:9" })).toContain("aspect-ratio:16/9");
  });

  it("[L21] aspect_ratio o nazwie z prototypu Object („constructor”, „toString”, „__proto__”) nie wywraca generatora", () => {
    for (const ar of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect(style({ aspectRatio: ar })).toContain("aspect-ratio:16/9");
    }
  });

  it("[U7] poziome proporcje mają limit wysokości 90vh (player mieści się na niskim ekranie i w telefonie poziomo), pion — 80vh", () => {
    expect(style({})).toContain("width:100%;width:min(100%,calc(90vh * 16 / 9));margin-left:auto;margin-right:auto;");
    expect(style({ aspectRatio: "1:1" })).toContain("width:100%;width:min(100%,calc(90vh * 1 / 1));");
    expect(style({ aspectRatio: "4:3" })).toContain("width:100%;width:min(100%,calc(90vh * 4 / 3));");
    expect(style({ sizeMode: "fixed", embedWidth: "640" })).toContain("width:640px;width:min(640px,calc(90vh * 16 / 9));");
    // Tryb stały poziomy nie jest centrowany (zachowuje się jak dotąd: blok przy lewej krawędzi kolumny).
    expect(style({ sizeMode: "fixed", embedWidth: "640" })).not.toContain("margin-left:auto");
    expect(style({ aspectRatio: "1:1" })).not.toContain("80vh");
    expect(style({ aspectRatio: "4:3" })).not.toContain("80vh");
    const portrait = style({ aspectRatio: "9:16" });
    expect(portrait).toContain("width:100%;width:min(100%,calc(80vh * 9 / 16));margin-left:auto;margin-right:auto;");
    expect(style({ aspectRatio: "9:16", sizeMode: "fixed", embedWidth: "400" })).toContain("width:400px;width:min(400px,calc(80vh * 9 / 16))");
  });

  it("szerokość w trybie stałym: zaokrąglenie, limity i wartości nienumeryczne", () => {
    const w = (v: any) => style({ sizeMode: "fixed", embedWidth: v }).match(/width:(\d+px|100%)/)![1];
    expect(w("800")).toBe("800px");
    expect(w(" 800 ")).toBe("800px");
    expect(w("640.6")).toBe("641px");
    expect(w("1e3")).toBe("1000px");
    expect(w("99999")).toBe("7680px");
    expect(w("120")).toBe("120px");
    for (const bad of ["", "abc", "-640", "0", "1e999", "NaN", "Infinity", "640px", null, undefined, "12 0"]) expect(w(bad), String(bad)).toBe("640px");
    expect(style({ sizeMode: "FIXED", embedWidth: "800" })).toContain("width:100%;");
  });

  it("stan obecny [L22]: szerokość < 120 px jest po cichu zamieniana na 640 px (dialog nie pokazuje ostrzeżenia)", () => {
    expect(style({ sizeMode: "fixed", embedWidth: "100" })).toContain("width:640px;");
    expect(style({ sizeMode: "fixed", embedWidth: "119" })).toContain("width:640px;");
  });

  it("embedHeight nie wpływa na wynik (wysokość wynika z proporcji)", () => {
    const a = gen({ uid: "psame0001", sizeMode: "fixed", embedHeight: "360" });
    const b = gen({ uid: "psame0001", sizeMode: "fixed", embedHeight: "9999" });
    expect(a).toBe(b);
  });

  it("poster: sizes dla pionu w trybie stałym nie przekracza 600 px, a brak tytułu daje alt=\"\"", () => {
    const img = (o: Partial<PlayerCodeOptions>) => parse(gen(o)).root.querySelector("img.bgs-ps") as HTMLImageElement;
    expect(img({ aspectRatio: "9:16", sizeMode: "fixed", embedWidth: "2000" }).getAttribute("sizes")).toBe("(max-width: 600px) 100vw, 600px");
    expect(img({ aspectRatio: "9:16", sizeMode: "fixed", embedWidth: "300" }).getAttribute("sizes")).toBe("(max-width: 300px) 100vw, 300px");
    expect(img({ title: "   " }).getAttribute("alt")).toBe("");
    expect(parse(gen({ title: null })).root.getAttribute("aria-label")).toBe("Odtwarzacz wideo");
  });

  it("mux_status inny niż dokładnie „ready” wyłącza HLS (processing, errored, READY, pusty)", () => {
    for (const st of ["processing", "preparing", "errored", "READY", "", null, undefined]) {
      expect(parse(gen({ muxStatus: st as any })).config.hls).toBe("");
    }
  });

  it("film bez pliku w Storage i bez Mux daje pusty src — runtime pokaże błąd dopiero po kliknięciu", () => {
    const { config } = parse(gen({ muxPlaybackId: null, storagePath: "" }));
    expect(config.hls).toBe("");
    expect(config.src).toBe("");
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. normalizeDomain i zgodność z bramką get-embed-url
// ═════════════════════════════════════════════════════════════════════════════
describe("normalizeDomain — przypadki graniczne (pkt 4)", () => {
  it("schematy, porty, ścieżki, wielkie litery, userinfo", () => {
    expect(normalizeDomain("HTTP://Example.PL")).toBe("example.pl");
    expect(normalizeDomain("https://example.pl:8443/a/b?c=d#e")).toBe("example.pl");
    expect(normalizeDomain("example.pl/sciezka")).toBe("example.pl");
    expect(normalizeDomain("example.pl:3000")).toBe("example.pl");
    expect(normalizeDomain("user:haslo@example.pl")).toBe("example.pl");
    expect(normalizeDomain("ftp://example.pl")).toBe("example.pl");
    expect(normalizeDomain("example.pl.")).toBe("example.pl");
    expect(normalizeDomain("\texample.pl\n")).toBe("example.pl");
    expect(normalizeDomain("https://*.example.pl/")).toBe("example.pl");
    expect(normalizeDomain("sub.sub2.example.co.uk")).toBe("sub.sub2.example.co.uk");
    expect(normalizeDomain("192.168.1.10:8080")).toBe("192.168.1.10");
    expect(normalizeDomain("xn--kda4b0koi.pl")).toBe("xn--kda4b0koi.pl");
  });

  it("IDN jest zapisywane w punycode — tak jak przeglądarka wysyła nagłówek Origin", () => {
    expect(normalizeDomain("żółć.pl")).toBe("xn--kda4b0koi.pl");
    expect(normalizeDomain("https://ŻÓŁĆ.pl/strona")).toBe("xn--kda4b0koi.pl");
    expect(normalizeDomain("münchen.de")).toBe(new URL("https://münchen.de").hostname);
  });

  it("wiele domen, spacje i śmieci dają pusty wynik (dialog pokaże błąd walidacji)", () => {
    for (const bad of ["a.pl, b.pl", "a.pl,b.pl", "a.pl b.pl", "a.pl;b.pl", "*", "*.*", "https://", "://example.pl", "example..pl", "-example.pl", "example-.pl", "exa_mple.pl", "[::1]", "http://[::1]:3000", "file:///C:/x", "example.pl:99999", "http://example.pl:abc", "a".repeat(64) + ".pl", "#", "?", "."]) {
      expect(normalizeDomain(bad), bad).toBe("");
    }
    expect(normalizeDomain(("a".repeat(60) + ".").repeat(5) + "pl")).toBe("");
  });

  it("[L16] wiodące „www.” jest usuwane (wpis z paska adresu dopuszcza też domenę bez www)", () => {
    expect(normalizeDomain("https://www.example.pl/")).toBe("example.pl");
    expect(normalizeDomain("WWW.Sklep.Example.co.uk")).toBe("sklep.example.co.uk");
    // „www” jako jedyna etykieta przed końcówką to nazwa domeny, a nie prefiks.
    expect(normalizeDomain("www.pl")).toBe("www.pl");
    expect(normalizeDomain("wwwexample.pl")).toBe("wwwexample.pl");
    expect(normalizeDomain("sub.www.example.pl")).toBe("sub.www.example.pl");
  });

  it("[L17] sama końcówka („pl”, „com”) i same cyfry są odrzucane; localhost i adres IP wpisany wprost przechodzą", () => {
    expect(normalizeDomain("pl")).toBe("");
    expect(normalizeDomain("com")).toBe("");
    // WHATWG URL zamienia liczbę na adres IPv4 (0.0.4.210) — taki wpis nie jest domeną.
    expect(normalizeDomain("1234")).toBe("");
    expect(normalizeDomain("http://1234:80/x")).toBe("");
    expect(normalizeDomain("localhost")).toBe("localhost");
    expect(normalizeDomain("localhost:5173")).toBe("localhost");
    expect(normalizeDomain("127.0.0.1")).toBe("127.0.0.1");
    expect(normalizeDomain("user@10.0.0.5:8080/x")).toBe("10.0.0.5");
  });

  it("normalizeDomainList: kilka domen po przecinku, średniku albo spacji; duplikaty znikają, błędny wpis jest wskazany", () => {
    expect(normalizeDomainList(" https://www.a.pl/x, b.pl;c.pl  a.pl ")).toEqual({ domains: ["a.pl", "b.pl", "c.pl"], invalid: "" });
    expect(normalizeDomainList("a.pl, exa_mple.pl, pl")).toEqual({ domains: ["a.pl"], invalid: "exa_mple.pl" });
    expect(normalizeDomainList("")).toEqual({ domains: [], invalid: "" });
    expect(normalizeDomainList(null)).toEqual({ domains: [], invalid: "" });
  });
});

describe("bramka get-embed-url ↔ snippet ↔ dialog (pkt 5)", () => {
  const edgeSource = readFileSync(resolve(REPO, "supabase/functions/get-embed-url/index.ts"), "utf8");
  const configToml = readFileSync(resolve(REPO, "supabase/config.toml"), "utf8");

  /** Kopia warunku z supabase/functions/get-embed-url/index.ts (linie 50–60) — pilnowana testem niżej. */
  function gateAllows(originHeader: string, allowedDomains: string[]): boolean {
    let hostname = "";
    try {
      hostname = new URL(originHeader).hostname;
    } catch {
      hostname = originHeader;
    }
    return allowedDomains.some((domain) => hostname === domain || hostname.endsWith("." + domain));
  }

  it("kopia warunku domeny w teście odpowiada kodowi funkcji", () => {
    expect(edgeSource).toContain('hostname === domain || hostname.endsWith("." + domain)');
    expect(edgeSource).toContain('req.headers.get("origin") || req.headers.get("referer")');
    expect(edgeSource).toContain("new URL(origin).hostname");
  });

  it("config.toml: get-embed-url ma verify_jwt = false (F0.13)", () => {
    expect(configToml).toMatch(/\[functions\.get-embed-url\]\s*\r?\nverify_jwt\s*=\s*false/);
  });

  it("nagłówki wysyłane przez snippet mieszczą się w Access-Control-Allow-Headers funkcji", () => {
    const allowed = (edgeSource.match(/"Access-Control-Allow-Headers":\s*\n?\s*"([^"]+)"/) as RegExpMatchArray)[1]
      .split(",")
      .map((s) => s.trim().toLowerCase());
    const sent = (PLAYER_RUNTIME.match(/headers:\{([^}]+)\}/) as RegExpMatchArray)[1]
      .split(",")
      .map((pair) => pair.split(":")[0].replace(/"/g, "").trim().toLowerCase());
    expect(sent.sort()).toEqual(["apikey", "authorization", "content-type"]);
    for (const header of sent) expect(allowed).toContain(header);
    expect(edgeSource).toContain('"Access-Control-Allow-Origin": "*"');
    // Preflight: funkcja odpowiada na OPTIONS przed czytaniem body.
    expect(edgeSource.indexOf('req.method === "OPTIONS"')).toBeLessThan(edgeSource.indexOf("req.json()"));
  });

  it("snippet wysyła wyłącznie video_id (nigdy skip_domain_check)", () => {
    expect(PLAYER_RUNTIME).toContain("body:JSON.stringify({video_id:C.gate.v})");
    expect(PLAYER_RUNTIME).not.toContain("skip_domain_check");
    expect(gen({ skipDomainCheck: false })).not.toContain("skip_domain_check");
  });

  it("znana luka (R-05): funkcja nadal honoruje skip_domain_check z body żądania", () => {
    expect(edgeSource).toContain("skip_domain_check");
  });

  it("domena zapisana przez dialog przepuszcza stronę, subdomeny i IDN; blokuje obce hosty", () => {
    const saved = [normalizeDomain("https://Example.pl/kontakt")];
    expect(gateAllows("https://example.pl", saved)).toBe(true);
    expect(gateAllows("https://www.example.pl", saved)).toBe(true);
    expect(gateAllows("https://sklep.example.pl:8443", saved)).toBe(true);
    expect(gateAllows("http://example.pl", saved)).toBe(true);
    expect(gateAllows("https://example.pl.evil.com", saved)).toBe(false);
    expect(gateAllows("https://evilexample.pl", saved)).toBe(false);
    expect(gateAllows("https://example.com", saved)).toBe(false);
    expect(gateAllows("null", saved)).toBe(false);
    expect(gateAllows("", saved)).toBe(false);
    expect(gateAllows("https://xn--kda4b0koi.pl", [normalizeDomain("żółć.pl")])).toBe(true);
    expect(gateAllows("http://localhost:5173", [normalizeDomain("localhost:5173")])).toBe(true);
  });

  it("[L16] wpis „https://www.example.pl/” (skopiowany z paska adresu) dopuszcza też example.pl bez www", () => {
    const saved = [normalizeDomain("https://www.example.pl/")];
    expect(gateAllows("https://www.example.pl", saved)).toBe(true);
    expect(gateAllows("https://example.pl", saved)).toBe(true);
  });

  it("[L17] wpis „pl” nie powinien dopuszczać wszystkich domen .pl", () => {
    const saved = [normalizeDomain("pl")].filter(Boolean);
    expect(gateAllows("https://dowolna-obca-strona.pl", saved)).toBe(false);
  });

  it("stan obecny [L6]: RLS tabeli video_embed_settings pozwala na zapis każdemu (także anon) — brak `TO authenticated`", () => {
    const sql = readFileSync(resolve(REPO, "supabase/migrations/20260223130705_a8ae32eb-0829-46cc-b462-5fd4b2596fe1.sql"), "utf8");
    const policies = sql.split("CREATE POLICY").slice(1);
    expect(policies).toHaveLength(3);
    for (const policy of policies) {
      expect(policy).not.toMatch(/TO\s+authenticated/i);
      expect(policy).toMatch(/\(true\)/);
    }
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. Runtime wykonany w jsdom
// ═════════════════════════════════════════════════════════════════════════════
describe("runtime — fasada i rozgrzewka (F0.1, F1.1)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("po wejściu na stronę nie ma żadnych żądań: brak hls.js, preconnect, fetch i src wideo", () => {
    const p = mount();
    expect(hlsScripts()).toHaveLength(0);
    expect(preconnects()).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(p.vst.srcs).toEqual([]);
    expect(p.video.getAttribute("preload")).toBe("none");
    expect(p.io().opts).toEqual({ rootMargin: "50% 0px" });
    expect(p.io().targets).toEqual([p.root]);
    expect(p.has("act")).toBe(false);
    expect(p.has("busy")).toBe(false);
    expect(p.q("bp").getAttribute("aria-label")).toBe("Odtwórz");
  });

  it("IntersectionObserver z isIntersecting=false nic nie rusza; true → hls.js + preconnect, bez segmentów", () => {
    const p = mount();
    p.io().fire(false);
    expect(hlsScripts()).toHaveLength(0);
    p.io().fire(true);
    expect(p.io().disconnected).toBe(true);
    expect(hlsScripts()).toHaveLength(1);
    expect(hlsScripts()[0].src).toBe(HLS_JS_URL);
    expect(hlsScripts()[0].async).toBe(true);
    expect(preconnects()).toEqual(["https://stream.mux.com"]);
    expect(FakeHls.instances).toHaveLength(0);

    finishHlsScript(true);
    const hls = p.hls();
    expect(hls.config.autoStartLoad).toBe(false);
    expect(hls.config.capLevelToPlayerSize).toBe(true);
    expect(hls.log).toEqual(["attachMedia", `loadSource:${HLS_URL}`]);
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    // U1: rozgrzewka pobiera też playlistę poziomu startowego…
    expect(hls.log.slice(2)).toEqual(["startLoad:-1"]);
    expect(p.vst.play).toBe(0);
    expect(p.q("qw").style.display).toBe("");
    hls.levelLoaded();
    // …i zatrzymuje ładowanie, zanim hls.js poprosi o pierwszy segment.
    expect(hls.log.slice(2)).toEqual(["startLoad:-1", "stopLoad"]);
    expect(hls.count("frag")).toBe(0);
    expect(hls.started).toBe(false);
    // Połączenie z hostem segmentów jest rozgrzane przed kliknięciem.
    expect(preconnects()).toContain("https://chunk-gcp-us-east1-vop1.fastly.mux.com");
  });

  it("[U1] klik w trakcie pobierania playlisty „na zapas”: bez drugiego startLoad() i bez stopLoad() — segment rusza zaraz po playliście", () => {
    const p = mount();
    p.io().fire(true);
    finishHlsScript(true);
    const hls = p.hls();
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    click(p.q("bp"));
    expect(hls.log.slice(2)).toEqual(["startLoad:-1"]);
    expect(p.vst.play).toBe(1);
    hls.levelLoaded();
    expect(hls.log.slice(2)).toEqual(["startLoad:-1", "frag"]);
    expect(hls.started).toBe(true);
  });

  it("[U1] klik po rozgrzewce: startLoad() od razu prosi o segment (playlista jest już w pamięci hls.js)", () => {
    const p = mount();
    const hls = warmToManifest(p);
    expect(hls.count("frag")).toBe(0);
    click(p.q("bp"));
    expect(hls.log.slice(2)).toEqual(["startLoad:-1", "frag"]);
  });

  it("[U1] fatalny błąd samej playlisty „na zapas” jest cichy i nie zużywa ponowień; kliknięcie startuje normalnie", () => {
    const p = mount();
    p.io().fire(true);
    finishHlsScript(true);
    const hls = p.hls();
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    expect(hls.destroyed).toBe(false);
    expect(hls.started).toBe(false);
    expect(p.errorText()).toBeNull();
    vi.advanceTimersByTime(5000);
    expect(hls.count("startLoad")).toBe(1);
    click(p.q("bp"));
    expect(hls.count("startLoad")).toBe(2);
    expect(hls.started).toBe(true);
    // Budżet 3 ponowień sieci w trakcie oglądania jest nietknięty.
    for (const delay of [1000, 2000, 3000]) {
      hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
      vi.advanceTimersByTime(delay);
    }
    expect(hls.destroyed).toBe(false);
    expect(hls.count("startLoad")).toBe(5);
  });

  it("[U1][U14] długość filmu z playlisty poziomu jest znana przed kliknięciem (bez „0:00 / 0:00”)", () => {
    const p = mount();
    expect(p.q("t").textContent).toBe("0:00");
    p.io().fire(true);
    finishHlsScript(true);
    p.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    p.hls().levelLoaded({ live: false, totalduration: 134.5, fragments: [] });
    expect(p.q("t").textContent).toBe("0:00 / 2:14");
    // Transmisja na żywo i playlista bez długości nie zmieniają tekstu.
    const live = mount();
    live.io().fire(true);
    live.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    live.hls().levelLoaded({ live: true, totalduration: 30, fragments: [] });
    expect(live.q("t").textContent).toBe("0:00");
  });

  it("starsze window.Hls hosta bez LEVEL_UPDATED/stopLoad → bez pobierania „na zapas”, start jak dotąd", () => {
    class OldHls extends FakeHls {
      static Events = { MANIFEST_PARSED: "hlsManifestParsed", ERROR: "hlsError" } as any;
    }
    (window as any).Hls = OldHls;
    const p = mount();
    p.io().fire(true);
    const hls = p.hls();
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    expect(hls.count("startLoad")).toBe(0);
    click(p.q("bp"));
    expect(hls.count("startLoad")).toBe(1);
  });

  it("gdy dokument jeszcze się ładuje, rozgrzewka czeka na window.load albo 3 s", () => {
    Object.defineProperty(document, "readyState", { configurable: true, get: () => "interactive" });
    const p = mount();
    p.io().fire(true);
    expect(hlsScripts()).toHaveLength(0);
    vi.advanceTimersByTime(2999);
    expect(hlsScripts()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(hlsScripts()).toHaveLength(1);
    // Późniejszy load nie rozgrzewa drugi raz.
    window.dispatchEvent(new Event("load"));
    expect(hlsScripts()).toHaveLength(1);

    const p2 = mount();
    p2.io().fire(true);
    window.dispatchEvent(new Event("load"));
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(2);
  });

  it("pointerenter i touchstart rozgrzewają player przed kliknięciem", () => {
    const a = mount();
    ptr(a.root, "pointerenter");
    expect(hlsScripts()).toHaveLength(1);
    const b = mount();
    b.root.dispatchEvent(new Event("touchstart", { bubbles: true }));
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(2);
  });

  it("brak IntersectionObserver → rozgrzewka od razu; brak ResizeObserver → nasłuch resize", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    vi.stubGlobal("ResizeObserver", undefined);
    const p = mount();
    expect(hlsScripts()).toHaveLength(1);
    expect(windowListeners.some(([type]) => type === "resize")).toBe(true);
    finishHlsScript(true);
    expect(p.hls().log[0]).toBe("attachMedia");
  });

  it("brak navigator.connection → domyślny ABR; z connection → start bez testu łącza, estymata w widełkach", () => {
    const a = mount();
    warmToManifest(a);
    expect("testBandwidth" in a.hls().config).toBe(false);
    expect("abrEwmaDefaultEstimate" in a.hls().config).toBe(false);
    expect("progressive" in a.hls().config).toBe(false);

    for (const [downlink, estimate] of [[10, 5e6], [100, 5e6], [2, 1e6], [0.3, 5e5]] as const) {
      Object.defineProperty(navigator, "connection", { configurable: true, value: { downlink } });
      const p = mount();
      p.io().fire(true);
      const hls = p.hls();
      expect(hls.config.testBandwidth).toBe(false);
      expect(hls.config.abrEwmaDefaultEstimate).toBe(estimate);
      // U1: na wolnym łączu (< 5 Mb/s) segment jest podawany do dekodera w trakcie pobierania.
      expect(hls.config.progressive, String(downlink)).toBe(downlink < 5 ? true : undefined);
    }
    Object.defineProperty(navigator, "connection", { configurable: true, value: { downlink: 0 } });
    const z = mount();
    z.io().fire(true);
    expect("testBandwidth" in z.hls().config).toBe(false);
  });

  it("film bez Mux: rozgrzewka ustawia MP4 z preload=metadata i nie pobiera hls.js (R-08)", () => {
    const p = mount({ muxPlaybackId: null });
    p.io().fire(true);
    expect(hlsScripts()).toHaveLength(0);
    expect(preconnects()).toHaveLength(0);
    expect(p.vst.srcs).toEqual([MP4]);
    expect(p.video.preload).toBe("metadata");
    expect(p.q("qw").style.display).toBe("none");
    click(p.q("bp"));
    expect(p.vst.play).toBe(1);
  });

  it("Safari/iOS: natywny HLS, zero hls.js, play() w tym samym geście co kliknięcie (F0.3)", () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    });
    const p = mount({}, { nativeHls: true });
    click(p.q("bp"));
    expect(hlsScripts()).toHaveLength(0);
    expect(p.vst.srcs).toEqual([HLS_URL]);
    expect(p.vst.play).toBe(1);
    expect(FakeHls.instances).toHaveLength(0);
    expect(p.q("qw").style.display).toBe("none");
  });

  it("Chrome/Android zgłaszający natywny HLS mimo wszystko używa hls.js; Chrome na iOS (CriOS) — natywnie", () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
    });
    const android = mount({}, { nativeHls: true });
    android.io().fire(true);
    expect(hlsScripts()).toHaveLength(1);
    expect(android.vst.srcs).toEqual([]);

    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.0.0 Mobile/15E148 Safari/604.1",
    });
    const crios = mount({}, { nativeHls: true });
    crios.io().fire(true);
    expect(crios.vst.srcs).toEqual([HLS_URL]);
    expect(hlsScripts()).toHaveLength(1);
  });
});

describe("runtime — wyścigi kliknięć (pkt 1)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("klik przed rozgrzewką: play() od razu (gest), spinner, a segmenty ruszają po manifeście", () => {
    const p = mount();
    click(p.q("bp"));
    expect(p.io().disconnected).toBe(true);
    expect(hlsScripts()).toHaveLength(1);
    expect(p.vst.play).toBe(1);
    expect(p.has("act")).toBe(true);
    expect(p.has("busy")).toBe(true);
    expect(p.q("bp").getAttribute("aria-label")).toBe("Wstrzymaj");

    finishHlsScript(true);
    const hls = p.hls();
    expect(hls.count("startLoad")).toBe(0);
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    expect(hls.log.filter((l) => l.startsWith("startLoad"))).toEqual(["startLoad:-1"]);

    p.vst.readyState = 4;
    fire(p.video, "playing");
    expect(p.has("busy")).toBe(false);
    expect(p.has("st")).toBe(true);
  });

  it("klik po rozgrzewce i manifeście: dokładnie jedno startLoad(); pauza i wznowienie nie startują ponownie", () => {
    const p = mount();
    const hls = warmToManifest(p);
    expect(hls.count("startLoad")).toBe(0);
    click(p.q("bp"));
    expect(hls.count("startLoad")).toBe(1);
    expect(p.vst.play).toBe(1);
    p.vst.readyState = 4;
    fire(p.video, "playing");

    click(p.q("pl"));
    expect(p.vst.pause).toBe(1);
    expect(p.has("act")).toBe(false);
    click(p.q("pl"));
    expect(p.vst.play).toBe(2);
    expect(hls.count("startLoad")).toBe(1);
  });

  it("podwójne kliknięcie przed gotowością = start i anulowanie; nie zostaje spinner ani oczekujące play()", () => {
    const p = mount();
    click(p.q("bp"));
    click(p.video);
    expect(p.vst.paused).toBe(true);
    expect(p.has("busy")).toBe(false);
    expect(p.has("act")).toBe(false);
    finishHlsScript(true);
    p.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    p.hls().levelLoaded();
    expect(p.hls().count("frag")).toBe(0);
    expect(p.hls().started).toBe(false);
    // Trzecie kliknięcie startuje normalnie.
    click(p.q("bp"));
    expect(p.hls().count("frag")).toBe(1);
    expect(p.hls().started).toBe(true);
  });

  it("seria 20 szybkich kliknięć nie tworzy drugiej instancji Hls ani drugiego skryptu", () => {
    const p = mount();
    for (let i = 0; i < 20; i++) click(p.q("bp"));
    expect(hlsScripts()).toHaveLength(1);
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(1);
    p.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    p.hls().levelLoaded();
    // Parzysta liczba kliknięć → stan „zatrzymany".
    expect(p.has("act")).toBe(false);
    expect(p.hls().count("frag")).toBe(0);
    expect(p.hls().started).toBe(false);
  });

  it("autoplay zablokowany (NotAllowedError) → wraca przycisk play zamiast wiecznego spinnera", async () => {
    const p = mount();
    warmToManifest(p);
    p.vst.reject = "NotAllowedError";
    click(p.q("bp"));
    await flush();
    expect(p.has("busy")).toBe(false);
    expect(p.has("act")).toBe(false);
  });

  it("AbortError z play() (np. po pause()) nie zmienia stanu", async () => {
    const p = mount();
    warmToManifest(p);
    p.vst.reject = "AbortError";
    click(p.q("bp"));
    await flush();
    expect(p.has("busy")).toBe(true);
  });

  it("pauza wymuszona przez przeglądarkę (np. odłączenie słuchawek) aktualizuje UI", () => {
    const p = mount();
    startPlaying(p);
    p.vst.paused = true;
    fire(p.video, "pause");
    expect(p.has("act")).toBe(false);
    expect(p.has("on")).toBe(true);
    expect(p.q("pl").getAttribute("aria-label")).toBe("Odtwórz");
  });

  it("po „ended” player wraca do stanu play, a kolejne kliknięcie odtwarza od nowa", () => {
    const p = mount();
    const hls = startPlaying(p);
    p.vst.ended = true;
    fire(p.video, "ended");
    expect(p.has("act")).toBe(false);
    expect(p.has("busy")).toBe(false);
    expect(p.has("on")).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(p.has("on")).toBe(true);
    click(p.q("bp"));
    expect(p.vst.play).toBe(2);
    expect(hls.count("startLoad")).toBe(1);
    expect(p.has("act")).toBe(true);
  });
});

describe("runtime — bramka „Ogranicz do domeny” (F0.5, R-01, R-02)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("żądanie do bramki: POST, JSON, apikey + Authorization, body tylko z video_id", () => {
    const p = mount({ skipDomainCheck: false });
    p.io().fire(true);
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(`${SUPABASE_URL}/functions/v1/get-embed-url`);
    expect(fetchCalls[0].init.method).toBe("POST");
    expect(fetchCalls[0].init.headers).toEqual({ "Content-Type": "application/json", apikey: "anon-key", Authorization: "Bearer anon-key" });
    expect(JSON.parse(fetchCalls[0].init.body)).toEqual({ video_id: "vid-1" });
    expect("credentials" in fetchCalls[0].init).toBe(false);
  });

  it("przed odpowiedzią bramki nie ma ani instancji Hls, ani preconnect do stream.mux.com, ani src", async () => {
    const p = mount({ skipDomainCheck: false });
    p.io().fire(true);
    // hls.js (sama biblioteka z CDN) może się pobierać równolegle — to nie jest strumień.
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(0);
    expect(preconnects()).toHaveLength(0);
    expect(p.vst.srcs).toEqual([]);

    await fetchCalls[0].respond(200, { url: "https://signed.example/video.mp4?token=1" });
    expect(FakeHls.instances).toHaveLength(1);
    expect(preconnects()).toEqual(["https://stream.mux.com"]);
    // F0.5: podpisany URL nie trafia do v.src, gdy film ma HLS.
    expect(p.vst.srcs).toEqual([]);
    expect(p.hls().log).toEqual(["attachMedia", `loadSource:${HLS_URL}`]);
  });

  it("403 → komunikat o domenie od razu (bez kliknięcia), zero żądań do strumienia", async () => {
    const p = mount({ skipDomainCheck: false });
    p.io().fire(true);
    await fetchCalls[0].respond(403, { error: "Domain not allowed" });
    expect(p.errorText()).toBe(T_DENIED);
    expect(p.q("er").getAttribute("role")).toBe("alert");
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(0);
    expect(p.vst.srcs).toEqual([]);
    expect(preconnects()).toHaveLength(0);
  });

  it("klik przed odpowiedzią bramki: spinner → po 200 start; po 403 komunikat i zdjęte oczekujące play()", async () => {
    const ok = mount({ skipDomainCheck: false });
    click(ok.q("bp"));
    expect(ok.has("busy")).toBe(true);
    expect(ok.vst.play).toBe(1);
    await fetchCalls[0].respond(200, { url: "https://signed.example/v.mp4" });
    finishHlsScript(true);
    ok.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    expect(ok.hls().count("startLoad")).toBe(1);

    const denied = mount({ skipDomainCheck: false });
    click(denied.q("bp"));
    await fetchCalls[1].respond(403, { error: "Domain not allowed" });
    expect(denied.errorText()).toBe(T_DENIED);
    expect(denied.has("busy")).toBe(false);
    expect(denied.vst.paused).toBe(true);
    expect(denied.vst.srcs).toEqual([]);
  });

  it("film bez Mux: źródłem jest podpisany URL z bramki", async () => {
    const p = mount({ skipDomainCheck: false, muxPlaybackId: null });
    p.io().fire(true);
    expect(hlsScripts()).toHaveLength(0);
    await fetchCalls[0].respond(200, { url: "https://signed.example/v.mp4?token=abc" });
    expect(p.vst.srcs).toEqual(["https://signed.example/v.mp4?token=abc"]);
    expect(p.video.preload).toBe("metadata");
  });

  it("wygasły podpisany URL (R-06): błąd przy wznowieniu → „Spróbuj ponownie” pobiera nowy URL i wraca do pozycji", async () => {
    const p = mount({ skipDomainCheck: false, muxPlaybackId: null });
    click(p.q("bp"));
    await fetchCalls[0].respond(200, { url: "https://signed.example/v.mp4?token=stary" });
    p.vst.readyState = 4;
    p.vst.duration = 600;
    fire(p.video, "playing");
    click(p.q("pl"));
    // Po 4 h token wygasa; widz wznawia, przeglądarka zgłasza błąd sieci na <video>.
    p.vst.currentTime = 123;
    click(p.q("pl"));
    p.vst.error = { code: 2 };
    fire(p.video, "error");
    expect(p.errorText()).toBe(T_ERROR);
    expect(p.has("busy")).toBe(false);
    click(p.q("rb"));
    expect(fetchCalls).toHaveLength(2);
    await fetchCalls[1].respond(200, { url: "https://signed.example/v.mp4?token=nowy" });
    expect(p.vst.srcs).toEqual(["https://signed.example/v.mp4?token=stary", "https://signed.example/v.mp4?token=nowy"]);
    p.vst.seeks.length = 0;
    fire(p.video, "loadedmetadata");
    expect(p.vst.seeks).toEqual([123]);
    expect(p.has("act")).toBe(true);
  });

  it("błąd sieci bramki przed kliknięciem jest cichy; kliknięcie ponawia żądanie", async () => {
    const p = mount({ skipDomainCheck: false });
    p.io().fire(true);
    await fetchCalls[0].reject();
    expect(p.errorText()).toBeNull();
    click(p.q("bp"));
    expect(fetchCalls).toHaveLength(2);
    expect(p.has("busy")).toBe(true);
    await fetchCalls[1].reject();
    expect(p.errorText()).toBe(T_ERROR);
    expect(p.has("busy")).toBe(false);
  });

  it("odpowiedź 5xx i odpowiedź nie-JSON → komunikat ogólny; „Spróbuj ponownie” odpytuje bramkę jeszcze raz", async () => {
    const p = mount({ skipDomainCheck: false });
    click(p.q("bp"));
    await fetchCalls[0].respond(500, { error: "Internal error" });
    expect(p.errorText()).toBe(T_ERROR);
    click(p.q("rb"));
    expect(p.errorText()).toBeNull();
    expect(fetchCalls).toHaveLength(2);
    await fetchCalls[1].respond(200, { url: "https://signed.example/v.mp4" });
    finishHlsScript(true);
    p.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    expect(p.hls().count("startLoad")).toBe(1);

    // Bramka Supabase potrafi oddać HTML (502) — json() odrzuca.
    const html = mount({ skipDomainCheck: false });
    click(html.q("bp"));
    await fetchCalls[2].respondHtml(502);
    expect(html.errorText()).toBe(T_ERROR);
  });

  it("spóźniona odpowiedź sprzed „Spróbuj ponownie” jest ignorowana (licznik generacji)", async () => {
    const p = mount({ skipDomainCheck: false });
    click(p.q("bp"));
    await fetchCalls[0].respond(500, {});
    click(p.q("rb"));
    click(p.video);
    expect(fetchCalls).toHaveLength(2);
    await fetchCalls[1].respond(200, { url: "https://signed.example/2.mp4" });
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("[L8] 401/429 z bramki to nie „zła domena” — komunikat powinien być ogólny (i ponawialny po powrocie sieci)", async () => {
    const p = mount({ skipDomainCheck: false });
    click(p.q("bp"));
    await fetchCalls[0].respond(429, { message: "Too Many Requests" });
    expect(p.errorText()).toBe(T_ERROR);
  });

  it("[L8] 400, 401, 404, 429 i 5xx przed kliknięciem są ciche (jak błąd sieci); kliknięcie odpytuje bramkę ponownie", async () => {
    for (const status of [400, 401, 404, 429, 503]) {
      const p = mount({ skipDomainCheck: false });
      p.io().fire(true);
      const n = fetchCalls.length;
      await fetchCalls[n - 1].respond(status, { error: "x" });
      expect(p.errorText(), String(status)).toBeNull();
      click(p.q("bp"));
      expect(fetchCalls.length, String(status)).toBe(n + 1);
      expect(p.has("busy")).toBe(true);
    }
  });

  it("[U17] odmowa domeny nie ma przycisku „Spróbuj ponownie”; błąd ogólny go ma", async () => {
    const denied = mount({ skipDomainCheck: false });
    denied.io().fire(true);
    await fetchCalls[0].respond(403, {});
    expect(denied.errorText()).toBe(T_DENIED);
    expect(denied.q("rb")).toBeNull();
    expect(denied.has("e")).toBe(true);

    const broken = mount({ skipDomainCheck: false });
    click(broken.q("bp"));
    await fetchCalls[1].respond(500, {});
    expect(broken.q("rb")).not.toBeNull();
    expect(broken.has("e")).toBe(true);
    click(broken.q("rb"));
    expect(broken.has("e")).toBe(false);
  });

  it("iOS + bramka: play() jest wołane w geście na pustym <video>, a źródło dochodzi po odpowiedzi", async () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      get: () => "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    });
    const p = mount({ skipDomainCheck: false }, { nativeHls: true });
    click(p.q("bp"));
    expect(p.vst.play).toBe(1);
    expect(p.vst.srcs).toEqual([]);
    expect(hlsScripts()).toHaveLength(0);
    await fetchCalls[0].respond(200, { url: "https://signed.example/v.mp4" });
    expect(p.vst.srcs).toEqual([HLS_URL]);
    expect(p.vst.play).toBe(2);
    // Natywny HLS padł → fallback na podpisany MP4 z bramki.
    p.vst.error = { code: 4 };
    p.vst.currentTime = 12;
    fire(p.video, "error");
    expect(p.vst.srcs).toEqual([HLS_URL, "https://signed.example/v.mp4"]);
    fire(p.video, "loadedmetadata");
    expect(p.vst.seeks).toContain(12);
  });
});

describe("runtime — ładowanie hls.js i współdzielony window.Hls (T-17, T-19)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("trzy embedy na stronie: jeden <script>, trzy niezależne instancje, start jednego nie rusza innych", () => {
    const players = [mount(), mount({ aspectRatio: "9:16" }), mount({ skipDomainCheck: true, audioTrackUrl: AUDIO })];
    expect(new Set(players.map((p) => p.root.id)).size).toBe(3);
    players.forEach((p) => p.io().fire(true));
    expect(hlsScripts()).toHaveLength(1);
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(3);
    FakeHls.instances.forEach((hls, i) => {
      expect(hls.media).toBe(players[i].video);
      hls.emit(FakeHls.Events.MANIFEST_PARSED);
      hls.levelLoaded();
    });
    expect(FakeHls.instances.map((x) => x.started)).toEqual([false, false, false]);
    click(players[1].q("bp"));
    expect(FakeHls.instances.map((x) => x.count("frag"))).toEqual([0, 1, 0]);
    expect(FakeHls.instances.map((x) => x.started)).toEqual([false, true, false]);
    expect(players.map((p) => p.vst.play)).toEqual([0, 1, 0]);
    expect(players.map((p) => p.has("act"))).toEqual([false, true, false]);
  });

  it("embed dodany po załadowaniu hls.js używa istniejącego window.Hls bez nowego <script>", () => {
    const a = mount();
    a.io().fire(true);
    finishHlsScript(true);
    const b = mount();
    b.io().fire(true);
    expect(hlsScripts()).toHaveLength(1);
    expect(FakeHls.instances).toHaveLength(2);
  });

  it("strona hosta ma własne window.Hls → runtime go używa i nie dokłada skryptu z CDN", () => {
    (window as any).Hls = FakeHls;
    const p = mount();
    p.io().fire(true);
    expect(hlsScripts()).toHaveLength(0);
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("stan obecny [L11]: obce window.Hls bez isSupported() (inna biblioteka o tej nazwie) → fallback MP4, bez wyjątku", () => {
    (window as any).Hls = { notHlsJs: true };
    const p = mount();
    expect(() => p.io().fire(true)).not.toThrow();
    expect(p.vst.srcs).toEqual([MP4]);
  });

  it("CDN zablokowany (błąd skryptu) → fallback do MP4, menu jakości ukryte, play działa (T-19)", () => {
    const p = mount();
    click(p.q("bp"));
    finishHlsScript(false);
    expect(p.vst.srcs).toEqual([MP4]);
    expect(p.video.preload).toBe("metadata");
    expect(p.vst.play).toBe(2);
    expect(p.q("qw").style.display).toBe("none");
    expect(p.errorText()).toBeNull();
  });

  it("CDN zablokowany i brak MP4 → komunikat z „Spróbuj ponownie”; ponowienie wstawia nowy <script> w miejsce nieudanego", () => {
    const p = mount({ storagePath: "" });
    click(p.q("bp"));
    const failedTag = hlsScripts()[0];
    finishHlsScript(false);
    expect(p.errorText()).toBe(T_ERROR);
    click(p.q("rb"));
    expect(hlsScripts()).toHaveLength(1);
    expect(hlsScripts()[0]).not.toBe(failedTag);
    finishHlsScript(true);
    p.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    expect(p.hls().count("startLoad")).toBe(1);
  });

  it("Hls.isSupported() === false (brak MSE) → fallback do MP4", () => {
    FakeHls.supported = false;
    const p = mount();
    p.io().fire(true);
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(0);
    expect(p.vst.srcs).toEqual([MP4]);
  });

  // hls.min.js 1.5.7 kończy się: "function"==typeof define&&define.amd?define(i):(…).Hls=i()
  // — przy loaderze AMD zwykły <script> zarejestrowałby moduł anonimowy i NIE ustawił window.Hls.
  const UMD = `(function(f){"function"==typeof define&&define.amd?define(f):window.Hls=f()})(function(){return window.__FakeHls})`;

  it("[L11] host z loaderem AMD/RequireJS: hls.js pobierany przez fetch (z integrity) i uruchamiany z przesłoniętym define → HLS działa", async () => {
    const define = Object.assign(vi.fn(), { amd: {} });
    (window as any).define = define;
    (window as any).__FakeHls = FakeHls;
    const p = mount();
    p.io().fire(true);
    // Żadnego <script src> z CDN — to on wywoływał „Mismatched anonymous define()".
    expect(hlsScripts()).toHaveLength(1);
    expect(hlsScripts()[0].hasAttribute("src")).toBe(false);
    expect(hlsScripts()[0].type).toBe("text/plain");
    expect(fetchCalls).toHaveLength(1);
    expect(fetchCalls[0].url).toBe(HLS_JS_URL);
    expect(fetchCalls[0].init).toEqual({ integrity: HLS_JS_SRI });
    await fetchCalls[0].respondText(UMD);
    vi.advanceTimersByTime(0);
    expect(define).not.toHaveBeenCalled();
    expect((window as any).define).toBe(define);
    expect((window as any).Hls).toBe(FakeHls);
    expect(FakeHls.instances).toHaveLength(1);
    expect(p.vst.srcs).toEqual([]);
    // Drugi embed korzysta z gotowego window.Hls — bez kolejnego pobierania.
    const b = mount();
    b.io().fire(true);
    expect(fetchCalls).toHaveLength(1);
    expect(FakeHls.instances).toHaveLength(2);
    delete (window as any).__FakeHls;
  });

  it("[L11] AMD + CSP bez eval: plik przeszedł integrity, więc hls.js ładuje require() hosta; bez require → MP4", async () => {
    (window as any).define = Object.assign(vi.fn(), { amd: {} });
    const require = vi.fn((deps: string[], ok: (H: any) => void) => ok(FakeHls));
    (window as any).require = require;
    const p = mount();
    p.io().fire(true);
    // Kod, który się nie parsuje, daje ten sam skutek co EvalError z CSP: new Function rzuca wyjątek.
    await fetchCalls[0].respondText("this is not ( javascript");
    vi.advanceTimersByTime(0);
    expect(require).toHaveBeenCalledTimes(1);
    expect(require.mock.calls[0][0]).toEqual([HLS_JS_URL]);
    expect(FakeHls.instances).toHaveLength(1);

    delete (window as any).Hls;
    delete (window as any).require;
    document.head.innerHTML = "";
    const q = mount();
    click(q.q("bp"));
    await fetchCalls[1].respondText("this is not ( javascript");
    expect(q.vst.srcs).toEqual([MP4]);
    expect(q.errorText()).toBeNull();
  });

  it("[L11] AMD: błąd pobrania albo niezgodny skrót (fetch odrzuca) → MP4, bez require() (plik niezweryfikowany nie jest wykonywany)", async () => {
    (window as any).define = Object.assign(vi.fn(), { amd: {} });
    const require = vi.fn();
    (window as any).require = require;
    const p = mount();
    click(p.q("bp"));
    await fetchCalls[0].reject();
    expect(require).not.toHaveBeenCalled();
    expect(FakeHls.instances).toHaveLength(0);
    expect(p.vst.srcs).toEqual([MP4]);
  });

  it("[L10] <script> hls.js ma integrity i crossorigin=anonymous; błąd (także niezgodny skrót) kończy się fallbackiem MP4", () => {
    const p = mount();
    click(p.q("bp"));
    const tag = hlsScripts()[0];
    expect(tag.integrity).toBe(HLS_JS_SRI);
    expect(tag.crossOrigin).toBe("anonymous");
    expect(tag.async).toBe(true);
    // Przeglądarka przy niezgodnym skrócie nie wykonuje pliku i zgłasza „error" na elemencie.
    finishHlsScript(false);
    expect(p.vst.srcs).toEqual([MP4]);
    expect(p.vst.play).toBe(2);
  });

  it("[L4] zawieszone pobieranie hls.js (CDN nie odpowiada) kończy się fallbackiem/komunikatem, a nie wiecznym spinnerem", () => {
    const p = mount();
    click(p.q("bp"));
    expect(p.has("busy")).toBe(true);
    vi.advanceTimersByTime(9_999);
    expect(p.vst.srcs).toEqual([]);
    vi.advanceTimersByTime(1);
    // Po 10 s: MP4 (albo komunikat z „Spróbuj ponownie", gdy MP4 nie ma).
    expect(p.vst.srcs).toEqual([MP4]);
    expect(p.errorText()).toBeNull();
    // Skrypt, który jednak dotrze po czasie, nie przełącza już grającego MP4 z powrotem.
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(0);

    const noFallback = mount({ storagePath: "" });
    delete (window as any).Hls;
    document.head.innerHTML = "";
    click(noFallback.q("bp"));
    vi.advanceTimersByTime(10_000);
    expect(noFallback.errorText()).toBe(T_ERROR);
    expect(noFallback.has("busy")).toBe(false);
  });

  it("ponowne wykonanie tego samego skryptu nie inicjalizuje playera drugi raz", () => {
    const p = mount();
    p.run();
    p.run();
    expect(FakeIO.all).toHaveLength(1);
    click(p.q("bp"));
    // Jeden komplet listenerów: jedno kliknięcie = jedno play().
    expect(p.vst.play).toBe(1);
    finishHlsScript(true);
    expect(FakeHls.instances).toHaveLength(1);
  });

  it("ten sam snippet wklejony dwa razy (zduplikowane id) → oba kontenery działają niezależnie", () => {
    const html = gen({ uid: "pdup00001" });
    const a = mount({}, { html });
    const b = mount({}, { html });
    expect((a.root as any)._bgs).toBe(1);
    expect((b.root as any)._bgs).toBe(1);
    click(b.q("bp"));
    expect(b.vst.play).toBe(1);
    expect(a.vst.play).toBe(0);
    expect(a.has("act")).toBe(false);
    // Trzecie wykonanie skryptu (brak wolnego kontenera) jest bezpieczne.
    expect(() => a.run()).not.toThrow();
  });

  it("document.currentScript wskazujący na skrypt w kontenerze wybiera właśnie ten kontener", () => {
    const html = gen({ uid: "pcur00001" });
    const a = mount({}, { html, run: false });
    const b = mount({}, { html, run: false });
    Object.defineProperty(document, "currentScript", { configurable: true, get: () => b.root.querySelector("script") });
    b.run();
    expect((b.root as any)._bgs).toBe(1);
    expect((a.root as any)._bgs).toBeUndefined();
    // Skrypt przeniesiony przez optymalizator na koniec <body> (currentScript poza kontenerem) → fallback po id.
    const moved = document.createElement("script");
    document.body.appendChild(moved);
    Object.defineProperty(document, "currentScript", { configurable: true, get: () => moved });
    a.run();
    expect((a.root as any)._bgs).toBe(1);
  });

  it("brak kontenera w dokumencie (np. Shadow DOM) → skrypt kończy się po cichu", () => {
    const { code } = parse(gen());
    expect(() => new Function(code)()).not.toThrow();
    expect(FakeIO.all).toHaveLength(0);
  });
});

describe("runtime — błędy HLS i odzyskiwanie (F0.9, T-18)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("niefatalne błędy i błędy bez danych są ignorowane", () => {
    const p = mount();
    const hls = startPlaying(p);
    hls.emit(FakeHls.Events.ERROR, { fatal: false, type: FakeHls.ErrorTypes.NETWORK_ERROR });
    hls.emit(FakeHls.Events.ERROR, undefined);
    hls.emit(FakeHls.Events.ERROR, null);
    expect(hls.destroyed).toBe(false);
    expect(hls.count("recoverMediaError")).toBe(0);
  });

  it("błąd manifestu: jedno ponowienie po 1 s, potem fallback do MP4 i start, jeśli widz kliknął", () => {
    const p = mount();
    click(p.q("bp"));
    finishHlsScript(true);
    const hls = p.hls();
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    expect(hls.count("loadSource")).toBe(1);
    vi.advanceTimersByTime(1000);
    expect(hls.count("loadSource")).toBe(2);
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    expect(hls.destroyed).toBe(true);
    expect(p.vst.srcs).toEqual([MP4]);
    expect(p.vst.play).toBe(2);
    expect(p.errorText()).toBeNull();
  });

  it("błąd sieci w trakcie oglądania: 3 ponowienia startLoad() po 1, 2 i 3 s, potem MP4 od tej samej pozycji", () => {
    const p = mount();
    const hls = startPlaying(p);
    expect(hls.count("startLoad")).toBe(1);
    for (const [n, delay] of [[2, 1000], [3, 2000], [4, 3000]] as const) {
      hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
      vi.advanceTimersByTime(delay - 1);
      expect(hls.count("startLoad")).toBe(n - 1);
      vi.advanceTimersByTime(1);
      expect(hls.count("startLoad")).toBe(n);
    }
    p.vst.currentTime = 42;
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    expect(hls.destroyed).toBe(true);
    expect(p.q("qw").style.display).toBe("none");
    expect(p.vst.srcs).toEqual([MP4]);
    p.vst.seeks.length = 0;
    fire(p.video, "loadedmetadata");
    expect(p.vst.seeks).toEqual([42]);
  });

  it("udane wznowienie („playing”) zeruje licznik ponowień sieci", () => {
    const p = mount();
    const hls = startPlaying(p);
    for (let round = 0; round < 4; round++) {
      hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
      vi.advanceTimersByTime(1000);
      fire(p.video, "playing");
    }
    expect(hls.destroyed).toBe(false);
    expect(hls.count("startLoad")).toBe(5);
  });

  it("fatalny MEDIA_ERROR: dwie próby recoverMediaError() z ponownym play(), trzecia → fallback MP4", () => {
    const p = mount();
    const hls = startPlaying(p);
    const plays = p.vst.play;
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.MEDIA_ERROR));
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.MEDIA_ERROR));
    expect(hls.count("recoverMediaError")).toBe(2);
    expect(p.vst.play).toBe(plays + 2);
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.MEDIA_ERROR));
    expect(hls.destroyed).toBe(true);
    expect(p.vst.srcs).toEqual([MP4]);
  });

  it("[L1] po recoverMediaError() ładowanie fragmentów jest wznawiane (hls.js 1.5.7 przy autoStartLoad:false sam tego nie robi)", () => {
    const p = mount();
    const hls = startPlaying(p);
    expect(hls.started).toBe(true);
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.MEDIA_ERROR));
    expect(hls.count("recoverMediaError")).toBe(1);
    // Oczekiwane: runtime woła h.startLoad() po recoverMediaError(). Dziś: stream controller zostaje w STOPPED → wieczny spinner.
    expect(hls.started).toBe(true);
  });

  it("inny fatalny błąd bez MP4 w zapasie → komunikat; ponowienie tworzy nową instancję od zapamiętanej pozycji", () => {
    const p = mount({ storagePath: "" });
    const hls = startPlaying(p);
    p.vst.currentTime = 30;
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.OTHER_ERROR));
    expect(hls.destroyed).toBe(true);
    expect(p.errorText()).toBe(T_ERROR);
    expect(p.has("busy")).toBe(false);
    click(p.q("rb"));
    expect(FakeHls.instances).toHaveLength(2);
    const next = p.hls();
    expect(next).not.toBe(hls);
    next.emit(FakeHls.Events.MANIFEST_PARSED);
    expect(next.log.filter((l) => l.startsWith("startLoad"))).toEqual(["startLoad:30"]);
    // Zdarzenia starej instancji nie ruszają nowej.
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.OTHER_ERROR));
    expect(next.destroyed).toBe(false);
    expect(next.count("startLoad")).toBe(1);
  });

  it("powrót sieci („online”) sam wznawia tylko wtedy, gdy błąd przerwał oglądanie", () => {
    const watching = mount({ storagePath: "" });
    const h1 = startPlaying(watching);
    h1.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.OTHER_ERROR));
    expect(watching.errorText()).toBe(T_ERROR);

    const idle = mount({ storagePath: "" });
    idle.io().fire(true);
    const h2 = idle.hls();
    h2.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.OTHER_ERROR));
    expect(idle.errorText()).toBeNull();

    const before = FakeHls.instances.length;
    window.dispatchEvent(new Event("online"));
    expect(FakeHls.instances.length).toBe(before + 1);
    expect(watching.errorText()).toBeNull();
    expect(watching.has("busy")).toBe(true);
  });

  it("komunikat o niedozwolonej domenie nie jest ponawiany po „online”", async () => {
    const p = mount({ skipDomainCheck: false });
    click(p.q("bp"));
    await fetchCalls[0].respond(403, {});
    window.dispatchEvent(new Event("online"));
    expect(fetchCalls).toHaveLength(1);
    expect(p.errorText()).toBe(T_DENIED);
  });

  it("błąd <video> przy MP4: przed kliknięciem cichy, po kliknięciu komunikat; błąd przy aktywnym hls.js ignorowany", () => {
    const p = mount({ muxPlaybackId: null });
    p.io().fire(true);
    p.vst.error = { code: 4 };
    fire(p.video, "error");
    expect(p.errorText()).toBeNull();
    click(p.q("bp"));
    expect(p.vst.srcs).toEqual([MP4, MP4]);
    fire(p.video, "error");
    expect(p.errorText()).toBe(T_ERROR);
    expect(p.has("busy")).toBe(false);

    const withHls = mount();
    startPlaying(withHls);
    withHls.vst.error = { code: 3 };
    fire(withHls.video, "error");
    expect(withHls.errorText()).toBeNull();
    expect(withHls.vst.srcs).toEqual([]);
  });

  it("zdarzenie error bez v.error (np. z <source>) jest ignorowane", () => {
    const p = mount({ muxPlaybackId: null });
    click(p.q("bp"));
    fire(p.video, "error");
    expect(p.errorText()).toBeNull();
  });

  it("[L24] „Spróbuj ponownie” zeruje licznik ponowień manifestu (druga próba też ma auto-ponowienie)", () => {
    const p = mount({ storagePath: "" });
    click(p.q("bp"));
    finishHlsScript(true);
    const first = p.hls();
    first.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    vi.advanceTimersByTime(1000);
    first.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    expect(p.errorText()).toBe(T_ERROR);
    click(p.q("rb"));
    const second = p.hls();
    second.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.NETWORK_ERROR));
    vi.advanceTimersByTime(1000);
    expect(second.count("loadSource")).toBe(2);
  });
});

describe("runtime — kontrolki, dotyk, pasek postępu (F0.7, T-12, T-13)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("podczas odtwarzania kontrolki chowają się po 3 s; na pauzie zostają", () => {
    const p = mount();
    startPlaying(p);
    ptr(p.root, "pointermove");
    expect(p.has("on")).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(p.has("on")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(p.has("on")).toBe(false);
    click(p.video);
    expect(p.has("on")).toBe(true);
    vi.advanceTimersByTime(60_000);
    expect(p.has("on")).toBe(true);
  });

  it("ruch palcem (pointermove typu touch) nie pokazuje kontrolek; wyjście myszy chowa je od razu", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    ptr(p.root, "pointermove", { pointerType: "touch" });
    expect(p.has("on")).toBe(false);
    ptr(p.root, "pointermove");
    expect(p.has("on")).toBe(true);
    ptr(p.root, "pointerleave");
    expect(p.has("on")).toBe(false);
  });

  it("dotyk w kadr przy ukrytych kontrolkach tylko je pokazuje; drugi dotyk pauzuje (T-12)", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    expect(p.has("on")).toBe(false);
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    click(p.video);
    expect(p.has("on")).toBe(true);
    expect(p.vst.pause).toBe(0);
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    click(p.video);
    expect(p.vst.pause).toBe(1);
  });

  it("mysz: kliknięcie w kadr pauzuje od razu, także przy ukrytych kontrolkach", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    ptr(p.video, "pointerdown");
    click(p.video);
    expect(p.vst.pause).toBe(1);
  });

  it("[L2] dotyk w miejscu UKRYTEGO przycisku nie uruchamia go (T-12) — pointerdown włącza pointer-events przed kliknięciem", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    expect(p.has("on")).toBe(false);
    // Palec ląduje na dole kadru. W chwili pointerdown pasek ma pointer-events:none, więc celem jest <video>…
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    // …ale runtime już w pointerdown dodaje klasę bgs-on (pointer-events:auto), a przeglądarki mobilne
    // wyznaczają cel `click` dopiero po oderwaniu palca — trafia on w świeżo „odkryty" przycisk.
    expect(p.has("on")).toBe(true);
    click(p.q("pl"));
    expect(p.vst.pause).toBe(0);
  });

  it("[L2] to samo dla niewidocznych przycisków ±15 s na środku kadru", () => {
    const p = mount();
    startPlaying(p);
    p.vst.currentTime = 50;
    vi.advanceTimersByTime(3000);
    p.vst.seeks.length = 0;
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    click(p.q("skf"));
    expect(p.vst.seeks).toEqual([]);
  });

  it("[L2] blokada dotyczy jednego kliknięcia: kolejny tap w ten sam przycisk już działa", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    const blocked = new MouseEvent("click", { bubbles: true, cancelable: true });
    p.q("pl").dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);
    expect(p.vst.pause).toBe(0);
    ptr(p.q("pl"), "pointerdown", { pointerType: "touch" });
    click(p.q("pl"));
    expect(p.vst.pause).toBe(1);
  });

  it("[L2] dotyk bez kliknięcia (przewinięcie strony zaczęte na playerze) nie blokuje późniejszego Enter/spacji z klawiatury", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    // Brak click (gest przewijania). Po chwili użytkownik naciska spację na przycisku pauzy.
    vi.advanceTimersByTime(1600);
    click(p.q("pl"));
    expect(p.vst.pause).toBe(1);
  });

  it("[L2] przed startem dotyk w duży przycisk play i w kadr działa od razu (to nie są ukryte kontrolki); mysz nigdy nie jest blokowana", () => {
    const a = mount();
    ptr(a.q("bp"), "pointerdown", { pointerType: "touch" });
    click(a.q("bp"));
    expect(a.vst.play).toBe(1);

    const b = mount();
    ptr(b.video, "pointerdown", { pointerType: "touch" });
    click(b.video);
    expect(b.vst.play).toBe(1);

    const c = mount();
    startPlaying(c);
    vi.advanceTimersByTime(3000);
    ptr(c.video, "pointerdown");
    click(c.q("pl"));
    expect(c.vst.pause).toBe(1);
  });

  it("[L2] w trakcie ładowania (spinner, kontrolki ukryte) dotyk w miejsce przycisku pauzy nie anuluje startu", () => {
    const p = mount();
    warmToManifest(p);
    ptr(p.q("bp"), "pointerdown", { pointerType: "touch" });
    click(p.q("bp"));
    expect(p.has("busy")).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(p.has("on")).toBe(false);
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    click(p.q("pl"));
    expect(p.vst.pause).toBe(0);
    expect(p.has("busy")).toBe(true);
  });

  it("otwarte menu: kliknięcie w kadr tylko je zamyka (bez pauzy), następne kliknięcie pauzuje", () => {
    const p = mount();
    startPlaying(p);
    ptr(p.root, "pointermove");
    click(p.q("sb"));
    expect(p.q("sm").classList.contains("bgs-o")).toBe(true);
    // Otwarte menu wstrzymuje auto-ukrywanie kontrolek.
    vi.advanceTimersByTime(10_000);
    expect(p.has("on")).toBe(true);
    ptr(p.video, "pointerdown");
    click(p.video);
    expect(p.q("sm").classList.contains("bgs-o")).toBe(false);
    expect(p.vst.pause).toBe(0);
    ptr(p.video, "pointerdown");
    click(p.video);
    expect(p.vst.pause).toBe(1);
  });

  it("menu prędkości i jakości zamykają się nawzajem; ten sam przycisk przełącza", () => {
    const p = mount();
    startPlaying(p);
    click(p.q("sb"));
    click(p.q("qb"));
    expect(p.q("sm").classList.contains("bgs-o")).toBe(false);
    expect(p.q("qm").classList.contains("bgs-o")).toBe(true);
    click(p.q("qb"));
    expect(p.q("qm").classList.contains("bgs-o")).toBe(false);
    expect(Array.from(p.q("sm").children).map((b) => b.textContent)).toEqual(["0.25x", "0.5x", "0.75x", "Normalna", "1.25x", "1.5x", "1.75x", "2x", "3x", "4x"]);
    // U8: menu jakości odpowiada poziomom z manifestu (FakeHls: 360/720/1080), a nie stałej liście.
    expect(Array.from(p.q("qm").children).map((b) => b.textContent)).toEqual(["Auto", "1080p", "720p", "360p"]);
  });

  it("[U12] menu zaznacza bieżący wybór (klasa + aria-checked) i ustawia aria-expanded na przycisku", () => {
    const p = mount();
    startPlaying(p);
    const selected = (menu: string) => Array.from(p.q(menu).children).filter((b) => b.classList.contains("bgs-sel")).map((b) => b.textContent);
    expect(selected("sm")).toEqual(["Normalna"]);
    expect(selected("qm")).toEqual(["Auto"]);
    expect(p.q("sb").getAttribute("aria-expanded")).toBe("false");
    click(p.q("sb"));
    expect(p.q("sb").getAttribute("aria-expanded")).toBe("true");
    const item = Array.from(p.q("sm").children).find((b) => b.textContent === "1.5x") as HTMLElement;
    click(item);
    expect(p.q("sb").getAttribute("aria-expanded")).toBe("false");
    expect(selected("sm")).toEqual(["1.5x"]);
    expect(item.getAttribute("aria-checked")).toBe("true");
    expect(Array.from(p.q("sm").children).filter((b) => b.getAttribute("aria-checked") === "true")).toHaveLength(1);
    expect(item.getAttribute("role")).toBe("menuitemradio");
    // Wąski player pokazuje „1x" zamiast „Normalna" (atrybut data-s + CSS) — pozycje mieszczą się w rzędzie.
    expect((Array.from(p.q("sm").children).find((b) => b.textContent === "Normalna") as HTMLElement).getAttribute("data-s")).toBe("1x");
  });

  it("[U4] otwarcie menu pokazuje kontrolki (klawiatura: Enter na „Prędkość” po 3 s bezczynności), a klawisz też je pokazuje", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    expect(p.has("on")).toBe(false);
    click(p.q("sb"));
    expect(p.q("sm").classList.contains("bgs-o")).toBe(true);
    expect(p.has("on")).toBe(true);
    // Escape zamyka menu i nie wychodzi poza player (np. do modala strony hosta).
    const outer = vi.fn();
    document.body.addEventListener("keydown", outer);
    p.q("sm").firstElementChild!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    document.body.removeEventListener("keydown", outer);
    expect(p.q("sm").classList.contains("bgs-o")).toBe(false);
    expect(outer).not.toHaveBeenCalled();
    // Fokus wraca na przycisk menu; gdy opuści player, kontrolki chowają się jak zwykle.
    expect(document.activeElement).toBe(p.q("sb"));
    (document.activeElement as HTMLElement).blur();

    vi.advanceTimersByTime(3000);
    expect(p.has("on")).toBe(false);
    p.q("mu").dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    expect(p.has("on")).toBe(true);
  });

  it("[U4] menu otwarte z klawiatury przenosi fokus na bieżącą pozycję; strzałki chodzą po pozycjach; zamknięcie oddaje fokus przyciskowi", () => {
    const p = mount();
    startPlaying(p);
    click(p.q("sb"));
    const items = Array.from(p.q("sm").children) as HTMLElement[];
    expect(document.activeElement).toBe(items[3]);
    items[3].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(document.activeElement).toBe(items[4]);
    items[4].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(document.activeElement).toBe(items[3]);
    click(items[5]);
    expect(document.activeElement).toBe(p.q("sb"));
    // Kliknięcie myszą (detail=1) nie przenosi fokusu do menu.
    (document.activeElement as HTMLElement).blur();
    p.q("sb").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(p.q("sm").classList.contains("bgs-o")).toBe(true);
    expect(p.q("sm").contains(document.activeElement)).toBe(false);
  });

  it("[U5] kontrolki nie chowają się, dopóki fokus z klawiatury jest w playerze; fokus po kliknięciu myszą nie blokuje ukrywania", () => {
    const p = mount();
    startPlaying(p);
    const realMatches = Element.prototype.matches;
    let keyboard = true;
    Element.prototype.matches = function (sel: string): boolean {
      return sel === ":focus-visible" ? keyboard && this === document.activeElement : realMatches.call(this, sel);
    } as unknown as typeof Element.prototype.matches;
    try {
      p.q("mu").focus();
      expect(p.has("on")).toBe(true);
      vi.advanceTimersByTime(10_000);
      expect(p.has("on")).toBe(true);
      keyboard = false;
      vi.advanceTimersByTime(3000);
      expect(p.has("on")).toBe(false);
    } finally {
      Element.prototype.matches = realMatches;
    }
  });

  it("[U5] przeglądarka bez :focus-visible (matches rzuca wyjątek) — ukrywanie działa jak dotąd", () => {
    const p = mount();
    startPlaying(p);
    const realMatches = Element.prototype.matches;
    Element.prototype.matches = function (sel: string): boolean {
      if (sel === ":focus-visible") throw new SyntaxError("unsupported");
      return realMatches.call(this, sel);
    } as unknown as typeof Element.prototype.matches;
    try {
      p.q("mu").focus();
      vi.advanceTimersByTime(3000);
      expect(p.has("on")).toBe(false);
    } finally {
      Element.prototype.matches = realMatches;
    }
  });

  it("[U5] start z dużego przycisku przenosi fokus na przycisk pauzy w pasku (duży przycisk znika)", () => {
    const p = mount();
    warmToManifest(p);
    p.q("bp").focus();
    click(p.q("bp"));
    expect(document.activeElement).toBe(p.q("pl"));
    // Bez fokusu na dużym przycisku (klik myszą w Safari) nic nie przenosimy.
    const q = mount();
    (document.activeElement as HTMLElement).blur();
    click(q.q("bp"));
    expect(document.activeElement).toBe(document.body);
  });

  it("[U6] wznowienie bez ruchu wskaźnika (klawiatura, powrót sieci) też uzbraja ukrywanie kontrolek po 3 s", () => {
    const p = mount();
    startPlaying(p);
    click(p.q("pl"));
    expect(p.has("on")).toBe(true);
    vi.advanceTimersByTime(10_000);
    expect(p.has("on")).toBe(true);
    // Spacja na przycisku = click bez pointerdown/pointermove.
    click(p.q("pl"));
    fire(p.video, "playing");
    vi.advanceTimersByTime(2999);
    expect(p.has("on")).toBe(true);
    vi.advanceTimersByTime(1);
    expect(p.has("on")).toBe(false);
  });

  it("pasek kontrolek jest niedostępny do pierwszego play (klasa bgs-go), potem już zawsze osiągalny", () => {
    const p = mount();
    expect(p.has("go")).toBe(false);
    ptr(p.root, "pointermove");
    expect(p.has("on")).toBe(true);
    expect(p.has("go")).toBe(false);
    click(p.q("bp"));
    expect(p.has("go")).toBe(true);
    click(p.q("bp"));
    expect(p.has("go")).toBe(true);
    const css = (p.root.querySelector("style") as HTMLStyleElement).textContent || "";
    const id = "#" + p.root.id;
    expect(css).toContain(`${id} .bgs-c{`);
    expect(css).toMatch(new RegExp(`${id} \\.bgs-c\\{[^}]*visibility:hidden`));
    expect(css).toContain(`${id}.bgs-go .bgs-c{visibility:visible}`);
    expect(css).toContain(`${id}.bgs-on.bgs-go .bgs-c{opacity:1;pointer-events:auto}`);
    // Niewidoczne przyciski ±15 s i duży przycisk w trakcie odtwarzania wypadają z kolejności Tab (U5).
    expect(css).toMatch(new RegExp(`${id} \\.bgs-sk\\{[^}]*visibility:hidden`));
    expect(css).toContain(`${id}.bgs-st .bgs-sk{visibility:visible}`);
    expect(css).toContain(`${id}.bgs-act .bgs-bp{opacity:0;visibility:hidden;pointer-events:none}`);
  });

  function withBar(p: Player) {
    p.q("pt").getBoundingClientRect = () => ({ left: 100, width: 200, top: 0, right: 300, bottom: 4, height: 4, x: 100, y: 0, toJSON() {} }) as DOMRect;
    return p.q("pr");
  }

  it("przeciąganie paska: podgląd w trakcie, jeden seek przy puszczeniu, preventDefault na pointerdown (T-13)", () => {
    const p = mount();
    startPlaying(p);
    const bar = withBar(p);
    p.vst.seeks.length = 0;
    const down = ptr(bar, "pointerdown", { clientX: 150, pointerType: "touch" });
    expect(down.defaultPrevented).toBe(true);
    expect(p.q("pf").style.width).toBe("25%");
    expect(p.q("t").textContent).toBe("0:25 / 1:40");
    ptr(bar, "pointermove", { clientX: 200, pointerType: "touch" });
    expect(p.q("pf").style.width).toBe("50%");
    // timeupdate w trakcie przeciągania nie nadpisuje podglądu.
    fire(p.video, "timeupdate");
    expect(p.q("pf").style.width).toBe("50%");
    expect(p.vst.seeks).toEqual([]);
    // Kontrolki nie chowają się w trakcie przeciągania.
    vi.advanceTimersByTime(10_000);
    expect(p.has("on")).toBe(true);
    ptr(bar, "pointerup", { clientX: 250, pointerType: "touch" });
    expect(p.vst.seeks).toEqual([75]);
  });

  it("przeciągnięcie poza pasek jest przycinane do 0–100%; pointercancel nie przewija", () => {
    const p = mount();
    startPlaying(p);
    const bar = withBar(p);
    p.vst.seeks.length = 0;
    ptr(bar, "pointerdown", { clientX: 150 });
    ptr(bar, "pointermove", { clientX: -500 });
    expect(p.q("pf").style.width).toBe("0%");
    ptr(bar, "pointermove", { clientX: 9999 });
    expect(p.q("pf").style.width).toBe("100%");
    ptr(bar, "pointercancel", { clientX: 9999 });
    expect(p.vst.seeks).toEqual([]);
    // pointermove bez wcześniejszego pointerdown nic nie robi.
    ptr(bar, "pointermove", { clientX: 150 });
    ptr(bar, "pointerup", { clientX: 150 });
    expect(p.vst.seeks).toEqual([]);
  });

  it("pasek jest nieaktywny, gdy długość filmu jest nieznana (NaN / Infinity / 0)", () => {
    const p = mount();
    warmToManifest(p);
    const bar = withBar(p);
    for (const d of [NaN, Infinity, 0]) {
      p.vst.duration = d;
      const down = ptr(bar, "pointerdown", { clientX: 150 });
      expect(down.defaultPrevented).toBe(false);
      ptr(bar, "pointerup", { clientX: 150 });
    }
    expect(p.vst.seeks).toEqual([]);
    // Długość z playlisty (rozgrzewka) służy tylko do wyświetlania; przewijanie czeka na metadane <video>.
    expect(p.q("t").textContent).toBe("0:00 / 1:40");
    expect(p.has("dr")).toBe(false);
  });

  it("[U10] w trakcie przeciągania kontener ma klasę bgs-dr (grubszy tor + uchwyt), zdejmowaną po puszczeniu, anulowaniu i utracie przechwycenia", () => {
    const p = mount();
    startPlaying(p);
    const bar = withBar(p);
    for (const endEvent of ["pointerup", "pointercancel", "lostpointercapture"]) {
      ptr(bar, "pointerdown", { clientX: 150 });
      expect(p.has("dr"), endEvent).toBe(true);
      ptr(bar, endEvent, { clientX: 150 });
      expect(p.has("dr"), endEvent).toBe(false);
    }
    const css = (p.root.querySelector("style") as HTMLStyleElement).textContent || "";
    // Dotyk: strefa chwytu 44 px wysunięta nad pasek w wąskim playerze, 44 px w rzędzie w szerokim.
    expect(css).toMatch(/@media \(pointer:coarse\)\{[^@]*\.bgs-pr\{height:44px\}/);
    expect(css).toMatch(/@media \(pointer:coarse\)\{[^@]*\.bgs-n \.bgs-pr::before\{content:"";position:absolute;left:0;right:0;top:-24px;bottom:-4px\}/);
  });

  it("[U23] pasek postępu jest suwakiem: role, aria-valuenow/valuetext, strzałki ±5 s, Home/End", () => {
    const p = mount();
    startPlaying(p);
    const bar = p.q("pr");
    expect(bar.getAttribute("role")).toBe("slider");
    expect(bar.getAttribute("tabindex")).toBe("0");
    expect(bar.getAttribute("aria-label")).toBe("Postęp odtwarzania");
    p.vst.currentTime = 50;
    fire(p.video, "timeupdate");
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect(bar.getAttribute("aria-valuetext")).toBe("0:50 / 1:40");
    const key = (k: string) => {
      const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true });
      bar.dispatchEvent(e);
      return e;
    };
    expect(key("ArrowRight").defaultPrevented).toBe(true);
    expect(p.vst.currentTime).toBe(55);
    key("ArrowLeft");
    key("ArrowLeft");
    expect(p.vst.currentTime).toBe(45);
    key("End");
    expect(p.vst.currentTime).toBe(100);
    key("Home");
    expect(p.vst.currentTime).toBe(0);
    // Inne klawisze (Tab, litery) zostają dla przeglądarki; strzałki poza suwakiem nie przewijają filmu.
    expect(key("Tab").defaultPrevented).toBe(false);
    p.vst.currentTime = 30;
    p.q("mu").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(p.vst.currentTime).toBe(30);
  });

  it("[L18] prawy przycisk myszy na pasku nie zaczyna przeciągania (pasek nie „zamarza”, gdy pointerup nie nadejdzie)", () => {
    const p = mount();
    startPlaying(p);
    const bar = withBar(p);
    ptr(bar, "pointerdown", { clientX: 150, button: 2 });
    // Menu kontekstowe zjada pointerup (macOS/Linux). Odtwarzanie idzie dalej:
    p.vst.currentTime = 80;
    fire(p.video, "timeupdate");
    expect(p.q("pf").style.width).toBe("80%");
  });

  it("przyciski ±15 s przycinają pozycję do zakresu filmu", () => {
    const p = mount();
    startPlaying(p);
    p.vst.currentTime = 5;
    click(p.q("skb"));
    expect(p.vst.currentTime).toBe(0);
    p.vst.currentTime = 95;
    click(p.q("skf"));
    expect(p.vst.currentTime).toBe(100);
    p.vst.currentTime = 40;
    click(p.q("skf"));
    expect(p.vst.currentTime).toBe(55);
  });

  it("[L25] czas ≥ 1 h jest pokazywany jako g:mm:ss", () => {
    const p = mount();
    startPlaying(p);
    p.vst.duration = 3700;
    p.vst.currentTime = 3661;
    fire(p.video, "timeupdate");
    expect(p.q("t").textContent).toBe("1:01:01 / 1:01:40");
    p.vst.duration = 36_000;
    p.vst.currentTime = 59;
    fire(p.video, "timeupdate");
    expect(p.q("t").textContent).toBe("0:59 / 10:00:00");
  });

  it("[U3] kontener bez szerokości (flex bez flex:1, float) dostaje szerokość zapasową; ukryta zakładka (display:none) — nie", () => {
    const flex = mount({}, { run: false });
    Object.defineProperty(flex.root, "clientWidth", { configurable: true, get: () => 0 });
    Object.defineProperty(flex.root, "offsetParent", { configurable: true, get: () => document.body });
    flex.run();
    FakeRO.all[FakeRO.all.length - 1].cb();
    expect(flex.root.style.minWidth).toBe("320px");
    expect(flex.config.mw).toBe("320px");

    const hidden = mount({}, { run: false });
    Object.defineProperty(hidden.root, "clientWidth", { configurable: true, get: () => 0 });
    Object.defineProperty(hidden.root, "offsetParent", { configurable: true, get: () => null });
    hidden.run();
    FakeRO.all[FakeRO.all.length - 1].cb();
    expect(hidden.root.style.minWidth).toBe("");

    const normal = mount({}, { run: false });
    Object.defineProperty(normal.root, "clientWidth", { configurable: true, get: () => 640 });
    Object.defineProperty(normal.root, "offsetParent", { configurable: true, get: () => document.body });
    normal.run();
    FakeRO.all[FakeRO.all.length - 1].cb();
    expect(normal.root.style.minWidth).toBe("");

    // Pion: szerokość zapasowa też respektuje limit wysokości; tryb stały ma własną szerokość.
    expect(parse(gen({ aspectRatio: "9:16" })).config.mw).toBe("min(320px,calc(80vh * 9 / 16))");
    expect(parse(gen({ sizeMode: "fixed" })).config.mw).toBe("");
  });

  it("[U11] przy dostępnym ResizeObserver runtime nie mierzy układu synchronicznie podczas parsowania strony", () => {
    let reads = 0;
    const p = mount({}, { run: false });
    Object.defineProperty(p.root, "clientWidth", { configurable: true, get: () => (reads++, 800) });
    p.run();
    expect(reads).toBe(0);
    FakeRO.all[FakeRO.all.length - 1].cb();
    expect(reads).toBeGreaterThan(0);
  });

  it("[U3] kontener 0×0 nie dostaje pierwszego powiadomienia ResizeObserver — szerokość zapasowa jest ustawiana w najbliższej klatce (przed malowaniem)", () => {
    const p = mount({}, { run: false });
    Object.defineProperty(p.root, "clientWidth", { configurable: true, get: () => 0 });
    Object.defineProperty(p.root, "offsetParent", { configurable: true, get: () => document.body });
    p.run();
    expect(p.root.style.minWidth).toBe("");
    vi.advanceTimersByTime(16);
    expect(p.root.style.minWidth).toBe("320px");
    // Tryb stały ma własną szerokość — bez dodatkowej klatki.
    const before = vi.getTimerCount();
    mount({ sizeMode: "fixed" });
    expect(vi.getTimerCount()).toBe(before);
  });

  it("[U9] player szerszy niż założono w `sizes` postera dostaje większy wariant; węższy nie zmienia atrybutu", () => {
    let width = 640;
    const p = mount({}, { run: false });
    const img = p.q("ps") as HTMLImageElement;
    Object.defineProperty(p.root, "clientWidth", { configurable: true, get: () => width });
    p.run();
    const ro = FakeRO.all[FakeRO.all.length - 1];
    ro.cb();
    expect(img.getAttribute("sizes")).toBe("(max-width: 800px) 100vw, 800px");
    width = 1440;
    ro.cb();
    expect(img.getAttribute("sizes")).toBe("1440px");
    width = 900;
    ro.cb();
    expect(img.getAttribute("sizes")).toBe("1440px");
    // Miniatura ze Storage nie ma srcset — nic do podmiany.
    const plain = mount({ muxPlaybackId: null }, { run: false });
    Object.defineProperty(plain.root, "clientWidth", { configurable: true, get: () => 2000 });
    plain.run();
    FakeRO.all[FakeRO.all.length - 1].cb();
    expect((plain.q("ps") as HTMLImageElement).hasAttribute("sizes")).toBe(false);
  });

  it("[U13] zepsuty poster jest ukrywany (czarne tło z ▶ zamiast ikony błędu i tekstu alt); udane wczytanie przywraca go", () => {
    const p = mount({ title: "Film" });
    const img = p.q("ps") as HTMLImageElement;
    expect(img.style.display).toBe("");
    img.dispatchEvent(new Event("error"));
    expect(img.style.display).toBe("none");
    img.dispatchEvent(new Event("load"));
    expect(img.style.display).toBe("");
    // Obrazek, który padł, zanim skrypt się wykonał (complete + naturalWidth 0).
    const late = mount({}, { run: false });
    const limg = late.q("ps") as HTMLImageElement;
    Object.defineProperty(limg, "complete", { configurable: true, get: () => true });
    Object.defineProperty(limg, "naturalWidth", { configurable: true, get: () => 0 });
    late.run();
    expect(limg.style.display).toBe("none");
    // Bez postera (film bez miniatury) runtime się nie wywraca.
    expect(() => mount({ muxPlaybackId: null, thumbnailUrl: null })).not.toThrow();
  });

  it("progi szerokości: <480 dwa rzędy, <320 bez czasu, <236 bez menu i skipów; ResizeObserver aktualizuje klasy", () => {
    let width = 800;
    const p = mount({}, { run: false });
    Object.defineProperty(p.root, "clientWidth", { configurable: true, get: () => width });
    p.run();
    const classes = () => ["n", "x", "xx"].filter((c) => p.has(c));
    expect(classes()).toEqual([]);
    const ro = FakeRO.all[FakeRO.all.length - 1];
    expect(ro.targets).toEqual([p.root]);
    for (const [w, expected] of [[480, []], [479, ["n"]], [320, ["n"]], [319, ["n", "x"]], [236, ["n", "x"]], [235, ["n", "x", "xx"]], [0, ["n", "x", "xx"]], [1920, []]] as const) {
      width = w;
      ro.cb();
      expect(classes(), String(w)).toEqual(expected);
    }
  });

  it("fokus z klawiatury pokazuje kontrolki (focusin)", () => {
    const p = mount();
    startPlaying(p);
    vi.advanceTimersByTime(3000);
    p.q("mu").dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
    expect(p.has("on")).toBe(true);
  });
});

describe("runtime — jakość, prędkość, głośność, fullscreen", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  const menuItem = (p: Player, menu: string, label: string) =>
    Array.from(p.q(menu).children).find((b) => b.textContent === label) as HTMLElement;

  /** Rozgrzewka z własną listą poziomów w manifeście. */
  function withLevels(levels: any[], o: Partial<PlayerCodeOptions> = {}) {
    const p = mount(o);
    p.io().fire(true);
    finishHlsScript(true);
    const hls = p.hls();
    hls.levels = levels;
    hls.emit(FakeHls.Events.MANIFEST_PARSED);
    hls.levelLoaded();
    return { p, hls, labels: () => Array.from(p.q("qm").children).map((b) => b.textContent) };
  }

  it("[U8] menu jakości jest budowane z poziomów manifestu: każda pozycja ustawia dokładnie swój poziom, „Auto” wraca do ABR", () => {
    // Poziomy jak w demie Mux (kolejność z manifestu, nie rosnąca).
    const { p, hls, labels } = withLevels([
      { width: 1280, height: 720, bitrate: 2493700 },
      { width: 960, height: 540, bitrate: 1625800 },
      { width: 1920, height: 1080, bitrate: 4712400 },
      { width: 640, height: 360, bitrate: 917400 },
      { width: 480, height: 270, bitrate: 595100 },
    ]);
    expect(labels()).toEqual(["Auto", "1080p", "720p", "540p", "360p", "270p"]);
    for (const [label, index] of [["540p", 1], ["1080p", 2], ["270p", 4], ["720p", 0]] as const) {
      click(menuItem(p, "qm", label));
      expect(hls.currentLevel, label).toBe(index);
      expect(p.q("qb").textContent).toBe(label);
      expect(menuItem(p, "qm", label).classList.contains("bgs-sel")).toBe(true);
    }
    click(menuItem(p, "qm", "Auto"));
    expect(hls.currentLevel).toBe(-1);
    expect(p.q("qb").textContent).toBe("Auto");
  });

  it("[U8] film pionowy: etykieta z krótszego boku; dwa poziomy tej samej rozdzielczości → jedna pozycja (wyższy bitrate)", () => {
    const portrait = withLevels([{ width: 270, height: 480 }, { width: 720, height: 1280 }, { width: 1080, height: 1920 }]);
    expect(portrait.labels()).toEqual(["Auto", "1080p", "720p", "270p"]);
    click(menuItem(portrait.p, "qm", "720p"));
    expect(portrait.hls.currentLevel).toBe(1);

    const dup = withLevels([{ width: 1280, height: 720, bitrate: 2_000_000 }, { width: 1280, height: 720, bitrate: 3_000_000 }, { height: 1080 }, { width: 0, height: 0 }]);
    expect(dup.labels()).toEqual(["Auto", "1080p", "720p"]);
    click(menuItem(dup.p, "qm", "720p"));
    expect(dup.hls.currentLevel).toBe(1);
  });

  it("[L23] menu nie zawiera pozycji, których film nie ma (np. „480p” przy poziomach 540p/1080p); jeden poziom → brak menu jakości", () => {
    const two = withLevels([{ width: 960, height: 540 }, { width: 1920, height: 1080 }]);
    expect(two.labels()).toEqual(["Auto", "1080p", "540p"]);
    expect(two.p.q("qw").style.display).toBe("");
    const one = withLevels([{ width: 1280, height: 720 }]);
    expect(one.p.q("qw").style.display).toBe("none");
  });

  it("[L23] po ponownym podpięciu HLS etykieta jakości wraca do „Auto” (nowa instancja jest w trybie auto)", () => {
    const p = mount({ storagePath: "" });
    const hls = startPlaying(p);
    click(menuItem(p, "qm", "720p"));
    hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.OTHER_ERROR));
    click(p.q("rb"));
    p.hls().emit(FakeHls.Events.MANIFEST_PARSED);
    expect(p.hls().currentLevel).toBe(-1);
    expect(p.q("qb").textContent).toBe("Auto");
  });

  it("prędkość ustawia playbackRate i etykietę", () => {
    const p = mount();
    startPlaying(p);
    click(menuItem(p, "sm", "1.5x"));
    expect(p.video.playbackRate).toBe(1.5);
    expect(p.q("sb").textContent).toBe("1.5x");
    click(menuItem(p, "sm", "Normalna"));
    expect(p.video.playbackRate).toBe(1);
    expect(p.q("sb").textContent).toBe("1x");
  });

  it("[L12] prędkość przeżywa zmianę źródła (algorytm load resetuje playbackRate do defaultPlaybackRate)", () => {
    const p = mount();
    // Widz ustawia 1.5x przed startem; potem attachMedia()/fallback MP4/recoverMediaError ustawiają nowe src.
    click(menuItem(p, "sm", "1.5x"));
    expect(p.q("sb").textContent).toBe("1.5x");
    // Symulacja kroku „set playbackRate to defaultPlaybackRate" z algorytmu load:
    p.video.playbackRate = p.video.defaultPlaybackRate;
    expect(p.video.playbackRate).toBe(1.5);
  });

  it("wyciszenie i suwak głośności (bez dodatkowego audio działają na <video>)", () => {
    const p = mount();
    startPlaying(p);
    click(p.q("mu"));
    expect(p.video.muted).toBe(true);
    expect(p.has("mut")).toBe(true);
    expect(p.q("mu").getAttribute("aria-label")).toBe("Włącz dźwięk");
    expect((p.q("vol") as HTMLInputElement).value).toBe("0");
    click(p.q("mu"));
    expect(p.video.muted).toBe(false);
    const vol = p.q("vol") as HTMLInputElement;
    vol.value = "0";
    vol.dispatchEvent(new Event("input"));
    expect(p.video.muted).toBe(true);
    expect(p.video.volume).toBe(0);
    // Odciszenie przy głośności 0 przywraca 100%.
    click(p.q("mu"));
    expect(p.video.muted).toBe(false);
    expect(p.video.volume).toBe(1);
    vol.value = "0.35";
    vol.dispatchEvent(new Event("input"));
    expect(p.video.volume).toBeCloseTo(0.35);
    expect(p.has("mut")).toBe(false);
  });

  it("fullscreen: iPhone (brak API na elemencie) → video.webkitEnterFullscreen(); wyjątek jest połykany", () => {
    const p = mount();
    const enter = vi.fn();
    (p.video as any).webkitEnterFullscreen = enter;
    click(p.q("fs"));
    expect(enter).toHaveBeenCalledTimes(1);
    (p.video as any).webkitEnterFullscreen = () => {
      throw new DOMException("InvalidStateError");
    };
    expect(() => click(p.q("fs"))).not.toThrow();
    delete (p.video as any).webkitEnterFullscreen;
    expect(() => click(p.q("fs"))).not.toThrow();
  });

  it("fullscreen: requestFullscreen, przy odrzuceniu fallback; starszy Safari → webkitRequestFullscreen", async () => {
    const p = mount();
    const enter = vi.fn();
    (p.video as any).webkitEnterFullscreen = enter;
    (p.root as any).requestFullscreen = vi.fn(() => Promise.resolve());
    click(p.q("fs"));
    await flush();
    expect((p.root as any).requestFullscreen).toHaveBeenCalledTimes(1);
    expect(enter).not.toHaveBeenCalled();
    (p.root as any).requestFullscreen = vi.fn(() => Promise.reject(new TypeError("fullscreen error")));
    click(p.q("fs"));
    await flush();
    expect(enter).toHaveBeenCalledTimes(1);
    // API bez obietnicy (stare przeglądarki) nie wywraca kodu.
    (p.root as any).requestFullscreen = vi.fn(() => undefined);
    expect(() => click(p.q("fs"))).not.toThrow();

    const old = mount();
    (old.root as any).webkitRequestFullscreen = vi.fn();
    click(old.q("fs"));
    expect((old.root as any).webkitRequestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("[U22] podwójne kliknięcie myszą w kadr = pełny ekran (po starcie); dotyk i stan przed startem — nie", () => {
    const p = mount();
    (p.root as any).requestFullscreen = vi.fn(() => Promise.resolve());
    p.video.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect((p.root as any).requestFullscreen).not.toHaveBeenCalled();
    startPlaying(p);
    ptr(p.video, "pointerdown");
    p.video.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect((p.root as any).requestFullscreen).toHaveBeenCalledTimes(1);
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    p.video.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect((p.root as any).requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("[U16] pełny ekran zablokowany (iframe bez allowfullscreen) → przycisk ukryty; iPhone (webkitEnterFullscreen) → widoczny", () => {
    Object.defineProperty(document, "fullscreenEnabled", { configurable: true, get: () => false });
    try {
      const blocked = mount();
      expect(blocked.q("fs").style.display).toBe("none");
      const iphone = mount({}, { run: false });
      (iphone.video as any).webkitEnterFullscreen = () => {};
      iphone.run();
      expect(iphone.q("fs").style.display).toBe("");
    } finally {
      delete (document as any).fullscreenEnabled;
    }
    expect(mount().q("fs").style.display).toBe("");
  });

  it("fullscreen: drugi klik wychodzi (exitFullscreen / webkitExitFullscreen)", () => {
    const p = mount();
    (p.root as any).requestFullscreen = vi.fn(() => Promise.resolve());
    const exit = vi.fn();
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => p.root });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: exit });
    click(p.q("fs"));
    expect(exit).toHaveBeenCalledTimes(1);
    expect((p.root as any).requestFullscreen).not.toHaveBeenCalled();
  });

  it("[L26] gdy w fullscreen jest INNY element strony hosta, przycisk playera wchodzi w swój fullscreen zamiast zamykać cudzy", () => {
    const p = mount();
    (p.root as any).requestFullscreen = vi.fn(() => Promise.resolve());
    const other = document.createElement("div");
    document.body.appendChild(other);
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => other });
    Object.defineProperty(document, "exitFullscreen", { configurable: true, value: vi.fn() });
    click(p.q("fs"));
    expect((p.root as any).requestFullscreen).toHaveBeenCalledTimes(1);
  });
});

describe("runtime — dual audio (R-12, R-13, R-14)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  const dual = (o: Partial<PlayerCodeOptions> = {}) => mount({ audioTrackUrl: AUDIO, ...o });

  it("wideo jest zawsze wyciszone, audio ma preload=none do rozgrzewki", () => {
    const p = dual();
    expect(p.video.muted).toBe(true);
    expect((p.audio as HTMLAudioElement).getAttribute("preload")).toBe("none");
    expect((p.audio as HTMLAudioElement).getAttribute("src")).toBe(AUDIO);
    p.io().fire(true);
    expect((p.audio as HTMLAudioElement).preload).toBe("metadata");
    expect((p.ast as MediaState).play).toBe(0);
  });

  it("pierwsze kliknięcie odblokowuje <audio> w tym samym geście (play + pause), raz na cały czas życia", () => {
    const p = dual();
    const ast = p.ast as MediaState;
    click(p.q("bp"));
    expect(ast.play).toBe(1);
    expect(ast.pause).toBeGreaterThanOrEqual(1);
    expect(ast.paused).toBe(true);
    click(p.q("bp"));
    click(p.q("bp"));
    expect(ast.play).toBe(1);
  });

  it("audio startuje na „playing”, pauzuje na „waiting”/„pause”/„ended” i dosuwa się do pozycji wideo", () => {
    const p = dual();
    const ast = p.ast as MediaState;
    warmToManifest(p);
    click(p.q("bp"));
    p.vst.readyState = 4;
    p.vst.duration = 100;
    p.vst.currentTime = 7;
    fire(p.video, "playing");
    expect(ast.play).toBe(2);
    expect(ast.paused).toBe(false);
    expect(ast.currentTime).toBe(7);

    fire(p.video, "waiting");
    expect(ast.paused).toBe(true);
    expect(p.has("busy")).toBe(true);
    p.vst.currentTime = 7.05;
    ast.seeks.length = 0;
    fire(p.video, "playing");
    expect(ast.paused).toBe(false);
    // Różnica 0,05 s < 0,1 s — bez zbędnego seeka audio.
    expect(ast.seeks).toEqual([]);

    click(p.q("pl"));
    expect(ast.paused).toBe(true);
    click(p.q("pl"));
    fire(p.video, "playing");
    p.vst.ended = true;
    fire(p.video, "ended");
    expect(ast.paused).toBe(true);
  });

  it("seek, prędkość i korekta dryfu co 5 s (próg 0,3 s) obejmują audio", () => {
    const p = dual();
    const ast = p.ast as MediaState;
    startPlaying(p);
    p.vst.currentTime = 33;
    fire(p.video, "seeked");
    expect(ast.currentTime).toBe(33);

    click(Array.from(p.q("sm").children).find((b) => b.textContent === "2x") as HTMLElement);
    expect(p.video.playbackRate).toBe(2);
    expect((p.audio as HTMLAudioElement).playbackRate).toBe(2);
    p.video.playbackRate = 1;
    fire(p.video, "ratechange");
    expect((p.audio as HTMLAudioElement).playbackRate).toBe(1);

    p.vst.currentTime = 40;
    ast.currentTime = 40.25;
    ast.seeks.length = 0;
    vi.advanceTimersByTime(5000);
    expect(ast.seeks).toEqual([]);
    ast.currentTime = 40.5;
    ast.seeks.length = 0;
    vi.advanceTimersByTime(5000);
    expect(ast.seeks).toEqual([40]);
    // Na pauzie korekta nie działa.
    click(p.q("pl"));
    ast.currentTime = 99;
    ast.seeks.length = 0;
    vi.advanceTimersByTime(20_000);
    expect(ast.seeks).toEqual([]);
  });

  it("głośność i wyciszenie sterują <audio>; <video> pozostaje wyciszone", () => {
    const p = dual();
    const audio = p.audio as HTMLAudioElement;
    startPlaying(p);
    click(p.q("mu"));
    expect(audio.muted).toBe(true);
    expect(p.video.muted).toBe(true);
    click(p.q("mu"));
    expect(audio.muted).toBe(false);
    expect(p.video.muted).toBe(true);
    const vol = p.q("vol") as HTMLInputElement;
    vol.value = "0.5";
    vol.dispatchEvent(new Event("input"));
    expect(audio.volume).toBe(0.5);
    expect(p.video.muted).toBe(true);
  });

  it("[L14] gdy audio.play() zostaje odrzucone (np. iOS poza gestem): ikona wyciszenia, a następne dotknięcie playera wznawia dźwięk", async () => {
    const p = dual();
    const ast = p.ast as MediaState;
    startPlaying(p);
    ast.paused = true;
    ast.reject = "NotAllowedError";
    fire(p.video, "playing");
    await flush();
    expect(ast.paused).toBe(true);
    expect(p.has("act")).toBe(true);
    expect(p.errorText()).toBeNull();
    expect(p.has("mut")).toBe(true);
    // Dotknięcie = gest użytkownika: audio rusza i ikona wraca do faktycznego stanu.
    ast.reject = "";
    const plays = ast.play;
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    expect(ast.play).toBe(plays + 1);
    expect(ast.paused).toBe(false);
    expect(p.has("mut")).toBe(false);
    // Jednorazowo: kolejne dotknięcia nie wołają play() na audio.
    ptr(p.video, "pointerdown", { pointerType: "touch" });
    expect(ast.play).toBe(plays + 1);
  });
});

describe("runtime — sprzątanie i wycieki (pkt 1)", () => {
  beforeEach(setupBrowser);
  afterEach(teardownBrowser);

  it("[L13] po usunięciu kontenera z DOM (SPA, Turbo, pjax) player niszczy instancję Hls i zatrzymuje timery", () => {
    const p = mount({ audioTrackUrl: AUDIO });
    const hls = startPlaying(p);
    p.root.remove();
    vi.advanceTimersByTime(60_000);
    expect(hls.destroyed).toBe(true);
  });

  it("[L13] przed rozgrzewką player nie ma żadnych timerów ani nasłuchów na window; po usunięciu z DOM sprząta interwał i „online”", () => {
    const before = vi.getTimerCount();
    const p = mount({ audioTrackUrl: AUDIO, muxPlaybackId: null });
    // Jedyny „timer" po starcie to jednorazowa klatka (requestAnimationFrame) sprawdzająca szerokość kontenera (U3).
    vi.advanceTimersByTime(16);
    expect(vi.getTimerCount()).toBe(before);
    expect(windowListeners).toHaveLength(0);
    p.io().fire(true);
    expect(vi.getTimerCount()).toBe(before + 1);
    expect(windowListeners.map(([type]) => type)).toEqual(["online"]);
    const removed: string[] = [];
    const realRemove = window.removeEventListener.bind(window);
    window.removeEventListener = ((type: string, fn: any, o: any) => {
      removed.push(type);
      realRemove(type, fn, o);
    }) as any;
    try {
      p.root.remove();
      vi.advanceTimersByTime(5000);
      expect(vi.getTimerCount()).toBe(before);
      expect(removed).toEqual(["online"]);
    } finally {
      window.removeEventListener = realRemove as any;
    }
  });

  it("[L13] kontener wstawiony z powrotem do DOM (np. przeniesiony przez framework) działa po kliknięciu od zapamiętanej pozycji", () => {
    const p = mount({ storagePath: "" });
    const first = startPlaying(p);
    p.vst.currentTime = 20;
    p.root.remove();
    vi.advanceTimersByTime(5000);
    expect(first.destroyed).toBe(true);
    expect(p.has("act")).toBe(false);
    document.body.appendChild(p.root);
    click(p.q("bp"));
    const second = p.hls();
    expect(second).not.toBe(first);
    second.emit(FakeHls.Events.MANIFEST_PARSED);
    expect(second.log.filter((l) => l.startsWith("startLoad"))).toEqual(["startLoad:20"]);
  });

  it("[U18] błąd przy braku sieci ma własny komunikat; powrót sieci nadal sam wznawia oglądanie", () => {
    const p = mount({ storagePath: "" });
    const hls = startPlaying(p);
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    try {
      hls.emit(FakeHls.Events.ERROR, fatal(FakeHls.ErrorTypes.OTHER_ERROR));
      expect(p.errorText()).toBe("Brak połączenia z internetem.");
      expect(p.q("rb")).not.toBeNull();
    } finally {
      delete (navigator as any).onLine;
    }
    const before = FakeHls.instances.length;
    window.dispatchEvent(new Event("online"));
    expect(FakeHls.instances.length).toBe(before + 1);
    expect(p.errorText()).toBeNull();
  });

  it("stan obecny [L15]: dwa playery mogą grać jednocześnie — start drugiego nie pauzuje pierwszego", () => {
    const a = mount();
    const b = mount();
    a.io().fire(true);
    b.io().fire(true);
    finishHlsScript(true);
    FakeHls.instances.forEach((x) => x.emit(FakeHls.Events.MANIFEST_PARSED));
    click(a.q("bp"));
    click(b.q("bp"));
    expect(a.vst.paused).toBe(false);
    expect(b.vst.paused).toBe(false);
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. EmbedDialog
// ═════════════════════════════════════════════════════════════════════════════
describe("EmbedDialog (pkt 4)", () => {
  const writeText = vi.fn((_text: string): Promise<void> => Promise.resolve());

  beforeEach(() => {
    h.db.ops = [];
    h.db.selectResult = { data: null, error: null };
    h.db.writeError = null;
    h.toast.success.mockClear();
    h.toast.error.mockClear();
    writeText.mockClear();
    writeText.mockImplementation(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    delete (navigator as any).clipboard;
  });

  const props = {
    open: true,
    onOpenChange: () => {},
    videoUrl: MP4,
    videoId: "11111111-2222-3333-4444-555555555555",
    thumbnailUrl: THUMB,
    transcription: null,
    storage_path: "user-1/video.mp4",
    mux_playback_id: PLAYBACK_ID,
    mux_status: "ready",
    audio_track_path: null,
    aspect_ratio: "16:9",
  };
  const renderDialog = (extra: Record<string, unknown> = {}) => render(createElement(EmbedDialog as any, { ...props, ...extra }));
  const srcDoc = () => (screen.getByTitle("Podgląd embed") as HTMLIFrameElement).getAttribute("srcdoc") || "";
  const copy = async () => {
    fireEvent.click(screen.getByRole("button", { name: /Kopiuj kod/ }));
    await waitFor(() => expect(h.toast.success.mock.calls.length + h.toast.error.mock.calls.length).toBeGreaterThan(0));
  };
  const enableRestriction = (domain: string) => {
    fireEvent.click(screen.getByText("Zaawansowane"));
    fireEvent.click(screen.getByLabelText("Ogranicz do domeny"));
    fireEvent.change(screen.getByPlaceholderText("np. mojastrona.pl"), { target: { value: domain } });
  };
  const writes = () => h.db.ops.filter((o) => o.type !== "select");
  /** Kod widoczny po kliknięciu „Pokaż kod" (to, co trafi do schowka). */
  const shownCode = () => {
    if (!document.querySelector("code")) fireEvent.click(screen.getByRole("button", { name: /Pokaż kod/ }));
    return (document.querySelector("code") as HTMLElement).textContent || "";
  };
  /** Dialog otwarty dla filmu z zapisanym ograniczeniem domeny. */
  const renderSaved = async (domains: string[]) => {
    h.db.selectResult = { data: { restrict_domain: true, allowed_domains: domains }, error: null };
    renderDialog();
    await waitFor(() => expect((screen.getByLabelText("Ogranicz do domeny") as HTMLElement).getAttribute("aria-checked")).toBe("true"));
  };

  it("podgląd zawiera snippet z HLS; kopiowanie daje dokładnie kod z podglądu", async () => {
    renderDialog();
    expect(srcDoc()).toContain(`https://stream.mux.com/${PLAYBACK_ID}.m3u8`);
    expect(srcDoc()).toContain('class="bgs-player"');
    await copy();
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0] as string;
    expect(srcDoc()).toContain(copied);
    expect(copied).not.toContain("get-embed-url");
    expect(h.toast.success).toHaveBeenCalledWith("Kod skopiowany do schowka");
  });

  it("tytuł z propsów trafia do aria-label i alt w snippecie", () => {
    renderDialog({ title: `Mój "film" <b>` });
    expect(srcDoc()).toContain("Odtwarzacz wideo: M&#243;j &quot;film&quot; &lt;b&gt;");
  });

  it("[L28] VideoPlayer.tsx przekazuje tytuł filmu do EmbedDialog", () => {
    const source = readFileSync(resolve(REPO, "src/pages/VideoPlayer.tsx"), "utf8");
    const usage = source.slice(source.indexOf("<EmbedDialog"));
    expect(usage.slice(0, usage.indexOf("/>"))).toMatch(/\btitle=/);
  });

  it("„Ogranicz do domeny”: normalizacja wpisu, zapis samego hosta, snippet z bramką bez publicznego MP4", async () => {
    renderDialog();
    enableRestriction("  https://www.Sklep.Example.pl:8443/koszyk?x=1 ");
    expect(screen.getByText("Zostanie zapisane jako: sklep.example.pl")).toBeTruthy();
    await copy();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      table: "video_embed_settings",
      type: "upsert",
      payload: { video_id: props.videoId, restrict_domain: true, allowed_domains: ["sklep.example.pl"] },
      options: { onConflict: "video_id" },
    });
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("get-embed-url");
    expect(copied).toContain(props.videoId);
    expect(copied).not.toContain("/storage/v1/object/public/videos/");
    expect(h.toast.success).toHaveBeenCalledWith("Kod skopiowany do schowka", { description: "Film zadziała tylko na: sklep.example.pl" });
    expect(h.toast.error).not.toHaveBeenCalled();
  });

  it("kilka domen po przecinku trafia do allowed_domains (bramka dopuszcza każdą z nich)", async () => {
    renderDialog();
    enableRestriction("a.pl, https://www.b.pl/x; c.pl");
    expect(screen.getByText("Zostanie zapisane jako: a.pl, b.pl, c.pl")).toBeTruthy();
    await copy();
    expect(writes()[0].payload.allowed_domains).toEqual(["a.pl", "b.pl", "c.pl"]);
  });

  it("[L30] podgląd nie pokazuje fałszywej odmowy: przy ograniczeniu domeny ramka dostaje ten sam player bez bramki + wyjaśnienie", async () => {
    renderDialog();
    const before = srcDoc();
    enableRestriction("example.pl");
    await waitFor(() => expect(screen.getByText(/Podgląd pomija ograniczenie domeny/)).toBeTruthy());
    // Ramka srcdoc nie ma domeny, więc bramka zawsze odpowiedziałaby 403 („Ten film nie jest dostępny na tej stronie").
    await new Promise((r) => setTimeout(r, 400));
    expect(srcDoc()).not.toContain("get-embed-url");
    expect(srcDoc()).toBe(before);
    // Kod do skopiowania bramkę ma.
    expect(shownCode()).toContain("get-embed-url");
  });

  it("[L7] dialog po otwarciu wczytuje zapisane ograniczenie domeny: pole zaznaczone, domeny wpisane, kod z bramką", async () => {
    await renderSaved(["example.pl", "sklep.example.com"]);
    expect(h.db.ops[0]).toMatchObject({ table: "video_embed_settings", type: "select", filters: [["video_id", props.videoId]] });
    expect((screen.getByPlaceholderText("np. mojastrona.pl") as HTMLInputElement).value).toBe("example.pl, sklep.example.com");
    expect(screen.getByText(/Zapisane ograniczenie tego filmu: example\.pl, sklep\.example\.com/)).toBeTruthy();
    expect(shownCode()).toContain("get-embed-url");
  });

  it("[L7] zapisane ograniczenie bez zmian: kopiowanie niczego nie zapisuje (i nie czeka na bazę przed schowkiem)", async () => {
    await renderSaved(["example.pl"]);
    await copy();
    expect(writes()).toHaveLength(0);
    expect(writeText.mock.calls[0][0]).toContain("get-embed-url");
  });

  it("[L7] zmiana zapisanej domeny zapisuje nową listę (upsert po video_id)", async () => {
    await renderSaved(["example.pl"]);
    fireEvent.change(screen.getByPlaceholderText("np. mojastrona.pl"), { target: { value: "nowa.pl" } });
    await copy();
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ type: "upsert", payload: { restrict_domain: true, allowed_domains: ["nowa.pl"] } });
    // Drugie kopiowanie tego samego ustawienia nie zapisuje ponownie.
    h.toast.success.mockClear();
    await copy();
    expect(writes()).toHaveLength(1);
  });

  it("[L7] wyłączone ograniczenie w bazie (restrict_domain=false) nie zaznacza pola", async () => {
    h.db.selectResult = { data: { restrict_domain: false, allowed_domains: ["example.pl"] }, error: null };
    renderDialog();
    await new Promise((r) => setTimeout(r, 50));
    fireEvent.click(screen.getByText("Zaawansowane"));
    expect((screen.getByLabelText("Ogranicz do domeny") as HTMLElement).getAttribute("aria-checked")).toBe("false");
    expect(screen.queryByText(/Zapisane ograniczenie/)).toBeNull();
  });

  it("[L7] spóźniona odpowiedź z bazy nie nadpisuje tego, co użytkownik już wpisał", async () => {
    let release: (v: any) => void = () => {};
    h.db.selectResult = new Promise((r) => (release = r)) as any;
    renderDialog();
    enableRestriction("moja.pl");
    release({ data: { restrict_domain: true, allowed_domains: ["stara.pl"] }, error: null });
    await waitFor(() => expect(screen.getByText(/Zapisane ograniczenie tego filmu: stara\.pl/)).toBeTruthy());
    expect((screen.getByPlaceholderText("np. mojastrona.pl") as HTMLInputElement).value).toBe("moja.pl");
  });

  it("nieprawidłowa domena: komunikat w dialogu, błąd przy kopiowaniu, nic nie trafia do schowka ani bazy", async () => {
    renderDialog();
    enableRestriction("a.pl, exa_mple.pl");
    expect(screen.getByText(/Nieprawidłowa domena: „exa_mple\.pl”/)).toBeTruthy();
    // Do czasu poprawienia wpisu kod jest bez bramki (żadna domena nie jest zapisywana).
    expect(shownCode()).not.toContain("get-embed-url");
    await copy();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
  });

  it("[L7] kopiowanie kodu BEZ ograniczenia nie dotyka bazy (nie zdejmuje ochrony z wcześniej wklejonych embedów)", async () => {
    renderDialog();
    await copy();
    expect(writes()).toHaveLength(0);
    expect(h.toast.success).toHaveBeenCalledWith("Kod skopiowany do schowka");
  });

  it("[L7] odznaczenie pola przy zapisanym ograniczeniu: kopiowanie nadal nie rusza bazy; wyłączenie to osobna, jawna akcja", async () => {
    await renderSaved(["example.pl"]);
    fireEvent.click(screen.getByLabelText("Ogranicz do domeny"));
    await copy();
    expect(writes()).toHaveLength(0);
    expect(writeText.mock.calls[0][0]).not.toContain("get-embed-url");
    h.toast.success.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Wyłącz ograniczenie dla tego filmu" }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledTimes(1));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({ type: "update", payload: { restrict_domain: false }, filters: [["video_id", props.videoId]] });
    expect(screen.queryByText(/Zapisane ograniczenie/)).toBeNull();
  });

  it("[L7] nieudane wyłączenie ograniczenia zostawia informację o zapisanej domenie i pokazuje błąd", async () => {
    await renderSaved(["example.pl"]);
    fireEvent.click(screen.getByLabelText("Ogranicz do domeny"));
    h.db.writeError = { message: "permission denied", code: "42501" };
    fireEvent.click(screen.getByRole("button", { name: "Wyłącz ograniczenie dla tego filmu" }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledTimes(1));
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(screen.getByText(/Zapisane ograniczenie tego filmu: example\.pl/)).toBeTruthy();
  });

  it("[L3] błąd zapisu ustawień domeny: komunikat o błędzie, nic nie trafia do schowka, żadnego „Kod skopiowany”", async () => {
    h.db.writeError = { message: "new row violates row-level security policy", code: "42501" };
    renderDialog();
    enableRestriction("example.pl");
    await copy();
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(h.toast.error.mock.calls[0][0]).toMatch(/Nie udało się zapisać ograniczenia domeny/);
    expect(writeText).not.toHaveBeenCalled();
    // Po usunięciu przyczyny ponowna próba zapisuje i kopiuje.
    h.db.writeError = null;
    await waitFor(() => expect((screen.getByRole("button", { name: /Kopiuj kod/ }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: /Kopiuj kod/ }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledTimes(1));
    expect(writeText).toHaveBeenCalledTimes(1);
  });

  it("[L3] odrzucony zapis do schowka (Safari po await, brak uprawnień): błąd zamiast sukcesu i kod pokazany do ręcznego skopiowania", async () => {
    writeText.mockImplementation(() => Promise.reject(new DOMException("NotAllowedError")));
    renderDialog();
    await copy();
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error.mock.calls[0][0]).toMatch(/Zaznacz kod i skopiuj go ręcznie/);
    expect(document.querySelector("code")).not.toBeNull();
  });

  it("[L3] brak navigator.clipboard (strona po http, stara przeglądarka) nie wywraca dialogu", async () => {
    delete (navigator as any).clipboard;
    renderDialog();
    await copy();
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(document.querySelector("code")).not.toBeNull();
  });

  it("[L3] Safari: gdy przed kopiowaniem trzeba zapisać domenę, schowek dostaje obietnicę jeszcze w trakcie kliknięcia (ClipboardItem)", async () => {
    const items: any[] = [];
    class FakeClipboardItem {
      constructor(public data: Record<string, Promise<Blob>>) {
        items.push(this);
      }
    }
    vi.stubGlobal("ClipboardItem", FakeClipboardItem);
    const write = vi.fn((list: any[]) => list[0].data["text/plain"].then(() => undefined));
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText, write } });
    renderDialog();
    enableRestriction("example.pl");
    fireEvent.click(screen.getByRole("button", { name: /Kopiuj kod/ }));
    // Synchronicznie w geście: write() już wywołane, zanim baza odpowiedziała.
    expect(write).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledTimes(1));
    expect(writeText).not.toHaveBeenCalled();
    const blob: Blob = await items[0].data["text/plain"];
    expect(blob.type).toBe("text/plain");
    expect(blob.size).toBeGreaterThan(1000);
    expect(writes()).toHaveLength(1);

    // Błąd zapisu: obietnica zostaje odrzucona, więc do schowka nic nie trafia.
    h.toast.success.mockClear();
    h.db.writeError = { message: "x" };
    fireEvent.change(screen.getByPlaceholderText("np. mojastrona.pl"), { target: { value: "inna.pl" } });
    fireEvent.click(screen.getByRole("button", { name: /Kopiuj kod/ }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledTimes(1));
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    await expect(items[1].data["text/plain"]).rejects.toBeTruthy();
  });

  it("[L29] zaznaczone „Ogranicz do domeny” z pustym polem: ostrzeżenie w dialogu, kod nie jest kopiowany, baza nietknięta", async () => {
    renderDialog();
    fireEvent.click(screen.getByText("Zaawansowane"));
    fireEvent.click(screen.getByLabelText("Ogranicz do domeny"));
    expect(screen.getByText(/Wpisz domenę, na której film ma działać/)).toBeTruthy();
    await copy();
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(h.toast.error).toHaveBeenCalledTimes(1);
    expect(writeText).not.toHaveBeenCalled();
    expect(writes()).toHaveLength(0);
    // Same spacje i przecinki to też pusty wpis.
    fireEvent.change(screen.getByPlaceholderText("np. mojastrona.pl"), { target: { value: " , " } });
    expect(screen.getByText(/Wpisz domenę, na której film ma działać/)).toBeTruthy();
  });

  it("[L22] tryb stały: jedno pole szerokości, wysokość wyliczona z proporcji; szerokość < 120 px ma widoczne ostrzeżenie", () => {
    renderDialog({ aspect_ratio: "9:16" });
    fireEvent.click(screen.getByLabelText("Stały rozmiar"));
    const inputs = screen.getAllByRole("spinbutton") as HTMLInputElement[];
    expect(inputs).toHaveLength(1);
    expect(screen.getByText("× 1138 px")).toBeTruthy();
    fireEvent.change(inputs[0], { target: { value: "360" } });
    expect(screen.getByText("× 640 px")).toBeTruthy();
    expect(screen.queryByText(/co najmniej 120 px/)).toBeNull();
    fireEvent.change(inputs[0], { target: { value: "50" } });
    expect(screen.getByText(/co najmniej 120 px — kod użyje 640 px/)).toBeTruthy();
    expect(shownCode()).toContain("width:640px");
  });

  it("[L5] te same ustawienia dają ten sam kod (stałe id kontenera): zmiana i powrót nie zostawiają innego podglądu", async () => {
    renderDialog();
    fireEvent.click(screen.getByLabelText("Stały rozmiar"));
    await waitFor(() => expect(srcDoc()).toContain("width:640px"));
    const input = (screen.getAllByRole("spinbutton") as HTMLInputElement[])[0];
    const before = srcDoc();
    fireEvent.change(input, { target: { value: "641" } });
    fireEvent.change(input, { target: { value: "640" } });
    await new Promise((r) => setTimeout(r, 400));
    expect(srcDoc()).toBe(before);
    // Ponowne otwarcie dialogu dla tego samego filmu też nie zmienia id.
    const id = /id="(p[a-z0-9]{8})"/.exec(before)![1];
    expect(shownCode()).toContain(`id="${id}"`);
  });

  it("[L5] wpisywanie szerokości nie przeładowuje ramki podglądu co znak (jedno przeładowanie po chwili)", async () => {
    renderDialog();
    fireEvent.click(screen.getByLabelText("Stały rozmiar"));
    await waitFor(() => expect(srcDoc()).toContain("width:640px"));
    const input = (screen.getAllByRole("spinbutton") as HTMLInputElement[])[0];
    const seen = new Set<string>([srcDoc()]);
    for (const value of ["8", "80", "800"]) {
      fireEvent.change(input, { target: { value } });
      seen.add(srcDoc());
    }
    expect(seen.size).toBe(1);
    await waitFor(() => expect(srcDoc()).toContain("width:800px"));
    // Kod do skopiowania jest zawsze aktualny — bez czekania na podgląd.
    fireEvent.change(input, { target: { value: "900" } });
    expect(shownCode()).toContain("width:900px");
  });

  it("[L30] podgląd: iframe pozwala na pełny ekran i jest odizolowany od panelu (sandbox bez allow-same-origin)", () => {
    renderDialog();
    const iframe = screen.getByTitle("Podgląd embed") as HTMLIFrameElement;
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.hasAttribute("allowfullscreen")).toBe(true);
    expect(iframe.getAttribute("allow")).toBeNull();
  });

  it("[U9] „Player jest daleko w dole strony” przełącza poster na leniwe ładowanie", () => {
    renderDialog();
    expect(shownCode()).toContain('fetchpriority="high"');
    fireEvent.click(screen.getByText("Zaawansowane"));
    fireEvent.click(screen.getByLabelText("Player jest daleko w dole strony"));
    expect(shownCode()).toContain('loading="lazy"');
    expect(shownCode()).not.toContain("fetchpriority");
  });

  it("dual audio i 9:16 z propsów trafiają do kodu", () => {
    renderDialog({ audio_track_path: "uuid_audio.mp3", aspect_ratio: "9:16" });
    expect(srcDoc()).toContain("/storage/v1/object/public/audio-tracks/uuid_audio.mp3");
    expect(srcDoc()).toContain("aspect-ratio:9/16");
  });

  it("film bez Mux / w trakcie przetwarzania: kod z samym MP4", () => {
    renderDialog({ mux_status: "preparing" });
    expect(srcDoc()).not.toContain(".m3u8");
    expect(srcDoc()).not.toContain("image.mux.com");
    expect(srcDoc()).toContain("/storage/v1/object/public/videos/user-1/video.mp4");
  });

  it("[L32] „Kopiuj kod” na zakładce bez kodu (Email) jest nieaktywny — nic nie trafia do schowka", async () => {
    renderDialog();
    const tab = screen.getByRole("tab", { name: /Email/ });
    fireEvent.mouseDown(tab, { button: 0 });
    fireEvent.click(tab);
    expect(screen.getByText("Osadzanie w emailach")).toBeTruthy();
    const button = screen.getByRole("button", { name: /Kopiuj kod/ }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    await new Promise((r) => setTimeout(r, 20));
    expect(writeText).not.toHaveBeenCalled();
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it("[L31] opcje bez wpływu na kod („Fallback (iframe)”, „Starszy kod embed”, „oEmbed URL”, „Metadane SEO”) są wyłączone i oznaczone „Wkrótce”", () => {
    renderDialog();
    fireEvent.click(screen.getByText("Zaawansowane"));
    const before = srcDoc();
    for (const name of [/Fallback \(iframe\)/, /Starszy kod embed/, /oEmbed URL/, /Metadane SEO/]) {
      const control = screen.getByLabelText(name) as HTMLButtonElement;
      expect(control.disabled, String(name)).toBe(true);
      fireEvent.click(control);
    }
    expect(screen.getAllByText("Wkrótce").length).toBeGreaterThanOrEqual(4);
    expect(srcDoc()).toBe(before);
  });
});
