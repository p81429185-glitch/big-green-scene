import { describe, it, expect } from "vitest";
import {
  generatePlayerCode,
  generatePopoverCode,
  normalizeDomain,
  escapeHtml,
  toScriptJson,
  HLS_JS_URL,
  type PlayerCodeOptions,
} from "./generatePlayerCode";

const SUPABASE_URL = "https://example.supabase.co";
const PLAYBACK_ID = "DS00Spx1CV902MCtPj5WknGlR102V5HFkDe";
const THUMB = `${SUPABASE_URL}/storage/v1/object/public/thumbnails/vid-1.jpg`;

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
  muxPlaybackId: null,
  muxStatus: undefined,
  audioTrackUrl: null,
  aspectRatio: "16:9",
};

const mux: PlayerCodeOptions = { ...base, muxPlaybackId: PLAYBACK_ID, muxStatus: "ready" };

const gen = (o: Partial<PlayerCodeOptions> = {}, from: PlayerCodeOptions = mux) =>
  generatePlayerCode({ ...from, ...o });

/** Parsuje snippet tak, jak zrobi to przeglądarka hosta (skrypty w <template> się nie wykonują). */
function parse(html: string) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  const root = tpl.content.firstElementChild as HTMLElement;
  const script = root.querySelector("script") as HTMLScriptElement;
  const code = script.textContent || "";
  // Wywołanie ma postać (function(C){…})({…json…});
  const jsonStart = code.lastIndexOf("})(") + 3;
  const config = JSON.parse(code.slice(jsonStart, code.lastIndexOf(");")));
  return { tpl, root, script, code, config };
}

describe("generatePlayerCode — struktura i fasada (F0.1, F0.2, F0.11)", () => {
  it("nie zawiera synchronicznego <script src> (hls.js jest ładowany z JS)", () => {
    const html = gen();
    expect(html).not.toMatch(/<script[^>]*\ssrc\s*=/i);
    const { root, config } = parse(html);
    expect(root.querySelectorAll("script[src]")).toHaveLength(0);
    expect(root.querySelectorAll("script")).toHaveLength(1);
    expect(config.lib).toBe(HLS_JS_URL);
    expect(HLS_JS_URL).toMatch(/hls\.js@1\.5\.\d+\/dist\/hls\.min\.js$/);
  });

  it("ładuje hls.js asynchronicznie, z autoStartLoad:false i startLoad() po kliknięciu", () => {
    const { code } = parse(gen());
    expect(code).toContain("t.async=true");
    expect(code).toContain("autoStartLoad:false");
    expect(code).toContain("capLevelToPlayerSize:true");
    expect(code).toContain("hls.startLoad(");
    expect(code).toContain("IntersectionObserver");
    // Rozgrzewka pół ekranu przed wejściem playera w kadr (U15).
    expect(code).toContain('rootMargin:"50% 0px"');
    // Playlista poziomu pobierana „na zapas" i zatrzymywana przed pierwszym segmentem (U1).
    expect(code).toContain("h.stopLoad()");
    expect(code).toContain("LEVEL_UPDATED");
  });

  it("najpierw sprawdza natywny HLS na Apple, dopiero potem ładuje hls.js (F0.3)", () => {
    const { code } = parse(gen());
    expect(code).toContain("application/vnd.apple.mpegurl");
    const eng = code.slice(code.indexOf("function eng()"));
    expect(eng.indexOf("useNat()")).toBeGreaterThan(-1);
    expect(eng.indexOf("useNat()")).toBeLessThan(eng.indexOf("lib(function"));
  });

  it("robi preconnect do stream.mux.com w etapie rozgrzewki", () => {
    const { code } = parse(gen());
    expect(code).toContain('rel="preconnect"');
    expect(code).toContain('pre("https://stream.mux.com")');
  });

  it('<video> ma preload="none", playsinline i żadnego src ani poster', () => {
    for (const html of [gen(), gen({}, base), gen({ skipDomainCheck: false })]) {
      const video = parse(html).root.querySelector("video") as HTMLVideoElement;
      expect(video.getAttribute("preload")).toBe("none");
      expect(video.hasAttribute("playsinline")).toBe(true);
      expect(video.hasAttribute("src")).toBe(false);
      expect(video.hasAttribute("poster")).toBe(false);
      expect(video.hasAttribute("autoplay")).toBe(false);
    }
  });

  it("pokazuje od razu przycisk play, a spinner jest domyślnie ukryty; brak napisu „Ładowanie”", () => {
    const html = gen();
    const { root } = parse(html);
    const play = root.querySelector("button.bgs-bp") as HTMLButtonElement;
    expect(play).not.toBeNull();
    expect(play.getAttribute("aria-label")).toBe("Odtwórz");
    expect(root.querySelector(".bgs-sp")).not.toBeNull();
    expect(html).toMatch(/\.bgs-sp\{display:none/);
    expect(html).not.toMatch(/adowanie/);
    expect(html).not.toContain("setTimeout(hideLoading");
  });

  it("nie używa handlerów inline ani zmiennych globalnych window[...]", () => {
    const html = gen({ audioTrackUrl: `${SUPABASE_URL}/storage/v1/object/public/audio-tracks/a.mp3` });
    expect(html).not.toMatch(/\son[a-z]+\s*=\s*"/i);
    expect(html).not.toMatch(/window\[/);
    expect(html).not.toContain("getElementById");
  });

  it("jest czystym ASCII (odporność na kodowanie strony hosta)", () => {
    // eslint-disable-next-line no-control-regex
    expect(gen({ title: "Zażółć gęślą jaźń" })).toMatch(/^[\x00-\x7f]*$/);
  });
});

describe("generatePlayerCode — poster (F0.10)", () => {
  it("dla Mux ready używa image.mux.com z srcset i sizes", () => {
    const img = parse(gen()).root.querySelector("img.bgs-ps") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(`https://image.mux.com/${PLAYBACK_ID}/thumbnail.webp?width=960&time=1`);
    const srcset = img.getAttribute("srcset") || "";
    expect(srcset).toContain(`thumbnail.webp?width=640&time=1 640w`);
    expect(srcset).toContain(`thumbnail.webp?width=1280&time=1 1280w`);
    // U9: wariant dla szerokich playerów i ekranów o dużej gęstości.
    expect(srcset).toContain(`thumbnail.webp?width=1920&time=1 1920w`);
    // U9: `sizes` odpowiada typowej kolumnie treści (runtime podnosi je, gdy player jest szerszy) — bez pobierania 1280 px dla playera 800 px.
    expect(img.getAttribute("sizes")).toBe("(max-width: 800px) 100vw, 800px");
    expect(img.getAttribute("fetchpriority")).toBe("high");
    expect(img.hasAttribute("loading")).toBe(false);
    expect(img.getAttribute("decoding")).toBe("async");
    expect(gen()).not.toContain(THUMB);
    expect(gen()).toContain(".bgs-ps{object-fit:contain");
  });

  it("dla 9:16 dobiera węższe warianty postera", () => {
    const img = parse(gen({ aspectRatio: "9:16" })).root.querySelector("img.bgs-ps") as HTMLImageElement;
    expect(img.getAttribute("srcset")).toContain("width=360&time=1 360w");
    expect(img.getAttribute("srcset")).toContain("width=1080&time=1 1080w");
    expect(img.getAttribute("sizes")).toBe("(max-width: 600px) 100vw, 600px");
  });

  it("posterLoading: lazy (player poniżej pierwszego ekranu) → loading=lazy bez fetchpriority; domyślnie priorytet wysoki (U9)", () => {
    const lazy = parse(gen({ posterLoading: "lazy" })).root.querySelector("img.bgs-ps") as HTMLImageElement;
    expect(lazy.getAttribute("loading")).toBe("lazy");
    expect(lazy.hasAttribute("fetchpriority")).toBe(false);
    const storage = parse(generatePlayerCode({ ...base, posterLoading: "lazy" })).root.querySelector("img.bgs-ps") as HTMLImageElement;
    expect(storage.getAttribute("loading")).toBe("lazy");
    expect((parse(generatePlayerCode(base)).root.querySelector("img.bgs-ps") as HTMLImageElement).getAttribute("fetchpriority")).toBe("high");
  });

  it("tryb stały: sizes odpowiada szerokości playera", () => {
    const img = parse(gen({ sizeMode: "fixed", embedWidth: "480" })).root.querySelector("img.bgs-ps") as HTMLImageElement;
    expect(img.getAttribute("sizes")).toBe("(max-width: 480px) 100vw, 480px");
  });

  it("bez Mux (albo gdy Mux nie jest ready) wraca do miniatury ze Storage", () => {
    for (const o of [base, { ...mux, muxStatus: "preparing" }, { ...mux, muxPlaybackId: null }]) {
      const html = generatePlayerCode(o);
      const img = parse(html).root.querySelector("img.bgs-ps") as HTMLImageElement;
      expect(img.getAttribute("src")).toBe(THUMB);
      expect(img.hasAttribute("srcset")).toBe(false);
      expect(html).not.toContain("image.mux.com");
      expect(parse(html).config.hls).toBe("");
    }
  });

  it("bez miniatury nie wstawia pustego <img>", () => {
    const { root } = parse(gen({ thumbnailUrl: null }, base));
    expect(root.querySelector("img.bgs-ps")).toBeNull();
    expect(root.querySelector("button.bgs-bp")).not.toBeNull();
  });
});

describe("generatePlayerCode — poprawność JS", () => {
  const variants: Record<string, Partial<PlayerCodeOptions>> = {
    "Mux 16:9": {},
    "Mux 9:16": { aspectRatio: "9:16" },
    "bez Mux": { muxPlaybackId: null, muxStatus: undefined },
    "restrict_domain + Mux": { skipDomainCheck: false },
    "restrict_domain bez Mux": { skipDomainCheck: false, muxPlaybackId: null },
    "dual audio": { audioTrackUrl: `${SUPABASE_URL}/storage/v1/object/public/audio-tracks/a.mp3` },
    "stały rozmiar + logo": { sizeMode: "fixed", embedWidth: "800", brandLogoUrl: "https://cdn.example.com/logo.png" },
  };

  for (const [name, o] of Object.entries(variants)) {
    it(`skrypt wariantu „${name}” daje się sparsować`, () => {
      const { code } = parse(gen(o));
      expect(code.length).toBeGreaterThan(1000);
      expect(() => new Function(code)).not.toThrow();
      expect(code).not.toContain("</script");
      expect(code).not.toContain("<!--");
      expect(code).not.toContain("undefined");
      expect(code).not.toContain("[object Object]");
    });
  }

  it("konfiguracja w skrypcie jest poprawnym JSON-em z oczekiwanymi polami", () => {
    const { config } = parse(gen());
    expect(config.hls).toBe(`https://stream.mux.com/${PLAYBACK_ID}.m3u8`);
    expect(config.src).toBe(`${SUPABASE_URL}/storage/v1/object/public/videos/user-1/video.mp4`);
    expect(config.gate).toBeNull();
    expect(config.t.r).toBe("Spróbuj ponownie");
  });
});

describe("generatePlayerCode — wiele embedów na stronie", () => {
  it("dwa snippety mają różne ID i każdy używa tylko własnego", () => {
    const a = parse(gen());
    const b = parse(gen());
    expect(a.root.id).toMatch(/^p[a-z0-9]{8}$/);
    expect(b.root.id).toMatch(/^p[a-z0-9]{8}$/);
    expect(a.root.id).not.toBe(b.root.id);
    expect(a.config.id).toBe(a.root.id);
    expect(b.config.id).toBe(b.root.id);

    // Po wklejeniu obu na jedną stronę nie ma zduplikowanych id.
    const page = document.createElement("div");
    page.innerHTML = gen() + gen() + gen();
    const ids = Array.from(page.querySelectorAll("[id]")).map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(3);
  });

  it("CSS jest ograniczony do własnego kontenera", () => {
    const { root } = parse(gen({ uid: "ptest0001" }));
    expect(root.id).toBe("ptest0001");
    const css = (root.querySelector("style") as HTMLStyleElement).textContent || "";
    const selectors = css
      .replace(/@(media|supports)[^{]*\{/g, "")
      .replace(/@keyframes[^{]*\{[^}]*\{[^}]*\}\}/g, "")
      .split("}")
      .map((rule) => rule.split("{")[0].trim())
      .filter(Boolean);
    expect(selectors.length).toBeGreaterThan(20);
    for (const selector of selectors) {
      for (const part of selector.split(",")) expect(part.trim().startsWith("#ptest0001")).toBe(true);
    }
  });

  it("skrypt odnajduje kontener przez currentScript, z fallbackiem po id dla duplikatów", () => {
    const { code } = parse(gen());
    expect(code).toContain("d.currentScript");
    expect(code).toContain("w._bgs");
    expect(code).toContain("data-bgs-hls");
  });
});

describe("generatePlayerCode — „Ogranicz do domeny” (F0.5)", () => {
  it("dla Mux: bramka get-embed-url, bez ustawiania v.src na podpisany URL i bez publicznego MP4", () => {
    const html = gen({ skipDomainCheck: false });
    const { code, config, root } = parse(html);
    expect(config.gate).toEqual({ u: `${SUPABASE_URL}/functions/v1/get-embed-url`, k: "anon-key", v: "vid-1" });
    expect(config.hls).toBe(`https://stream.mux.com/${PLAYBACK_ID}.m3u8`);
    expect(config.src).toBe("");
    expect(html).not.toContain("/storage/v1/object/public/videos/");
    expect((root.querySelector("video") as HTMLVideoElement).hasAttribute("src")).toBe(false);

    // Odpowiedź bramki: podpisany URL zostaje tylko jako fallback (fb); src ustawiamy wyłącznie dla filmów bez HLS.
    expect(code).toContain("if(r.j&&r.j.url){fb=r.j.url;if(!C.hls)src=r.j.url;eng();}");
    expect(code).not.toMatch(/v\.src\s*=\s*(d|r\.j|j)\.url/);
    // Jedyne przypisania v.src: manifest HLS (natywnie) albo MP4 przez mp4().
    const assignments = code.match(/v\.src=[^;]+;/g) || [];
    expect(assignments.sort()).toEqual(["v.src=C.hls;", "v.src=u;"]);
    // Silnik HLS rusza dopiero po pozytywnej odpowiedzi bramki.
    expect(code).toContain("if(C.gate)gate();else eng();");
    expect(code).toContain('Authorization:"Bearer "+C.gate.k');
  });

  it("dla filmu bez Mux: źródłem jest podpisany URL z bramki (zachowane działanie)", () => {
    const { config } = parse(gen({ skipDomainCheck: false, muxPlaybackId: null }));
    expect(config.hls).toBe("");
    expect(config.src).toBe("");
    expect(config.gate.v).toBe("vid-1");
  });

  it("bez ograniczenia: brak bramki, publiczny MP4 jako źródło/fallback", () => {
    expect(parse(gen()).config.gate).toBeNull();
    const plain = parse(gen({}, base)).config;
    expect(plain.gate).toBeNull();
    expect(plain.hls).toBe("");
    expect(plain.src).toContain("/storage/v1/object/public/videos/user-1/video.mp4");
  });
});

describe("generatePlayerCode — escapowanie (F0.12)", () => {
  const evil = `"><img src=x onerror=alert(1)><script>alert('x')</script>`;

  it("tytuł trafia do alt i aria-label jako tekst, bez wstrzyknięcia znaczników", () => {
    const html = gen({ title: evil });
    const { root, tpl } = parse(html);
    expect(root.getAttribute("aria-label")).toBe(`Odtwarzacz wideo: ${evil}`);
    expect((root.querySelector("img.bgs-ps") as HTMLImageElement).getAttribute("alt")).toBe(evil);
    expect(tpl.content.querySelectorAll("script")).toHaveLength(1);
    expect(tpl.content.querySelectorAll("img[onerror]")).toHaveLength(0);
    expect(tpl.content.children).toHaveLength(1);
  });

  it("wartości w konfiguracji skryptu nie mogą zamknąć <script> ani stringa", () => {
    const html = gen({
      skipDomainCheck: false,
      videoId: `x"});alert(1);({"a":"</script><script>alert(2)</script>`,
      anonKey: `k'\u2028"</script>`,
    });
    const { tpl, code, config } = parse(html);
    expect(tpl.content.querySelectorAll("script")).toHaveLength(1);
    expect(() => new Function(code)).not.toThrow();
    expect(config.gate.v).toBe(`x"});alert(1);({"a":"</script><script>alert(2)</script>`);
    expect(config.gate.k).toBe(`k'\u2028"</script>`);
    // Cudzysłów z wartości jest w kodzie zawsze poprzedzony backslashem (zostaje wewnątrz stringa JSON).
    expect(code).toContain('x\\"});alert(1);');
    expect(code).not.toMatch(/[^\\]"\}\);alert\(1\)/);
  });

  it("cudzysłów w URL logo nie psuje snippetu, a niebezpieczne schematy są pomijane", () => {
    const withQuote = parse(gen({ brandLogoUrl: `https://cdn.example.com/lo"go'.png` }));
    expect((withQuote.root.querySelector("img.bgs-lg") as HTMLImageElement).getAttribute("src")).toBe(
      `https://cdn.example.com/lo"go'.png`,
    );
    expect(withQuote.tpl.content.children).toHaveLength(1);
    expect(parse(gen({ brandLogoUrl: "javascript:alert(1)" })).root.querySelector("img.bgs-lg")).toBeNull();
    expect(parse(gen({ brandLogoUrl: "   " })).root.querySelector("img.bgs-lg")).toBeNull();
  });

  it("kolory brandu są filtrowane i lądują w zmiennych CSS", () => {
    const { root } = parse(
      gen({ brandColor: `red;}</style><script>alert(1)</script>`, brandIconColor: "#abcdef", brandPlayBgColor: "rgba(1,2,3,0.5)" }),
    );
    const style = root.getAttribute("style") || "";
    expect(style).toContain("--bgs-bar:#16a34a");
    expect(style).toContain("--bgs-ic:#abcdef");
    expect(style).toContain("--bgs-pb:rgba(1,2,3,0.5)");
    expect(root.querySelectorAll("script")).toHaveLength(1);
  });

  it("escapeHtml i toScriptJson", () => {
    expect(escapeHtml(`<a href="x">Tom & 'Żuk'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;Tom &amp; &#39;&#379;uk&#39;&lt;/a&gt;");
    expect(escapeHtml(null)).toBe("");
    const json = toScriptJson({ a: "</script>", b: "ł&\u2028" });
    expect(json).not.toMatch(/[<>&]/);
    expect(JSON.parse(json)).toEqual({ a: "</script>", b: "ł&\u2028" });
  });
});

describe("generatePlayerCode — rozmiar i proporcje (F0.6)", () => {
  const style = (o: Partial<PlayerCodeOptions>) => parse(gen(o)).root.getAttribute("style") || "";

  it("tryb responsywny 16:9", () => {
    const s = style({});
    expect(s).toContain("width:100%;");
    expect(s).toContain("max-width:100%");
    expect(s).toContain("aspect-ratio:16/9");
  });

  it("tryb stały nie powoduje poziomego scrolla i nie ustawia height na <video>", () => {
    const html = gen({ sizeMode: "fixed", embedWidth: "640", embedHeight: "360" });
    const { root } = parse(html);
    const s = root.getAttribute("style") || "";
    expect(s).toContain("width:640px;");
    expect(s).toContain("max-width:100%");
    expect((root.querySelector("video") as HTMLVideoElement).hasAttribute("height")).toBe(false);
    expect((root.querySelector("img.bgs-ps") as HTMLImageElement).getAttribute("sizes")).toBe(
      "(max-width: 640px) 100vw, 640px",
    );
  });

  it("9:16 zajmuje pełną szerokość z limitem 80vh zamiast max-width:50%", () => {
    const s = style({ aspectRatio: "9:16" });
    expect(s).toContain("aspect-ratio:9/16");
    expect(s).toContain("width:min(100%,calc(80vh * 9 / 16))");
    expect(s).not.toContain("max-width:50%");
  });

  it("1:1, 4:3 i nieznane proporcje", () => {
    expect(style({ aspectRatio: "1:1" })).toContain("aspect-ratio:1/1");
    expect(style({ aspectRatio: "4:3" })).toContain("aspect-ratio:4/3");
    expect(style({ aspectRatio: "weird" })).toContain("aspect-ratio:16/9");
    expect(style({ aspectRatio: null })).toContain("aspect-ratio:16/9");
  });

  it("nieprawidłowa szerokość w trybie stałym wraca do 640", () => {
    expect(style({ sizeMode: "fixed", embedWidth: "abc;}" })).toContain("width:640px;");
  });
});

describe("generatePlayerCode — zachowane funkcje", () => {
  it("zawiera wszystkie kontrolki z etykietami aria", () => {
    const { root } = parse(gen());
    const labels = Array.from(root.querySelectorAll("button[aria-label],input[aria-label]")).map((el) =>
      el.getAttribute("aria-label"),
    );
    expect(labels).toEqual([
      "Cofnij 15 sekund",
      "Do przodu 15 sekund",
      "Odtwórz",
      "Odtwórz",
      "Wycisz",
      "Głośność",
      "Prędkość odtwarzania",
      "Jakość",
      "Pełny ekran",
    ]);
    for (const button of Array.from(root.querySelectorAll("button"))) expect(button.getAttribute("type")).toBe("button");
  });

  it("menu prędkości i jakości są budowane z JS (bez powielania w HTML)", () => {
    const { code, root } = parse(gen());
    expect(code).toContain("[.25,.5,.75,1,1.25,1.5,1.75,2,3,4]");
    // Menu jakości powstaje z poziomów manifestu (U8), a nie ze stałej listy.
    expect(code).not.toContain("[0,720,480]");
    expect(code).toContain("hls.levels");
    expect(code).toContain("skip(-15)");
    expect(code).toContain("skip(15)");
    expect((root.querySelector(".bgs-sm") as HTMLElement).children).toHaveLength(0);
    expect((root.querySelector(".bgs-qw") as HTMLElement).style.display).toBe("none");
    expect((root.querySelector(".bgs-qb") as HTMLElement).textContent).toBe("Auto");
  });

  it("dual audio: wyciszone wideo + <audio preload=none>", () => {
    const url = `${SUPABASE_URL}/storage/v1/object/public/audio-tracks/a.mp3`;
    const { root, code } = parse(gen({ audioTrackUrl: url }));
    const audio = root.querySelector("audio.bgs-a") as HTMLAudioElement;
    expect(audio.getAttribute("src")).toBe(url);
    expect(audio.getAttribute("preload")).toBe("none");
    expect((root.querySelector("video") as HTMLVideoElement).hasAttribute("muted")).toBe(true);
    expect(code).toContain("v.muted=true");
    expect(parse(gen()).root.querySelector("audio")).toBeNull();
  });

  it("fullscreen ma fallback webkitEnterFullscreen i reguły :fullscreen", () => {
    const html = gen({ uid: "pfs000001" });
    expect(html).toContain("webkitEnterFullscreen");
    expect(html).toContain("webkitRequestFullscreen");
    expect(html).toContain("#pfs000001:fullscreen{");
    expect(html).toContain("#pfs000001:-webkit-full-screen{");
  });

  it("obsługuje błędy HLS (retry sieci, recoverMediaError, komunikat z ponowieniem)", () => {
    const { code } = parse(gen());
    expect(code).toContain("NETWORK_ERROR");
    expect(code).toContain("recoverMediaError()");
    expect(code).toContain("h.destroy()");
    expect(code).toContain("h.startLoad()");
    expect(code).toContain("h.loadSource(C.hls)");
    expect(code).toContain("T.r");
  });

  it("logo i kolory brandu", () => {
    const { root } = parse(gen({ brandLogoUrl: "https://cdn.example.com/logo.png", brandColor: "#112233" }));
    expect((root.querySelector("img.bgs-lg") as HTMLImageElement).getAttribute("src")).toBe(
      "https://cdn.example.com/logo.png",
    );
    expect(root.getAttribute("style")).toContain("--bgs-bar:#112233");
  });
});

describe("generatePopoverCode (P25)", () => {
  const pop = {
    videoUrl: `${SUPABASE_URL}/storage/v1/object/public/videos/user-1/video.mp4`,
    thumbnailUrl: THUMB as string | null,
    mode: "thumbnail",
    width: "150",
    height: "84",
    responsive: false,
    text: "Kliknij, aby obejrzeć wideo",
  };

  it("z miniaturą: link z obrazkiem o podanych wymiarach", () => {
    const html = generatePopoverCode(pop);
    expect(html).toContain(`<img src="${THUMB}" width="150" height="84"`);
    expect(generatePopoverCode({ ...pop, responsive: true })).toContain("max-width:150px");
  });

  it("bez miniatury nie wstawia pliku MP4 jako obrazka", () => {
    const noThumb = generatePopoverCode({ ...pop, thumbnailUrl: null });
    expect(noThumb).not.toContain("<img");
    expect(noThumb).toContain("Kliknij, aby obejrze&#263; wideo");
    const withMux = generatePopoverCode({ ...pop, thumbnailUrl: null, muxPlaybackId: PLAYBACK_ID, muxStatus: "ready" });
    expect(withMux).toContain(`https://image.mux.com/${PLAYBACK_ID}/thumbnail.webp?width=640&amp;time=1`);
  });

  it("escapuje tekst linku", () => {
    const html = generatePopoverCode({ ...pop, mode: "textlink", text: `<b onclick="x()">Zobacz</b>` });
    expect(html).not.toContain("<b");
    expect(html).toContain("&lt;b onclick=&quot;x()&quot;&gt;Zobacz&lt;/b&gt;");
  });
});

describe("normalizeDomain (P22)", () => {
  it("sprowadza wpis do samego hosta", () => {
    expect(normalizeDomain("mojastrona.pl")).toBe("mojastrona.pl");
    expect(normalizeDomain("  https://MojaStrona.pl/  ")).toBe("mojastrona.pl");
    // L16: „www." z paska adresu jest pomijane (bramka i tak dopuszcza subdomeny wpisanej domeny).
    expect(normalizeDomain("http://www.example.pl:8080/sciezka?x=1#y")).toBe("example.pl");
    expect(normalizeDomain("*.example.pl")).toBe("example.pl");
    expect(normalizeDomain("localhost:3000")).toBe("localhost");
    expect(normalizeDomain("//example.pl/a")).toBe("example.pl");
  });

  it("zwraca pusty string dla śmieci", () => {
    expect(normalizeDomain("")).toBe("");
    expect(normalizeDomain("   ")).toBe("");
    expect(normalizeDomain(null)).toBe("");
    expect(normalizeDomain("to nie jest domena")).toBe("");
    expect(normalizeDomain("https://")).toBe("");
  });
});
