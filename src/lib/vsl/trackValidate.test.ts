import { describe, expect, it } from "vitest";
import { MAX_BODY_BYTES, parseTrackBody, readLimited } from "../../../supabase/functions/vsl-track/validate";
import type { VslTrackPayload } from "./types";

const good: VslTrackPayload = {
  v: "11111111-1111-4111-8111-111111111111",
  s: "22222222-2222-4222-8222-22222222222A",
  n: "33333333-3333-4333-8333-333333333333",
  p: 1, u: 0, cs: 0, cc: 0, f: 0,
  w: "1".repeat(10) + "0".repeat(90),
  d: 123.6,
  h: "Strona.pl", us: "facebook", uc: "zimowa kampania ąę", dv: "m",
};
const parse = (o: Record<string, unknown>) => parseTrackBody(JSON.stringify({ ...good, ...o }));

describe("parseTrackBody", () => {
  it("mapuje poprawną treść na argumenty RPC", () => {
    expect(parse({})).toEqual({
      p_session_id: good.s.toLowerCase(), p_video_id: good.v, p_visitor_id: good.n,
      p_played: true, p_unmuted: false, p_cta_shown: false, p_cta_clicked: false, p_finished: false,
      p_watched: good.w, p_duration: 124, p_host: "strona.pl",
      p_utm_source: "facebook", p_utm_campaign: "zimowa kampania ąę", p_device: "m",
    });
    expect(parse({ n: "", h: "", us: "", uc: "", d: 0 })).not.toBeNull();
  });

  it.each([
    ["film", { v: "x" }], ["sesja", { s: `${good.s}'` }], ["brak sesji", { s: undefined }],
    ["widz", { n: "a b" }], ["długi widz", { n: "a".repeat(65) }],
    ["krótka maska", { w: "1".repeat(99) }], ["długa maska", { w: "1".repeat(101) }],
    ["zła maska", { w: "2".repeat(100) }], ["maska z nową linią", { w: "1".repeat(100) + "\n" }],
    ["ujemny czas", { d: -1 }], ["czas tekstem", { d: "12" }], ["za długi czas", { d: 86401 }],
    ["flaga", { p: true }], ["urządzenie", { dv: "x" }], ["utm obiektem", { us: {} }],
  ])("odrzuca: %s", (_name, bad) => expect(parse(bad)).toBeNull());

  it.each(["", "null", "[]", "1", "{", '"x"'])("odrzuca treść %j", (b) => expect(parseTrackBody(b)).toBeNull());

  it("przycina UTM bez rozcinania emoji i usuwa NUL", () => {
    expect(parse({ us: "a".repeat(99) + "😀" })?.p_utm_source).toBe("a".repeat(99));
    expect(parse({ us: "a\u0000b\ud83d" })?.p_utm_source).toBe("ab");
  });

  it("nie zapisuje adresu zamiast hosta", () => {
    expect(parse({ h: "strona.pl/?email=a@b.pl" })?.p_host).toBe("");
    expect(parse({ h: "localhost:8080" })?.p_host).toBe("localhost:8080");
  });

  it("uzupełnia wcześniejsze kroki lejka", () => {
    expect(parse({ p: 0, u: 1, cc: 1 })).toMatchObject({ p_played: true, p_cta_shown: true });
  });
});

describe("readLimited", () => {
  const stream = (...parts: string[]) => new ReadableStream<Uint8Array>({
    start(c) { parts.forEach((p) => c.enqueue(new TextEncoder().encode(p))); c.close(); },
  });
  it("czyta do limitu i odrzuca większe, także w kawałkach", async () => {
    expect(await readLimited(stream("ab", "ć"))).toBe("abć");
    expect(await readLimited(stream("a".repeat(MAX_BODY_BYTES)))).toHaveLength(MAX_BODY_BYTES);
    expect(await readLimited(stream("a".repeat(MAX_BODY_BYTES), "b"))).toBeNull();
    expect(await readLimited(null)).toBe("");
  });
});
