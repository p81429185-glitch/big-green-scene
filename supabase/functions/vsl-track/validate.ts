/**
 * Czysta walidacja treści wysyłanej przez player VSL (typ `VslTrackPayload` w src/lib/vsl/types.ts).
 * Bez importów i API Deno, żeby dało się ją testować vitestem (src/lib/vsl/trackValidate.test.ts).
 */
export const MAX_BODY_BYTES = 4096;

export interface VslMergeArgs {
  p_session_id: string;
  p_video_id: string;
  p_visitor_id: string;
  p_played: boolean;
  p_unmuted: boolean;
  p_cta_shown: boolean;
  p_cta_clicked: boolean;
  p_finished: boolean;
  p_watched: string;
  p_duration: number;
  p_host: string;
  p_utm_source: string;
  p_utm_campaign: string;
  p_device: "m" | "d";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Przycina i usuwa znaki, których Postgres nie przyjmie (NUL, połówki emoji po przycięciu). null = zły typ. */
function text(v: unknown, max: number): string | null {
  if (v === undefined || v === null) return "";
  if (typeof v !== "string") return null;
  let out = "";
  for (const ch of v) {
    const code = ch.codePointAt(0) as number;
    if (code < 32 || code === 127 || (code >= 0xd800 && code <= 0xdfff)) continue;
    if (out.length + ch.length > max) break;
    out += ch;
  }
  return out.trim();
}

/** Zwraca argumenty RPC `vsl_track_merge` albo null, gdy treść jest nieprawidłowa. */
export function parseTrackBody(body: string): VslMergeArgs | null {
  let raw: unknown;
  try {
    raw = JSON.parse(body);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;

  if (typeof r.v !== "string" || !UUID.test(r.v)) return null;
  if (typeof r.s !== "string" || !UUID.test(r.s)) return null;
  if (typeof r.n !== "string" || !/^[A-Za-z0-9_-]{0,64}$/.test(r.n)) return null;
  if (typeof r.w !== "string" || !/^[01]{100}$/.test(r.w)) return null;
  if (typeof r.d !== "number" || !Number.isFinite(r.d) || r.d < 0 || r.d > 86400) return null;
  if (r.dv !== "m" && r.dv !== "d") return null;
  for (const k of ["p", "u", "cs", "cc", "f"]) {
    if (r[k] !== 0 && r[k] !== 1) return null;
  }

  const host = text(r.h, 100);
  const source = text(r.us, 100);
  const campaign = text(r.uc, 100);
  if (host === null || source === null || campaign === null) return null;

  return {
    p_session_id: r.s.toLowerCase(),
    p_video_id: r.v.toLowerCase(),
    p_visitor_id: r.n,
    // Późniejszy krok pociąga wcześniejszy, żeby lejek był spójny.
    p_played: r.p === 1 || r.u === 1 || r.f === 1,
    p_unmuted: r.u === 1,
    p_cta_shown: r.cs === 1 || r.cc === 1,
    p_cta_clicked: r.cc === 1,
    p_finished: r.f === 1,
    p_watched: r.w,
    p_duration: Math.round(r.d),
    // Sam host (ewentualnie z portem); adres ze ścieżką lub parametrami odrzucamy, bo mógłby nieść dane osobowe.
    p_host: /^[a-z0-9._-]+(:\d{1,5})?$/i.test(host) ? host.toLowerCase() : "",
    p_utm_source: source,
    p_utm_campaign: campaign,
    p_device: r.dv,
  };
}

/** Czyta treść najwyżej do limitu bajtów; null = za duża. Nie ufa nagłówkowi Content-Length. */
export async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  max: number = MAX_BODY_BYTES,
): Promise<string | null> {
  if (!stream) return "";
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    out += decoder.decode(value, { stream: true });
  }
  return out + decoder.decode();
}
