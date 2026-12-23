/**
 * Regresja „VSL wyłączony = snippet identyczny co do bajtu".
 *
 * Wzorce powstały z generatora SPRZED dodania trybu VSL (2026-12-23): jeden pełny snippet (czytelny diff)
 * i skróty SHA-256 pozostałych konfiguracji. Po CELOWEJ zmianie zwykłego playera wzorce odświeża się tak:
 *   UPDATE_EMBED_GOLDEN=1 npx vitest run src/lib/embed/generatePlayerCode.golden.test.ts
 */
import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { generatePlayerCode, type PlayerCodeOptions } from "./generatePlayerCode";

const DIR = resolve(process.cwd(), "src/lib/embed/__golden__");
const FULL = resolve(DIR, "mux-16x9.html");
const HASHES = resolve(DIR, "hashes.json");
const UPDATE = process.env.UPDATE_EMBED_GOLDEN === "1";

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
  embedHeight: "360",
  videoId: "11111111-2222-4333-8444-555555555555",
  supabaseUrl: S,
  anonKey: "anon-key",
  thumbnailUrl: `${S}/storage/v1/object/public/thumbnails/vid-1.jpg`,
  skipDomainCheck: true,
  storagePath: "user-1/video.mp4",
  muxPlaybackId: "DS00Spx1CV902MCtPj5WknGlR102V5HFkDe",
  muxStatus: "ready",
  audioTrackUrl: null,
  aspectRatio: "16:9",
  title: "Zażółć gęślą jaźń",
  uid: "pgolden1",
};
const noMux = { muxPlaybackId: null, muxStatus: undefined };

const CASES: Record<string, Partial<PlayerCodeOptions>> = {
  "mux-16x9": {},
  "mux-9x16": { aspectRatio: "9:16" },
  "mux-1x1": { aspectRatio: "1:1" },
  "mux-4x3-fixed": { aspectRatio: "4:3", sizeMode: "fixed", embedWidth: "800" },
  "mux-fixed": { sizeMode: "fixed" },
  "mux-9x16-fixed": { sizeMode: "fixed", aspectRatio: "9:16", embedWidth: "360" },
  "mux-restricted": { skipDomainCheck: false },
  "mux-audio": { audioTrackUrl: `${S}/storage/v1/object/public/audio-tracks/a.mp3` },
  "mux-lazy-poster": { posterLoading: "lazy" },
  "mux-processing": { muxStatus: "processing" },
  "mp4": noMux,
  "mp4-no-thumb-no-title": { ...noMux, thumbnailUrl: null, title: null },
  "mp4-restricted": { ...noMux, skipDomainCheck: false },
  "mp4-audio-9x16": { ...noMux, aspectRatio: "9:16", audioTrackUrl: `${S}/a.mp3` },
  "brand-logo": {
    brandColor: "#1d4ed8",
    brandIconColor: "#fde047",
    brandProgressColor: "hsl(50, 90%, 60%)",
    brandPlayBgColor: "navy",
    brandLogoUrl: "https://cdn.example.com/logo.png?a=1&b=2",
  },
  "hostile": { title: `"><script>alert(1)</script>`, brandColor: "red;}body{", brandLogoUrl: "javascript:alert(1)" },
};

const sum = (s: string) => `${s.length}:${createHash("sha256").update(s).digest("hex")}`;
const make = (o: Partial<PlayerCodeOptions>) => generatePlayerCode({ ...base, ...o });

if (UPDATE) {
  writeFileSync(FULL, make(CASES["mux-16x9"]));
  writeFileSync(HASHES, JSON.stringify(Object.fromEntries(Object.entries(CASES).map(([k, o]) => [k, sum(make(o))])), null, 2) + "\n");
}

describe("snippet bez VSL — zgodność co do bajtu z wersją sprzed VSL", () => {
  it("wzorce istnieją", () => {
    expect(existsSync(FULL) && existsSync(HASHES)).toBe(true);
  });
  const hashes = JSON.parse(readFileSync(HASHES, "utf8")) as Record<string, string>;

  it("pełny snippet mux-16x9", () => {
    expect(make({})).toBe(readFileSync(FULL, "utf8").replace(/\r\n/g, "\n"));
  });
  it.each(Object.keys(CASES))("%s", (key) => {
    expect(sum(make(CASES[key]))).toBe(hashes[key]);
  });
});
