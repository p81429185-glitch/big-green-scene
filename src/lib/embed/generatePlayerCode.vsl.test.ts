/* eslint-disable @typescript-eslint/no-explicit-any -- atrapy przeglądarki */
/**
 * Tryb VSL: generator (walidacja, wstrzyknięcia) i runtime wykonywany w jsdom na atrapach mediów, Hls i IntersectionObserver.
 * Zgodność snippetu bez VSL pilnuje generatePlayerCode.golden.test.ts.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { gzipSync } from "node:zlib";
import * as acorn from "acorn";
import { DEFAULT_VSL_SETTINGS, type VslSettings, type VslTrackPayload } from "@/lib/vsl/types";
import { generatePlayerCode, type PlayerCodeOptions } from "./generatePlayerCode";
import { VSL_RUNTIME } from "./vslRuntime";
import { safeCtaUrl, safeRevealSelector } from "./vslSnippet";

const VID = "11111111-2222-4333-8444-555555555555";
const KEY = "bgsv:" + VID;
const S = "https://example.supabase.co";
const base: PlayerCodeOptions = {
  brandColor: "#16a34a",
  brandIconColor: "#ffffff",
  brandProgressColor: "#ffffff",
  brandLogoUrl: "",
  brandPlayBgColor: "rgba(22,163,74,0.8)",
  brandSkipBgColor: "rgba(0,0,0,0.45)",
  sizeMode: "responsive",
  embedWidth: "640",
  videoId: VID,
  supabaseUrl: S,
  anonKey: "anon-key",
  thumbnailUrl: null,
  skipDomainCheck: true,
  storagePath: "user-1/video.mp4",
  muxPlaybackId: "DS00Spx1CV902MCtPj5WknGlR102V5HFkDe",
  muxStatus: "ready",
  aspectRatio: "16:9",
  title: "Mój film",
};
type Deep<T> = { [K in keyof T]?: T[K] extends object ? Deep<T[K]> : T[K] };
function vsl(o: Deep<VslSettings> = {}): VslSettings {
  const out: any = { ...structuredClone(DEFAULT_VSL_SETTINGS), enabled: true };
  for (const [k, x] of Object.entries(o)) out[k] = x && typeof x === "object" ? { ...out[k], ...x } : x;
  return out;
}
const CTA = { enabled: true, url: "https://example.com/rozmowa", atSeconds: 30 };
const gen = (s: Deep<VslSettings> = {}, o: Partial<PlayerCodeOptions> = {}) => generatePlayerCode({ ...base, vsl: vsl(s), ...o });

function parse(html: string) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const player = tpl.content.querySelector(".bgs-player") as HTMLElement;
  const code = (player.querySelector("script") as HTMLScriptElement).textContent || "";
  const css = (player.querySelector("style") as HTMLStyleElement).textContent || "";
  const config = JSON.parse(code.slice(code.lastIndexOf("})(") + 3, code.lastIndexOf(");")));
  return { tpl, top: tpl.content.firstElementChild as HTMLElement, player, code, css, config };
}

// ───────────── atrapy ─────────────
interface Media {
  paused: boolean; ended: boolean; readyState: number; duration: number; t: number; muted: boolean; volume: number;
  seeking: boolean; play: number; reject: string; loop: boolean;
}
const fire = (el: EventTarget, type: string) => el.dispatchEvent(new Event(type));
function media(el: HTMLMediaElement): Media {
  const st: Media = { paused: true, ended: false, readyState: 0, duration: NaN, t: 0, muted: false, volume: 1, seeking: false, play: 0, reject: "", loop: false };
  const def = (n: string, get: () => any, set: (x: any) => void = () => {}) => Object.defineProperty(el, n, { configurable: true, get, set });
  for (const k of ["paused", "ended", "readyState", "duration", "seeking"] as const) def(k, () => st[k]);
  def("loop", () => st.loop, (x) => (st.loop = x));
  def("volume", () => st.volume, (x) => (st.volume = x));
  def("muted", () => st.muted, (x) => { if (st.muted !== x) { st.muted = x; fire(el, "volumechange"); } });
  def("currentTime", () => st.t, (x) => { st.t = x; if (st.readyState) fire(el, "seeking"); });
  (el as any).play = () => {
    st.play++;
    if (st.reject) return Promise.reject(Object.assign(new Error(st.reject), { name: st.reject }));
    if (st.paused) { st.paused = false; st.ended = false; fire(el, "play"); }
    return new Promise(() => {});
  };
  (el as any).pause = () => { if (!st.paused) { st.paused = true; fire(el, "pause"); } };
  (el as any).canPlayType = () => "";
  return st;
}
class Hls {
  static all: Hls[] = [];
  static isSupported() { return true; }
  static Events = { MANIFEST_PARSED: "mp", LEVEL_UPDATED: "lu", ERROR: "er" };
  static ErrorTypes = { NETWORK_ERROR: "n", MEDIA_ERROR: "m" };
  h: Record<string, any> = {};
  levels = []; log: string[] = [];
  constructor() { Hls.all.push(this); }
  on(e: string, f: any) { this.h[e] = f; }
  attachMedia() {} loadSource() {} stopLoad() {} destroy() {}
  startLoad(p?: number) { this.log.push("start:" + p); }
}
class IO {
  static all: IO[] = [];
  t: Element | null = null; off = false;
  constructor(public cb: any, public o: any) { IO.all.push(this); }
  observe(t: Element) { this.t = t; }
  disconnect() { this.off = true; }
}
let beacons: Array<{ url: string; body: VslTrackPayload; raw: any }> = [];
let events: any[] = [];
let undo: Array<() => void> = [];
let beaconOk = true;
let probe: () => Promise<{ status: number }>;

function patchAdd(target: any) {
  const add = target.addEventListener;
  target.addEventListener = function (n: string, f: any, o: any) {
    undo.push(() => target.removeEventListener(n, f, o));
    return add.call(target, n, f, o);
  };
  undo.push(() => { target.addEventListener = add; });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-23T12:00:00Z") });
  document.body.innerHTML = ""; document.head.innerHTML = ""; document.documentElement.className = "";
  for (const k of Object.keys(document.documentElement)) if (k.startsWith("bgs-h")) delete (document.documentElement as any)[k];
  // jsdom nie liczy układu: element jest „widoczny”, dopóki nie siedzi w display:none.
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) { return (this.closest('[style*="display:none"]') || !this.isConnected ? [] : [{}]) as any; });
  localStorage.clear();
  (window as any).Hls = Hls; Hls.all = []; IO.all = []; beacons = []; events = []; beaconOk = true;
  vi.stubGlobal("IntersectionObserver", IO);
  // Pierwsza wysyłka (sprawdzenie serwera) idzie przez fetch, kolejne przez sendBeacon; obie trafiają do `beacons`.
  probe = () => ({ then: (f: any) => f({ status: 204 }) }) as any;
  vi.stubGlobal("fetch", vi.fn((url: string, init: any) => {
    beacons.push({ url, raw: init.body, body: JSON.parse(init.body) });
    return probe();
  }));
  vi.stubGlobal("ResizeObserver", class { observe() {} });
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: (url: string, raw: any) => {
    if (beaconOk) beacons.push({ url, raw, body: JSON.parse(raw) });
    return beaconOk;
  } });
  Object.defineProperty(document, "readyState", { configurable: true, get: () => "complete" });
  patchAdd(window); patchAdd(document);
  document.addEventListener("bgs:vsl", (e) => events.push((e as CustomEvent).detail));
});
afterEach(() => {
  undo.reverse().forEach((f) => f()); undo = [];
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  for (const k of ["readyState", "hidden"]) delete (document as any)[k];
  for (const k of ["sendBeacon", "connection"]) delete (navigator as any)[k];
  for (const k of ["Hls", "dataLayer", "fbq"]) delete (window as any)[k];
});

function mount(html: string, where: Element = document.body) {
  const { top, player, code, config } = parse(html);
  where.appendChild(top);
  const video = player.querySelector("video") as HTMLVideoElement;
  const st = media(video);
  const audio = player.querySelector("audio");
  const ast = audio ? media(audio) : null;
  const n = IO.all.length;
  new Function(code)();
  const ios = IO.all.slice(n);
  const api = {
    top, root: player, video, st, ast, config,
    q: (c: string) => player.querySelector(".bgs-" + c) as HTMLElement,
    has: (c: string) => player.classList.contains("bgs-" + c),
    cta: () => top.parentNode!.querySelector(".bgs-cta a") as HTMLAnchorElement | null,
    hls: () => Hls.all[Hls.all.length - 1],
    /** Widoczność playera z obserwatora autoplay (progi 0 i 0,5). */
    see: (ratio: number) => ios.filter((x) => x.o.threshold).forEach((x) => x.cb([{ isIntersecting: ratio > 0, intersectionRatio: ratio, target: player }])),
    manifest: () => { vi.advanceTimersByTime(0); Hls.all[Hls.all.length - 1].h.mp(); },
    playing: (d = 100) => { st.readyState = 4; st.duration = d; st.paused = false; fire(video, "playing"); },
    /** Ciągłe odtwarzanie do sekundy `to` (timeupdate co 0,25 s). */
    watch: (to: number) => { while (st.t < to) { st.t = Math.min(to, st.t + 0.25); vi.advanceTimersByTime(250); fire(video, "timeupdate"); } },
    jump: (to: number) => { video.currentTime = to; fire(video, "timeupdate"); },
    end: () => { st.t = st.duration; st.ended = true; st.paused = true; fire(video, "pause"); fire(video, "ended"); },
    /** Klik w duży play i pierwsza klatka. */
    start: (d = 100) => { click(api.q("bp")); if (!Hls.all.length || !api.hls().log.length) api.manifest(); api.playing(d); },
    /** Autoplay do pierwszej klatki. */
    preview: (d = 100) => { api.see(1); api.manifest(); api.playing(d); },
  };
  return api;
}
const click = (el: Element) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
const names = () => events.map((e) => e.event);
const last = () => beacons[beacons.length - 1].body;
const seen = (w: string) => w.split("1").length - 1;
const saved = () => JSON.parse(localStorage.getItem(KEY) || "null");
const remember = (o: object) => localStorage.setItem(KEY, JSON.stringify(o));
const rvHidden = (p: { config: any }) => document.documentElement.classList.contains(p.config.vsl.rv?.c || "bgs-h");

// ═════════════ generator ═════════════
describe("VSL — generator", () => {
  it("brak, null i enabled:false dają dokładnie ten sam snippet", () => {
    const o = { ...base, uid: "pplain001" };
    const plain = generatePlayerCode(o);
    expect(generatePlayerCode({ ...o, vsl: undefined, vslPreview: true })).toBe(plain);
    expect(generatePlayerCode({ ...o, vsl: null })).toBe(plain);
    expect(generatePlayerCode({ ...o, vsl: { ...vsl({ cta: CTA }), enabled: false } })).toBe(plain);
    expect(plain).not.toContain("vsl");
  });

  it("kod jest w ES5 i ASCII, bez znaków zakazanych, i przeżywa sklejenie linii", () => {
    const html = gen({ cta: CTA, reveal: { enabled: true, selector: ".cena, #za\u017c\u00f3\u0142\u0107", atSeconds: 5 } }, { audioTrackUrl: S + "/a.mp3", skipDomainCheck: false });
    const { code } = parse(html);
    expect(() => acorn.parse(code, { ecmaVersion: 5 })).not.toThrow();
    expect(() => new Function(code.split("\n").join(""))).not.toThrow();
    expect(VSL_RUNTIME).not.toMatch(/[`\\]|<\/script|<!--|-->/i);
    // eslint-disable-next-line no-control-regex
    expect(html).toMatch(/^[\x00-\x7f]*$/);
    expect(html.replace(/<script>[\s\S]*<\/script>/, "")).not.toMatch(/[\r\n]/);
    for (const x of ["{{", "{%", "{#", "${", "<%"]) expect(html).not.toContain(x);
    expect(gzipSync(html).length).toBeLessThan(15 * 1024);
  });

  it("safeCtaUrl przepuszcza tylko http(s), mailto, tel, względne i kotwice", () => {
    for (const ok of ["https://a.pl/x?y=1&z=2#k", "http://a.pl", "mailto:a@b.pl", "tel:+48123", "/oferta", "oferta.html", "?a=1", "#formularz", "//a.pl/x", "/a:b"])
      expect(safeCtaUrl(ok), ok).toBe(ok);
    expect(safeCtaUrl("  https://a.pl ")).toBe("https://a.pl");
    for (const bad of ["", "javascript:alert(1)", " JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "\u0001javascript:alert(1)", "java\nscript:x", "data:text/html,x", "vbscript:x", "blob:https://a", "file:///c", "https:", "https://", "mailto:", "\\\\a.pl", null, undefined])
      expect(safeCtaUrl(bad), String(bad)).toBe("");
  });

  it("safeRevealSelector odrzuca wszystko, co mogłoby zamknąć regułę, :is() albo <style>", () => {
    for (const ok of [".cena", "#oferta > .x, .y:not(.z)", '[data-a="b,c)"]', "section:nth-of-type(2)"]) expect(safeRevealSelector(ok), ok).toBe(ok);
    for (const bad of ["", ".a{}", "}body", "</style>", ".a;b", ".a/*", "*/.a", "a),body,:is(b", ":is(.a", "[a", '[a="', ".a\\", ".a,", ",.a", ".a,,.b", "x".repeat(301), ".a\nb"])
      expect(safeRevealSelector(bad), bad).toBe("");
  });

  it("wrogie teksty, URL, selektor i kolory nie wychodzą poza swoje miejsce", () => {
    const evil = `"></script><img src=x onerror=alert(1)></style>`;
    const html = gen(
      { autoplay: { text: evil }, cta: { ...CTA, text: evil, url: `https://a.pl/"><script>x`, color: "red;}body{display:none", textColor: "url(//x)" }, reveal: { enabled: true, selector: `.a{}</style>${evil}` } },
      { title: evil },
    );
    const { tpl, css, config } = parse(html);
    expect(tpl.content.querySelectorAll("script")).toHaveLength(1);
    expect(tpl.content.querySelectorAll("img[onerror]")).toHaveLength(0);
    expect(css).not.toContain("body{");
    expect(css).not.toContain("url(");
    expect(css).toContain("background:#16a34a;color:#ffffff");
    expect(config.vsl.rv).toBeNull();
    expect(config.vsl.ap).toBe(evil.slice(0, 120));
    remember({ t: 0, m: 60 });
    const p = mount(html);
    expect(p.cta()!.textContent).toBe(evil);
    expect(p.cta()!.children).toHaveLength(0);
    expect(p.q("vo").querySelector("img,script")).toBeNull();
  });

  it("zły URL albo pusty tekst = brak CTA i brak otoczki; CTA dodaje jedną otoczkę wokół playera", () => {
    for (const o of [{ ...CTA, url: "javascript:alert(1)" }, { ...CTA, url: "" }, { ...CTA, text: "  " }]) {
      const { top, config } = parse(gen({ cta: o }));
      expect(config.vsl.cta).toBeNull();
      expect(top.className).toBe("bgs-player");
    }
    const { tpl, top, player } = parse(gen({ cta: CTA }));
    expect(tpl.content.children).toHaveLength(1);
    expect(top.className).toBe("bgs-wrap");
    expect(player.parentNode).toBe(top);
  });

  it("ukrywanie kontrolek to sam CSS; niepełne ustawienia nie wywracają generatora", () => {
    const { css } = parse(gen({ controls: { hideProgress: true, hideSpeed: true, hideSkip: true, blockForwardSeek: false } }));
    expect(css).toContain(".bgs-mw:not(.bgs-qw){display:none}");
    expect(css).toMatch(/\.bgs-sk\{display:none\}/);
    expect(css).toMatch(/\.bgs-pr,[^{]*\.bgs-t\{display:none\}/);
    const none = parse(gen({ controls: { hideProgress: false, hideSpeed: false, hideSkip: false, blockForwardSeek: false } })).css;
    expect(none).not.toContain(":not(.bgs-qw)");
    expect(() => generatePlayerCode({ ...base, vsl: { enabled: true } as any })).not.toThrow();
  });
});

// ═════════════ autoplay ═════════════
describe("VSL — autoplay bez dźwięku", () => {
  it("rusza dopiero przy ≥50% widoczności, wyciszony, bez spinnera i kontrolek; pauza poza ekranem", () => {
    const p = mount(gen());
    p.see(0.4);
    expect(Hls.all).toHaveLength(0);
    p.see(0.6);
    expect(p.has("vp")).toBe(true);
    expect(p.st.muted).toBe(true);
    expect(p.q("bp").getAttribute("aria-label")).toBe("Odtwórz");
    p.manifest();
    p.playing();
    expect(p.has("st")).toBe(true);
    expect(p.has("go")).toBe(false);
    expect(p.st.loop).toBe(true);
    p.see(0.3);
    expect(p.st.paused).toBe(true);
    p.see(0.8);
    expect(p.st.paused).toBe(false);
  });

  it("klik w nakładkę: dźwięk, od zera, zwykłe kontrolki; dwuklik nie pauzuje", () => {
    const p = mount(gen());
    p.preview();
    p.watch(7);
    click(p.q("vo"));
    expect(p.has("vp")).toBe(false);
    expect(p.st.muted).toBe(false);
    expect(p.st.t).toBe(0);
    expect(p.st.loop).toBe(false);
    expect(p.st.paused).toBe(false);
    expect(p.has("go")).toBe(true);
    click(p.video);
    expect(p.st.paused).toBe(false);
    vi.advanceTimersByTime(1000);
    click(p.video);
    expect(p.st.paused).toBe(true);
    // Wyjście i powrót na ekran nie włącza już podglądu.
    p.see(0); p.see(1);
    expect(p.st.paused).toBe(true);
  });

  it("odrzucony autoplay: zwykły duży play, zero spinnera; klik startuje z dźwiękiem", async () => {
    const p = mount(gen());
    p.st.reject = "NotAllowedError";
    p.see(1);
    p.manifest();
    await flush();
    expect(p.has("vp") || p.has("act") || p.has("busy")).toBe(false);
    expect(p.st.muted).toBe(false);
    p.see(0); p.see(1);
    expect(p.has("vp")).toBe(false);
    p.st.reject = "";
    p.start();
    expect(p.st.muted).toBe(false);
    expect(last().u).toBe(1);
  });

  it("klik w duży play, zanim podgląd ruszy, włącza dźwięk zamiast pauzować", () => {
    const p = mount(gen());
    p.see(1);
    click(p.q("bp"));
    expect(p.has("vp")).toBe(false);
    p.manifest();
    p.playing();
    expect(p.st.muted).toBe(false);
    expect(p.st.paused).toBe(false);
  });

  it("prefers-reduced-motion, saveData i wyłączony autoplay = zwykły start", () => {
    vi.spyOn(window, "matchMedia").mockImplementation((q: string) => ({ matches: q.includes("reduce") }) as any);
    const a = mount(gen()); a.see(1);
    expect(a.has("vp")).toBe(false);
    vi.restoreAllMocks();
    Object.defineProperty(navigator, "connection", { configurable: true, value: { saveData: true } });
    const b = mount(gen()); b.see(1);
    expect(b.has("vp")).toBe(false);
    delete (navigator as any).connection;
    const c = mount(gen({ autoplay: { enabled: false } })); c.see(1);
    expect(c.has("vp")).toBe(false);
    expect(c.q("vo")).toBeNull();
  });

  it("podgląd nie liczy się do progów, CTA, odsłony, wznowienia ani `w`; daje p=1, u=0", () => {
    document.body.innerHTML = '<p class="cena"></p>';
    const p = mount(gen({ cta: CTA, reveal: { enabled: true, selector: ".cena", atSeconds: 5 } }));
    p.preview();
    p.watch(90);
    expect(p.cta()).toBeNull();
    expect(rvHidden(p)).toBe(true);
    expect(saved()).toBeNull();
    expect(names()).toEqual(["vsl_play"]);
    expect(last()).toMatchObject({ p: 1, u: 0, w: "0".repeat(100) });
  });

  it("dodatkowa ścieżka audio milczy w podglądzie i rusza po kliknięciu; wideo zostaje wyciszone", () => {
    const p = mount(gen({}, { audioTrackUrl: S + "/a.mp3" }));
    p.preview();
    expect(p.ast!.play).toBe(0);
    click(p.q("vo"));
    expect(p.ast!.paused).toBe(false);
    expect(p.ast!.muted).toBe(false);
    expect(p.st.muted).toBe(true);
    expect(last().u).toBe(1);
  });

  it("błąd w trakcie podglądu jest cichy, a kliknięcie próbuje ponownie", () => {
    const p = mount(gen({}, { storagePath: "" }));
    p.see(1);
    vi.advanceTimersByTime(0);
    p.hls().h.er("er", { fatal: true, type: "x" });
    expect(p.q("er")).toBeNull();
    expect(p.has("vp") || p.has("busy")).toBe(false);
    const n = Hls.all.length;
    click(p.q("bp"));
    vi.advanceTimersByTime(0);
    expect(Hls.all.length).toBe(n + 1);
  });
});

// ═════════════ wznowienie ═════════════
describe("VSL — wznowienie", () => {
  it("zapisuje pozycję co kilka sekund i przy pauzie", () => {
    const p = mount(gen());
    p.start();
    p.watch(12);
    expect(saved().t).toBeGreaterThan(7);
    p.video.pause();
    expect(saved()).toMatchObject({ t: 12, m: 12, d: 100, e: 0 });
  });

  it("powracający widz dostaje panel zamiast autoplay; „Kontynuuj” wznawia z dźwiękiem", () => {
    remember({ t: 42, m: 50, d: 100, w: "1".repeat(50) + "0".repeat(50) });
    const p = mount(gen());
    p.see(1);
    expect(p.has("vp")).toBe(false);
    expect(p.q("vr")).not.toBeNull();
    expect(p.q("vc").textContent).toContain("Kontynuuj oglądanie");
    expect(p.q("vc").textContent).toContain("0:42");
    click(p.q("vc"));
    p.manifest();
    expect(p.hls().log).toContain("start:42");
    expect(p.q("vr")).toBeNull();
    p.st.t = 42;
    p.playing();
    fire(p.video, "timeupdate");
    p.watch(52);
    expect(p.st.muted).toBe(false);
    // Progi z poprzedniej wizyty nie strzelają drugi raz, nowe tak; `w` obejmuje tylko tę sesję.
    expect(names()).toEqual(["vsl_play", "vsl_unmute", "vsl_50"]);
    fire(window, "pagehide");
    expect(seen(last().w)).toBe(10);
  });

  it("pierwsze dotknięcie palcem działa w panelu i w nakładce (baza połyka klik przy ukrytych kontrolkach)", () => {
    const touch = (p: ReturnType<typeof mount>, el: Element) => {
      vi.advanceTimersByTime(5000);
      const e = new MouseEvent("pointerdown", { bubbles: true });
      Object.defineProperty(e, "pointerType", { value: "touch" });
      el.dispatchEvent(e);
      click(el);
      return p;
    };
    remember({ t: 42, m: 50, d: 100 });
    const a = mount(gen());
    expect(touch(a, a.q("vc")).q("vr")).toBeNull();
    localStorage.clear(); a.top.remove(); Hls.all = [];
    const b = mount(gen());
    b.preview();
    expect(touch(b, b.q("vo")).st.muted).toBe(false);
  });

  it("„Od początku” startuje od zera z czystymi progami", () => {
    remember({ t: 42, m: 50, d: 100, w: "1".repeat(50) + "0".repeat(50) });
    const p = mount(gen());
    click(p.q("vz"));
    p.manifest();
    expect(p.hls().log).toContain("start:-1");
    p.playing();
    p.watch(30);
    expect(names()).toEqual(["vsl_play", "vsl_unmute", "vsl_25"]);
  });

  it.each([
    ["za wcześnie", { t: 10, m: 10, d: 100 }],
    ["prawie koniec", { t: 95, m: 95, d: 100 }],
    ["uszkodzone dane", { t: "x", m: null, w: 5 }],
  ])("bez panelu: %s", (_n, rec) => {
    remember(rec);
    const p = mount(gen());
    expect(p.q("vr")).toBeNull();
    p.see(1);
    expect(p.has("vp")).toBe(true);
  });

  it("wyłączone wznowienie = brak panelu; niepoprawny JSON i zablokowany localStorage nie psują playera", () => {
    remember({ t: 42, m: 50, d: 100 });
    expect(mount(gen({ resume: { enabled: false } })).q("vr")).toBeNull();
    localStorage.setItem(KEY, "{zły");
    expect(mount(gen()).q("vr")).toBeNull();
    const get = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("SecurityError"); });
    const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("SecurityError"); });
    Hls.all = [];
    const p = mount(gen({ cta: CTA }));
    p.start();
    p.watch(31);
    expect(p.cta()).not.toBeNull();
    expect(last().n).toBe("");
    expect(get).toHaveBeenCalled();
    expect(set).toHaveBeenCalled();
  });
});

// ═════════════ CTA ═════════════
describe("VSL — CTA", () => {
  it("pojawia się pod playerem w zadanej sekundzie, raz, z bezpiecznym linkiem", () => {
    const p = mount(gen({ cta: { ...CTA, newTab: true } }));
    p.start();
    p.watch(29);
    expect(p.cta()).toBeNull();
    p.watch(31);
    const a = p.cta()!;
    expect(p.root.nextSibling).toBe(a.parentNode);
    expect(a.getAttribute("href")).toBe("https://example.com/rozmowa");
    expect([a.target, a.rel]).toEqual(["_blank", "noopener"]);
    p.watch(40);
    expect(document.querySelectorAll(".bgs-cta")).toHaveLength(1);
    a.addEventListener("click", (e) => e.preventDefault());
    click(a); click(a);
    expect(names().filter((n) => n.startsWith("vsl_cta"))).toEqual(["vsl_cta_show", "vsl_cta_click"]);
    expect(last()).toMatchObject({ cs: 1, cc: 1 });
  });

  it("powracający widz widzi CTA od razu; sekunda dłuższa niż film = CTA na końcu", () => {
    remember({ t: 5, m: 31 });
    expect(mount(gen({ cta: CTA })).cta()).not.toBeNull();
    localStorage.clear();
    document.body.innerHTML = ""; Hls.all = [];
    const p = mount(gen({ cta: { ...CTA, atSeconds: 500 } }));
    p.start(20);
    p.watch(19.9);
    expect(p.cta()).toBeNull();
    p.end();
    expect(p.cta()).not.toBeNull();
    expect(saved().e).toBe(1);
  });

  it("kotwica, mailto i tel nie otwierają nowej karty", () => {
    for (const url of ["#f", "mailto:a@b.pl", "tel:+48"]) expect(parse(gen({ cta: { ...CTA, url, newTab: true } })).config.vsl.cta.n).toBe(0);
  });
});

// ═════════════ reveal ═════════════
describe("VSL — odsłanianie elementów strony", () => {
  const RV = { reveal: { enabled: true, selector: ".cena", atSeconds: 10 } };
  beforeEach(() => { document.body.innerHTML = '<p class="cena">1</p><main></main>'; });

  it("ukrywa klasą z JS i odsłania w zadanej sekundzie; powracający widz widzi od razu", () => {
    const html = gen(RV);
    const { css, config } = parse(html);
    expect(css).toContain(`html.${config.vsl.rv.c} :is(.cena){display:none!important}`);
    const p = mount(html);
    expect(rvHidden(p)).toBe(true);
    p.start();
    p.watch(9);
    expect(rvHidden(p)).toBe(true);
    p.watch(11);
    expect(rvHidden(p)).toBe(false);
    p.video.pause();
    expect(rvHidden(mount(gen(RV)))).toBe(false);
  });

  it("zły selektor albo obejmujący player niczego nie ukrywa i nie rzuca", () => {
    for (const selector of [".a:nieznane(", "a:::b", "body", "*", ".bgs-player", "main"]) {
      const p = mount(gen({ reveal: { enabled: true, selector, atSeconds: 10 } }), document.querySelector("main")!);
      expect(rvHidden(p), selector).toBe(false);
    }
  });

  it("gdy film ostatecznie się nie załaduje, elementy wracają (bez zapamiętania)", () => {
    const p = mount(gen(RV, { storagePath: "" }));
    click(p.q("bp"));
    vi.advanceTimersByTime(0);
    p.hls().h.er("er", { fatal: true, type: "x" });
    expect(p.q("er")).not.toBeNull();
    expect(rvHidden(p)).toBe(false);
    expect(saved()).toBeNull();
  });

  it("usunięcie playera ze strony (SPA) przywraca elementy", () => {
    const p = mount(gen(RV));
    p.top.remove();
    vi.advanceTimersByTime(5000);
    expect(rvHidden(p)).toBe(false);
  });
});

// ═════════════ błędy znalezione w teście end-to-end ═════════════
describe("VSL — oferta i CTA nie mogą przepaść", () => {
  const RV5 = { reveal: { enabled: true, selector: ".cena", atSeconds: 5 } };
  const fsOn = (el: Element | null) => { Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => el }); };
  afterEach(() => { delete (document as any).fullscreenElement; delete (document as any).exitFullscreen; });

  it("dwa różne playery z tym samym selektorem: odsłania pierwszy, który dojdzie, i nikt nie chowa z powrotem", () => {
    document.body.innerHTML = '<p class="cena">1</p>';
    const p = mount(gen(RV5)), hidden = mount(gen(RV5, { aspectRatio: "9:16" }));
    expect(p.config.id).not.toBe(hidden.config.id);
    p.start(); p.watch(4);
    expect(rvHidden(p)).toBe(true);
    p.watch(6);
    expect(document.documentElement.className).toBe("");
    mount(gen(RV5, { videoId: "99999999-2222-4333-8444-555555555555" }));
    expect(document.documentElement.className).toBe("");
  });

  it("w pełnym ekranie CTA jest wewnątrz playera, a po wyjściu wraca pod film", () => {
    const p = mount(gen({ cta: { ...CTA, atSeconds: 5 } }));
    p.start(); fsOn(p.root); fire(p.root, "fullscreenchange");
    p.watch(6);
    const box = p.root.querySelector(":scope > .bgs-cta")!;
    expect(box).not.toBeNull();
    const exit = vi.fn(); (document as any).exitFullscreen = exit;
    box.querySelector("a")!.addEventListener("click", (e) => e.preventDefault());
    click(box.querySelector("a")!);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(names()).toContain("vsl_cta_click");
    fsOn(null); fire(p.root, "fullscreenchange");
    expect(p.root.nextElementSibling).toBe(box);
    expect(p.top.querySelectorAll(".bgs-cta")).toHaveLength(1);
    expect(names().filter((n) => n === "vsl_cta_show")).toHaveLength(1);
  });

  it("natywny pełny ekran iPhone'a: pokazanie CTA liczy się dopiero po wyjściu, koniec filmu z niego wychodzi", () => {
    const p = mount(gen({ cta: { ...CTA, atSeconds: 5 } })), v = p.video as any;
    v.webkitDisplayingFullscreen = true; v.webkitExitFullscreen = vi.fn();
    p.start(); p.watch(6);
    expect(names()).not.toContain("vsl_cta_show");
    p.end();
    expect(v.webkitExitFullscreen).toHaveBeenCalled();
    v.webkitDisplayingFullscreen = false; fire(v, "webkitendfullscreen"); vi.advanceTimersByTime(0);
    expect(names()).toContain("vsl_cta_show");
  });

  it("film się nie ładuje: oferta i CTA są widoczne", () => {
    document.body.innerHTML = '<p class="cena">1</p>';
    const p = mount(gen({ ...RV5, cta: CTA }, { storagePath: "" }));
    click(p.q("bp")); vi.advanceTimersByTime(0);
    p.hls().h.er("er", { fatal: true, type: "x" });
    expect(rvHidden(p)).toBe(false);
    expect(p.cta()).not.toBeNull();
  });

  it("player w display:none nie liczy załadowania; usunięcie ze strony dosyła końcówkę", () => {
    const box = document.createElement("div"); box.setAttribute("style", "display:none"); document.body.appendChild(box);
    mount(gen(), box); vi.advanceTimersByTime(10);
    expect(beacons).toHaveLength(0);
    const p = mount(gen()); p.start(); p.watch(8);
    const before = seen(last().w);
    p.top.remove(); vi.advanceTimersByTime(5000);
    expect(seen(last().w)).toBeGreaterThan(before);
  });
});

// ═════════════ blokada przewijania ═════════════
describe("VSL — blokada przewijania w przód", () => {
  const on = { controls: { blockForwardSeek: true, hideSkip: false } };
  const key = (el: Element, k: string) => el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  const ptr = (el: Element, type: string, x: number) => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x });
    Object.defineProperty(e, "pointerType", { value: "touch" });
    el.dispatchEvent(e);
  };

  it("mysz/dotyk, klawiatura i skip sięgają najdalej do obejrzanego miejsca", () => {
    const p = mount(gen(on));
    p.start();
    p.watch(20);
    vi.advanceTimersByTime(1000);
    click(p.q("skf"));
    expect(p.st.t).toBe(20);
    key(p.q("pr"), "End");
    expect(p.st.t).toBe(20);
    key(p.q("pr"), "Home");
    expect(p.st.t).toBe(0);
    p.q("pt").getBoundingClientRect = () => ({ left: 0, width: 100, top: 0 }) as DOMRect;
    ptr(p.q("pr"), "pointerdown", 80);
    expect(p.q("pf").style.width).toBe("20%");
    ptr(p.q("pr"), "pointerup", 80);
    expect(p.st.t).toBe(20);
    ptr(p.q("pr"), "pointerdown", 7); ptr(p.q("pr"), "pointerup", 7);
    expect(p.st.t).toBeCloseTo(7);
    // Natywny pełny ekran / klawisze multimedialne omijają nasze kontrolki.
    p.video.currentTime = 70;
    expect(p.st.t).toBe(20);
  });

  it("bez blokady przewijanie działa jak dotąd", () => {
    const p = mount(gen());
    p.start();
    p.watch(5);
    key(p.q("pr"), "End");
    expect(p.st.t).toBe(100);
  });
});

// ═════════════ zdarzenia i analityka ═════════════
describe("VSL — zdarzenia i analityka", () => {
  it("pełny przebieg: każde zdarzenie raz, do CustomEvent, dataLayer i fbq", () => {
    const fbq = vi.fn();
    (window as any).fbq = fbq;
    (window as any).dataLayer = [];
    const p = mount(gen());
    p.start();
    p.watch(100);
    p.end();
    p.st.ended = false; p.st.t = 0;
    p.playing(); p.watch(100); p.end();
    const all = ["vsl_play", "vsl_unmute", "vsl_25", "vsl_50", "vsl_75", "vsl_complete"];
    expect(names()).toEqual(all);
    expect((window as any).dataLayer.map((e: any) => e.event)).toEqual(all);
    expect(fbq.mock.calls.map((c) => [c[0], c[1]])).toEqual(all.map((n) => ["trackCustom", n]));
    expect(events[2]).toEqual({ event: "vsl_25", videoId: VID, title: "Mój film", seconds: 25 });
    expect(last()).toMatchObject({ v: VID, p: 1, u: 1, f: 1, d: 100, w: "1".repeat(100), h: "localhost", dv: "d" });
  });

  it("skok nie zalicza pominiętych fragmentów ani progów, także na koniec", () => {
    const p = mount(gen());
    p.start();
    p.watch(5);
    p.jump(80);
    p.watch(85);
    fire(window, "pagehide");
    expect(names()).toEqual(["vsl_play", "vsl_unmute"]);
    const w = last().w;
    expect(w.slice(5, 80)).toBe("0".repeat(75));
    expect(seen(w)).toBe(10);
    p.jump(99); p.watch(100); p.end();
    expect(last().f).toBe(0);
    expect(names()).not.toContain("vsl_complete");
  });

  it("wysyłki: raz przy załadowaniu, przy play, co ok. 15 s i przy ukryciu karty; bez zmian nic nie leci", () => {
    const p = mount(gen());
    vi.advanceTimersByTime(10);
    expect(beacons).toHaveLength(1);
    expect(beacons[0].url).toBe(`${S}/functions/v1/vsl-track`);
    expect(typeof beacons[0].raw).toBe("string");
    expect(last()).toMatchObject({ p: 0, u: 0, cs: 0, cc: 0, f: 0, d: 0 });
    vi.advanceTimersByTime(60000);
    fire(window, "pagehide");
    expect(beacons).toHaveLength(1);
    p.start();
    expect(beacons).toHaveLength(2);
    p.watch(14);
    expect(beacons).toHaveLength(2);
    p.watch(31);
    expect(beacons).toHaveLength(4);
    p.watch(35);
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    fire(document, "visibilitychange");
    expect(beacons).toHaveLength(5);
    fire(window, "pagehide");
    expect(beacons).toHaveLength(5);
    expect(new Set(beacons.map((b) => b.body.s)).size).toBe(1);
    expect(last().s).toMatch(/^[0-9a-f-]{36}$/);
    expect(last().n).toBe(localStorage.getItem("bgsv:n"));
  });

  it("bez sendBeacon: fetch keepalive bez poświadczeń; odrzucenie jest ciche i nie gubi danych", async () => {
    beaconOk = false;
    probe = () => Promise.reject(new TypeError("x"));
    mount(gen());
    vi.advanceTimersByTime(10);
    await flush();
    const f = (fetch as any).mock.calls;
    expect(f).toHaveLength(2);
    expect(f[1][1].body).toBe(f[0][1].body);
    for (const c of f) expect(c[1]).toMatchObject({ method: "POST", keepalive: true, credentials: "omit", headers: { "Content-Type": "text/plain" } });
  });

  it("brak funkcji na serwerze (404): jedna próba i cisza do końca sesji, player działa", async () => {
    probe = () => Promise.resolve({ status: 404 });
    const p = mount(gen({ cta: CTA }));
    vi.advanceTimersByTime(10);
    await flush();
    p.start();
    p.watch(60);
    fire(window, "pagehide");
    expect(beacons).toHaveLength(1);
    expect(p.cta()).not.toBeNull();
  });

  it("zmiany w trakcie sprawdzania serwera dosyła po odpowiedzi, a przy zamknięciu strony od razu", async () => {
    let done: (r: { status: number }) => void = () => {};
    probe = () => new Promise((r) => (done = r));
    const p = mount(gen());
    vi.advanceTimersByTime(10);
    p.start();
    expect(beacons).toHaveLength(1);
    done({ status: 204 });
    await flush();
    expect(beacons).toHaveLength(2);
    expect(last().p).toBe(1);
    beacons = []; Hls.all = [];
    const b = mount(gen());
    vi.advanceTimersByTime(10);
    b.start();
    fire(window, "pagehide");
    expect(last()).toMatchObject({ p: 1, u: 1 });
  });

  it("wyłączniki: bez analityki brak wysyłek i id przeglądarki, bez zdarzeń brak CustomEvent", () => {
    const p = mount(gen({ analytics: { enabled: false }, events: { enabled: false } }));
    p.start(); p.watch(30);
    expect(beacons).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(localStorage.getItem("bgsv:n")).toBeNull();
  });

  it("vslPreview: nic nie wysyła, nie zdarza i nie dotyka localStorage", () => {
    remember({ t: 42, m: 90, d: 100 });
    const before = JSON.stringify({ ...localStorage });
    const p = mount(gen({ cta: CTA }, { vslPreview: true }));
    expect(p.q("vr")).toBeNull();
    expect(p.cta()).toBeNull();
    p.preview();
    click(p.q("vo"));
    p.watch(35);
    p.video.pause();
    fire(window, "pagehide");
    expect(p.cta()).not.toBeNull();
    expect(beacons).toHaveLength(0);
    expect(events).toHaveLength(0);
    expect(JSON.stringify({ ...localStorage })).toBe(before);
  });

  it("wyjątek w fbq/dataLayer strony nie zatrzymuje playera", () => {
    (window as any).fbq = () => { throw new Error("x"); };
    (window as any).dataLayer = { push() { throw new Error("y"); } };
    const p = mount(gen({ cta: CTA }));
    p.start(); p.watch(31);
    expect(p.cta()).not.toBeNull();
  });
});

// ═════════════ wiele playerów ═════════════
describe("VSL — wiele playerów na stronie", () => {
  it("ten sam snippet dwa razy: osobne sesje i osobny stan", () => {
    const html = gen({ cta: CTA });
    const a = mount(html), b = mount(html);
    vi.advanceTimersByTime(10);
    expect(new Set(beacons.map((x) => x.body.s)).size).toBe(2);
    click(b.q("bp")); b.manifest(); b.playing(); b.watch(31);
    expect(b.root.nextElementSibling?.className).toBe("bgs-cta");
    expect(a.root.nextElementSibling).toBeNull();
    expect(a.st.play).toBe(0);
  });

  it("dźwięk w jednym wstrzymuje podgląd drugiego, a pauza go przywraca", () => {
    const a = mount(gen());
    a.preview();
    const b = mount(gen({}, { videoId: "22222222-2222-4333-8444-555555555555" }));
    b.preview();
    expect([a.st.paused, b.st.paused]).toEqual([false, false]);
    click(b.q("vo"));
    fire(b.video, "playing");
    expect([a.st.paused, b.st.paused]).toEqual([true, false]);
    vi.advanceTimersByTime(1000);
    b.video.pause();
    expect(a.st.paused).toBe(false);
  });
});
