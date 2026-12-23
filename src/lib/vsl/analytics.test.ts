import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import {
  averageWatched,
  fetchVslStats,
  findBiggestDrops,
  formatPercent,
  formatTime,
  normalizeVslStats,
  retentionPoints,
  withRemainder,
} from "./analytics";

const step = (parts: [number, number][]) => parts.flatMap(([n, v]) => Array<number>(n).fill(v));

describe("fetchVslStats", () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it("pyta RPC o film i zakres dni", async () => {
    rpc.mockResolvedValue({ data: { loads: 5 }, error: null });
    const res = await fetchVslStats("vid", 7, new Date("2026-12-20T12:00:00Z"));
    expect(rpc).toHaveBeenCalledWith("vsl_stats", {
      p_video_id: "vid",
      p_from: "2026-12-13T12:00:00.000Z",
      p_to: "2026-12-21T12:00:00.000Z",
    });
    expect(res).toMatchObject({ status: "ok", stats: { loads: 5 } });
  });

  it.each(["42P01", "42883", "PGRST202", "PGRST205"])("kod %s = wymaga SQL", async (code) => {
    rpc.mockResolvedValue({ data: null, error: { code } });
    expect(await fetchVslStats("v", 7)).toEqual({ status: "needs_sql" });
  });

  it("inny błąd i wyjątek sieci = błąd", async () => {
    rpc.mockResolvedValue({ data: null, error: { code: "42501" } });
    expect(await fetchVslStats("v", 7)).toEqual({ status: "error" });
    rpc.mockRejectedValue(new Error("sieć"));
    expect(await fetchVslStats("v", 7)).toEqual({ status: "error" });
  });
});

describe("normalizeVslStats", () => {
  it.each([null, undefined, [], "x", { retention: "x", sources: [null, 3] }])("znosi złe dane: %j", (raw) => {
    const s = normalizeVslStats(raw);
    expect(s.loads).toBe(0);
    expect(s.retention).toEqual(Array(100).fill(0));
    expect(s.sources).toEqual([]);
  });

  it("uzupełnia krótką retencję, przyjmuje liczby jako tekst i odrzuca ujemne", () => {
    const s = normalizeVslStats({ loads: "12", plays: -3, retention: [4, "3"], hosts: [{ key: "a.pl", loads: 2, cta_clicked: 1 }] });
    expect([s.loads, s.plays, s.retention.length]).toEqual([12, 0, 100]);
    expect(s.retention.slice(0, 3)).toEqual([4, 3, 0]);
    expect(s.hosts).toEqual([{ key: "a.pl", loads: 2, unmuted: 0, ctaClicked: 1 }]);
  });
});

describe("retencja i wskaźniki", () => {
  const stats = normalizeVslStats({ loads: 200, unmuted: 100, duration: 1000, retention: step([[20, 100], [30, 60], [50, 50]]) });

  it("znajduje największe, niezachodzące spadki z czasem", () => {
    const drops = findBiggestDrops(stats);
    expect(drops.map((d) => d.sessions)).toEqual([40, 10]);
    expect(drops[0]).toMatchObject({ fromPercent: 15, toPercent: 20, points: 40, label: "02:30–03:20" });
  });

  it("bez długości filmu podaje procenty; wzrost i brak danych to nie spadek", () => {
    expect(findBiggestDrops({ ...stats, duration: 0 })[0].label).toBe("15–20% filmu");
    expect(findBiggestDrops(normalizeVslStats({ unmuted: 10, retention: step([[50, 2], [50, 9]]) }))).toEqual([]);
    expect(findBiggestDrops(normalizeVslStats({}))).toEqual([]);
    expect(findBiggestDrops(normalizeVslStats({ unmuted: 2, retention: step([[50, 2], [50, 1]]) }))).toEqual([]);
  });

  it("liczy punkty i średnią", () => {
    expect(retentionPoints(stats)[50]).toEqual({ percent: 50, seconds: 500, sessions: 50, value: 50 });
    expect(averageWatched(stats)).toBeCloseTo(63);
    expect(averageWatched(normalizeVslStats({}))).toBeNull();
  });

  it("formatuje czas i procenty", () => {
    expect([formatTime(0), formatTime(65), formatTime(3725)]).toEqual(["00:00", "01:05", "1:02:05"]);
    expect([formatPercent(null), formatPercent(0), formatPercent(2.34), formatPercent(45.6)]).toEqual(["–", "0%", "2,3%", "46%"]);
  });

  it("dolicza pozostałe źródła", () => {
    const rows = [{ key: "fb", loads: 150, unmuted: 90, ctaClicked: 0 }];
    expect(withRemainder(rows, stats).rest).toEqual({ key: "", loads: 50, unmuted: 10, ctaClicked: 0 });
    expect(withRemainder([{ ...rows[0], loads: 200 }], stats).rest).toBeNull();
  });
});
