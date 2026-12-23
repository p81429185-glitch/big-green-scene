import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { MAX_BODY_BYTES, parseTrackBody, readLimited } from "./validate.ts";

/**
 * Publiczny odbiornik anonimowej analityki VSL (sendBeacon / fetch keepalive z cudzych stron).
 *
 * Endpoint jest publiczny, więc dane da się sfałszować: ktoś, kto zna id filmu, może wysłać zmyślone sesje.
 * Skutek jest ograniczony do statystyk VSL tego filmu, bo:
 *  - treść ma limit 4 KB i ścisłą walidację, a jedyną operacją jest RPC `vsl_track_merge`,
 *  - nieznany film nie tworzy wiersza, sesja nie zmienia filmu,
 *  - RPC limituje nowe sesje na film (na minutę i na dobę), więc baza nie urośnie bez końca,
 *  - odpowiedź nie zdradza, czy film istnieje ani co się nie udało.
 * IP i user-agent nie są zapisywane ani logowane.
 */
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Max-Age": "86400",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const reply = (status: number) => new Response(null, { status, headers: corsHeaders });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply(204);
  if (req.method !== "POST") return reply(405);

  const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (type !== "text/plain" && type !== "application/json") return reply(415);
  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) return reply(413);

  try {
    const body = await readLimited(req.body);
    if (body === null) return reply(413);
    const args = parseTrackBody(body);
    if (!args) return reply(400);

    const { data, error } = await supabase.rpc("vsl_track_merge", args);
    // Do logów trafia tylko kod: bez treści żądania i danych widza.
    if (error) console.error("vsl-track: rpc error", error.code);
    else if (data === "rate_limited") console.warn("vsl-track: rate limited, video", args.p_video_id);
  } catch (err) {
    console.error("vsl-track: unexpected", err instanceof Error ? err.name : "error");
  }
  return reply(204);
});
