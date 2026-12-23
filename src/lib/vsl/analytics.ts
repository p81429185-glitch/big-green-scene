import { supabase } from "@/integrations/supabase/client";
import { VSL_BUCKETS } from "./types";

/** Odczyt analityki VSL: agregaty liczy baza (funkcja `vsl_stats` z docs/vsl/sql/01-vsl.sql). */

export interface VslBreakdownRow {
  key: string;
  loads: number;
  unmuted: number;
  ctaClicked: number;
}

export interface VslStats {
  loads: number;
  /** Różne przeglądarki (losowy identyfikator); sesje bez identyfikatora nie są liczone. */
  visitors: number;
  plays: number;
  unmuted: number;
  /** Sesje z dźwiękiem, w których obejrzano ponad 25/50/75% filmu (progi zdarzeń vsl_25/50/75 playera). */
  watched25: number;
  watched50: number;
  watched75: number;
  completed: number;
  ctaShown: number;
  ctaClicked: number;
  /** Długość filmu w sekundach, 0 = nieznana. */
  duration: number;
  /** Ile sesji z dźwiękiem obejrzało i-ty procent filmu (100 liczb). */
  retention: number[];
  sources: VslBreakdownRow[];
  campaigns: VslBreakdownRow[];
  hosts: VslBreakdownRow[];
  devices: VslBreakdownRow[];
}

export type VslStatsResult =
  | { status: "ok"; stats: VslStats }
  | { status: "needs_sql" }
  | { status: "error" };

export interface RetentionPoint {
  /** Procent filmu, 0–99. */
  percent: number;
  /** Sekunda filmu albo null, gdy długość jest nieznana. */
  seconds: number | null;
  sessions: number;
  /** % sesji z dźwiękiem. */
  value: number;
}

export interface RetentionDrop {
  fromPercent: number;
  toPercent: number;
  /** Spadek w punktach procentowych i w sesjach netto. */
  points: number;
  sessions: number;
  /** Zakres czasu "mm:ss–mm:ss" albo procentów filmu, gdy długość jest nieznana. */
  label: string;
}

function count(v: unknown): number {
  const n = typeof v === "number" || typeof v === "string" ? Number(v) : 0;
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function breakdown(v: unknown): VslBreakdownRow[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((r): r is Record<string, unknown> => !!r && typeof r === "object")
    .map((r) => ({
      key: typeof r.key === "string" ? r.key : "",
      loads: count(r.loads),
      unmuted: count(r.unmuted),
      ctaClicked: count(r.cta_clicked),
    }));
}

export function normalizeVslStats(raw: unknown): VslStats {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  const ret = Array.isArray(r.retention) ? r.retention : [];
  return {
    loads: count(r.loads),
    visitors: count(r.visitors),
    plays: count(r.plays),
    unmuted: count(r.unmuted),
    watched25: count(r.watched25),
    watched50: count(r.watched50),
    watched75: count(r.watched75),
    completed: count(r.completed),
    ctaShown: count(r.cta_shown),
    ctaClicked: count(r.cta_clicked),
    duration: count(r.duration),
    retention: Array.from({ length: VSL_BUCKETS }, (_, i) => count(ret[i])),
    sources: breakdown(r.sources),
    campaigns: breakdown(r.campaigns),
    hosts: breakdown(r.hosts),
    devices: breakdown(r.devices),
  };
}

/** Brak tabeli/funkcji w Postgresie albo w schemacie PostgREST = właściciel nie uruchomił jeszcze SQL. */
export function isVslSqlMissing(error: unknown): boolean {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && ["42P01", "42883", "PGRST202", "PGRST205"].includes(code);
}

type RpcResult = PromiseLike<{ data: unknown; error: { code?: string } | null }>;

export async function fetchVslStats(videoId: string, days: number, now: Date = new Date()): Promise<VslStatsResult> {
  try {
    // Typy Supabase generuje Lovable i nie znają jeszcze tej funkcji: jedyne rzutowanie jest tutaj.
    const client = supabase as unknown as { rpc: (fn: string, args: Record<string, unknown>) => RpcResult };
    const { data, error } = await client.rpc("vsl_stats", {
      p_video_id: videoId,
      p_from: new Date(now.getTime() - days * 86_400_000).toISOString(),
      // Zapas na zegar komputera spóźniony względem serwera.
      p_to: new Date(now.getTime() + 86_400_000).toISOString(),
    });
    if (error) return { status: isVslSqlMissing(error) ? "needs_sql" : "error" };
    return { status: "ok", stats: normalizeVslStats(data) };
  } catch {
    return { status: "error" };
  }
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Udział w % (0–100) albo null, gdy nie ma z czego liczyć. */
export function share(part: number, whole: number): number | null {
  return whole > 0 ? Math.min(100, (part / whole) * 100) : null;
}

export function formatPercent(value: number | null): string {
  if (value === null) return "–";
  const digits = value > 0 && value < 10 ? 1 : 0;
  return `${value.toFixed(digits).replace(".", ",")}%`;
}

export function retentionPoints(stats: VslStats): RetentionPoint[] {
  return stats.retention.map((sessions, percent) => ({
    percent,
    seconds: stats.duration > 0 ? (percent / VSL_BUCKETS) * stats.duration : null,
    sessions,
    value: share(sessions, stats.unmuted) ?? 0,
  }));
}

/** Średnio obejrzany % filmu w sesjach z dźwiękiem (każdy fragment liczony raz). */
export function averageWatched(stats: VslStats): number | null {
  return share(stats.retention.reduce((a, b) => a + b, 0), stats.unmuted * VSL_BUCKETS);
}

/**
 * Największe spadki retencji: okna po 5% filmu, które na siebie nie zachodzą.
 * Pojedynczy procent byłby szumem, a spadek o jedną osobę nie jest wnioskiem, stąd próg 2 sesji i 3 pkt proc.
 */
export function findBiggestDrops(stats: VslStats, limit = 3, windowSize = 5): RetentionDrop[] {
  if (stats.unmuted <= 0) return [];
  const candidates: { from: number; sessions: number }[] = [];
  for (let from = 0; from + windowSize < VSL_BUCKETS; from++) {
    const sessions = stats.retention[from] - stats.retention[from + windowSize];
    if (sessions >= 2 && (sessions / stats.unmuted) * 100 >= 3) candidates.push({ from, sessions });
  }
  candidates.sort((a, b) => b.sessions - a.sessions || a.from - b.from);

  const picked: typeof candidates = [];
  for (const c of candidates) {
    if (picked.length >= limit) break;
    if (picked.every((p) => Math.abs(p.from - c.from) >= windowSize)) picked.push(c);
  }
  return picked.map(({ from, sessions }) => {
    const to = from + windowSize;
    const at = (p: number) => formatTime((p / VSL_BUCKETS) * stats.duration);
    return {
      fromPercent: from,
      toPercent: to,
      points: (sessions / stats.unmuted) * 100,
      sessions,
      label: stats.duration > 0 ? `${at(from)}–${at(to)}` : `${from}–${to}% filmu`,
    };
  });
}

/** Baza oddaje 10 największych pozycji; resztę pokazujemy jednym wierszem, żeby suma się zgadzała. */
export function withRemainder(rows: VslBreakdownRow[], stats: VslStats): { rows: VslBreakdownRow[]; rest: VslBreakdownRow | null } {
  const sum = (k: "loads" | "unmuted" | "ctaClicked") => rows.reduce((a, r) => a + r[k], 0);
  const loads = stats.loads - sum("loads");
  if (loads <= 0) return { rows, rest: null };
  return {
    rows,
    rest: {
      key: "",
      loads,
      unmuted: Math.max(0, stats.unmuted - sum("unmuted")),
      ctaClicked: Math.max(0, stats.ctaClicked - sum("ctaClicked")),
    },
  };
}
