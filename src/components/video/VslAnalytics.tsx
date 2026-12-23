import { useEffect, useState } from "react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Database, RefreshCw, TrendingDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  averageWatched,
  fetchVslStats,
  findBiggestDrops,
  formatPercent,
  formatTime,
  retentionPoints,
  share,
  withRemainder,
  type RetentionPoint,
  type VslBreakdownRow,
  type VslStats,
  type VslStatsResult,
} from "@/lib/vsl/analytics";

const RANGES = [7, 30, 90] as const;
/** Poniżej tylu sesji z dźwiękiem procenty skaczą od pojedynczych osób. */
const SMALL_SAMPLE = 30;

const DIMENSIONS = [
  { id: "sources", label: "Źródło", empty: "(bez utm_source)" },
  { id: "campaigns", label: "Kampania", empty: "(bez utm_campaign)" },
  { id: "hosts", label: "Strona", empty: "(nieznana strona)" },
  { id: "devices", label: "Urządzenie", empty: "(nieznane)" },
] as const;
type Dimension = (typeof DIMENSIONS)[number]["id"];

const num = (n: number) => n.toLocaleString("pl-PL");

function Choice<T extends string | number>({ label, options, value, onChange }: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map((o) => (
        <Button
          key={o.value}
          type="button"
          size="sm"
          variant={o.value === value ? "secondary" : "ghost"}
          aria-pressed={o.value === value}
          className="h-8 px-2.5 text-xs"
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </Button>
      ))}
    </div>
  );
}

function Funnel({ stats }: { stats: VslStats }) {
  const steps = [
    { label: "Załadowania playera", value: stats.loads },
    { label: "Odtworzenia", value: stats.plays },
    { label: "Z dźwiękiem", value: stats.unmuted },
    { label: "Obejrzane ponad 25%", value: stats.watched25 },
    { label: "Obejrzane ponad 50%", value: stats.watched50 },
    { label: "Obejrzane ponad 75%", value: stats.watched75 },
    { label: "Przycisk CTA pokazany", value: stats.ctaShown },
    { label: "Przycisk CTA kliknięty", value: stats.ctaClicked },
    { label: "Obejrzane do końca", value: stats.completed },
  ];
  return (
    <ul className="space-y-2.5">
      {steps.map((s) => {
        const pct = share(s.value, stats.loads);
        return (
          <li key={s.label} className="space-y-1">
            <div className="flex items-baseline justify-between gap-3 text-xs">
              <span className="min-w-0 text-muted-foreground">{s.label}</span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold text-foreground">{num(s.value)}</span>
                <span className="ml-2 inline-block w-10 text-right text-muted-foreground">{formatPercent(pct)}</span>
              </span>
            </div>
            <div className="h-2 rounded-r bg-muted" aria-hidden="true">
              <div className="h-full rounded-r bg-primary" style={{ width: `${pct ?? 0}%` }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}

const pointTime = (p: RetentionPoint) => (p.seconds === null ? `${p.percent}% filmu` : formatTime(p.seconds));

function RetentionTooltip({ active, payload }: { active?: boolean; payload?: { payload: RetentionPoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <div className="rounded-md border border-border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md">
      <p className="font-semibold">{formatPercent(p.value)}</p>
      <p className="text-muted-foreground">{pointTime(p)} · {num(p.sessions)} sesji</p>
    </div>
  );
}

function Retention({ stats }: { stats: VslStats }) {
  const points = retentionPoints(stats);
  const axis = { fontSize: 11, fill: "hsl(var(--muted-foreground))" };
  return (
    <>
      <div className="h-48 w-full" role="img" aria-label="Wykres retencji. Te same wartości są w tabeli pod wykresem.">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
            <XAxis
              dataKey="percent"
              type="number"
              domain={[0, 100]}
              ticks={[0, 25, 50, 75, 100]}
              tickFormatter={(p: number) => (stats.duration > 0 ? formatTime((p / 100) * stats.duration) : `${p}%`)}
              tick={axis}
              axisLine={{ stroke: "hsl(var(--border))" }}
              tickLine={false}
            />
            <YAxis
              domain={[0, 100]}
              ticks={[0, 50, 100]}
              tickFormatter={(v: number) => `${v}%`}
              width={40}
              tick={axis}
              axisLine={false}
              tickLine={false}
            />
            <Tooltip content={<RetentionTooltip />} cursor={{ stroke: "hsl(var(--muted-foreground))", strokeWidth: 1 }} />
            <Area
              dataKey="value"
              type="linear"
              stroke="hsl(var(--primary))"
              strokeWidth={2}
              fill="hsl(var(--primary))"
              fillOpacity={0.1}
              activeDot={{ r: 4, stroke: "hsl(var(--card))", strokeWidth: 2 }}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">Pokaż retencję w tabeli</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead>
            <tr className="text-muted-foreground">
              <th className="py-1 text-left font-normal">Moment filmu</th>
              <th className="py-1 text-right font-normal">Sesje</th>
              <th className="py-1 text-right font-normal">Retencja</th>
            </tr>
          </thead>
          <tbody>
            {points.filter((p) => p.percent % 5 === 0 || p.percent === 99).map((p) => (
              <tr key={p.percent} className="border-t border-border/50">
                <td className="py-1">{pointTime(p)}</td>
                <td className="py-1 text-right">{num(p.sessions)}</td>
                <td className="py-1 text-right">{formatPercent(p.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

function Drops({ stats }: { stats: VslStats }) {
  const drops = findBiggestDrops(stats);
  return (
    <div className="space-y-2">
      <h4 className="text-xs font-medium text-foreground">Największe spadki</h4>
      {drops.length === 0 ? (
        <p className="text-xs text-muted-foreground">Nie widać wyraźnych spadków albo danych jest jeszcze za mało.</p>
      ) : (
        <ul className="space-y-1.5">
          {drops.map((d) => (
            <li key={d.fromPercent} className="flex items-center gap-2 text-xs">
              <TrendingDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="font-semibold tabular-nums">{d.label}</span>
              <span className="ml-auto text-right tabular-nums text-muted-foreground">
                −{d.points.toFixed(d.points < 10 ? 1 : 0).replace(".", ",")} pkt proc. ({num(d.sessions)} sesji)
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Breakdown({ stats }: { stats: VslStats }) {
  const [dim, setDim] = useState<Dimension>("sources");
  const def = DIMENSIONS.find((d) => d.id === dim)!;
  const { rows, rest } = withRemainder(stats[dim], stats);
  const name = (r: VslBreakdownRow) => {
    if (dim === "devices" && r.key) return r.key === "m" ? "Telefon / tablet" : "Komputer";
    return r.key || def.empty;
  };
  const row = (r: VslBreakdownRow, label: string, key: string) => (
    <tr key={key} className="border-t border-border/50">
      <td className="max-w-0 truncate py-1.5 pr-2" title={label}>{label}</td>
      <td className="py-1.5 text-right">{num(r.loads)}</td>
      <td className="py-1.5 text-right">{num(r.unmuted)}</td>
      <td className="py-1.5 text-right">{num(r.ctaClicked)}</td>
    </tr>
  );
  return (
    <div className="space-y-2">
      <Choice<Dimension>
        label="Podział"
        options={DIMENSIONS.map((d) => ({ value: d.id, label: d.label }))}
        value={dim}
        onChange={setDim}
      />
      <table className="w-full table-fixed text-xs tabular-nums">
        <thead>
          <tr className="text-muted-foreground">
            <th className="py-1 text-left font-normal">{def.label}</th>
            <th className="w-14 py-1 text-right font-normal">Załad.</th>
            <th className="w-16 py-1 text-right font-normal">Dźwięk</th>
            <th className="w-16 py-1 text-right font-normal">Klik CTA</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => row(r, name(r), `k:${r.key}`))}
          {rest && row(rest, "Pozostałe", "rest")}
        </tbody>
      </table>
    </div>
  );
}

function Report({ stats }: { stats: VslStats }) {
  const tiles = [
    { label: "Włączyło dźwięk", value: formatPercent(share(stats.unmuted, stats.loads)), hint: "z załadowań" },
    { label: "Średnio obejrzane", value: formatPercent(averageWatched(stats)), hint: "filmu, z dźwiękiem" },
    { label: "Klikalność CTA", value: formatPercent(share(stats.ctaClicked, stats.ctaShown)), hint: "z pokazań CTA" },
    { label: "Przeglądarki", value: num(stats.visitors), hint: "różne urządzenia" },
  ];
  return (
    <div className="space-y-4">
      {stats.unmuted < SMALL_SAMPLE && (
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
          Mało danych: sesji z dźwiękiem jest {num(stats.unmuted)}. Przy mniej niż {SMALL_SAMPLE} pojedyncze osoby mocno
          zmieniają procenty, więc nie wyciągaj jeszcze wniosków.
        </p>
      )}
      <dl className="grid grid-cols-2 gap-3">
        {tiles.map((t) => (
          <Card key={t.label} className="p-3">
            <dt className="text-xs text-muted-foreground">{t.label}</dt>
            <dd className="text-lg font-bold">{t.value}</dd>
            <dd className="text-[11px] text-muted-foreground">{t.hint}</dd>
          </Card>
        ))}
      </dl>
      <Card className="space-y-3 p-4">
        <h4 className="text-sm font-semibold">Lejek <span className="font-normal text-muted-foreground">(% załadowań)</span></h4>
        <Funnel stats={stats} />
      </Card>
      <Card className="space-y-3 p-4">
        <h4 className="text-sm font-semibold">Retencja <span className="font-normal text-muted-foreground">(% sesji z dźwiękiem)</span></h4>
        {stats.unmuted > 0 ? (
          <>
            <Retention stats={stats} />
            <Drops stats={stats} />
          </>
        ) : (
          <p className="text-xs text-muted-foreground">Nikt jeszcze nie oglądał z dźwiękiem w tym okresie.</p>
        )}
      </Card>
      <Card className="space-y-3 p-4">
        <h4 className="text-sm font-semibold">Skąd przychodzą widzowie</h4>
        <Breakdown stats={stats} />
      </Card>
      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer hover:text-foreground">Jak to liczymy</summary>
        <ul className="mt-2 list-disc space-y-1.5 pl-4">
          <li><b>Sesja</b> to jedno załadowanie playera. Odświeżenie strony tworzy nową sesję, więc jedna osoba może mieć ich kilka.</li>
          <li><b>Odtworzenia</b> obejmują też autostart bez dźwięku. <b>Z dźwiękiem</b> znaczy, że widz włączył dźwięk albo od razu oglądał z dźwiękiem.</li>
          <li><b>Obejrzane ponad 25/50/75%</b> liczymy w sesjach z dźwiękiem i tylko z naprawdę odtworzonych fragmentów, więc przewinięcie do przodu nic nie daje. <b>Obejrzane do końca</b> wymaga dotarcia do końca i obejrzenia co najmniej 90% filmu.</li>
          <li>Gdy widz wraca i wybiera „Kontynuuj”, nowa sesja zawiera tylko dalszą część filmu. Koniec zalicza się wtedy razem z poprzednią wizytą, dlatego może być wyższy niż 75%.</li>
          <li><b>Retencja</b> pokazuje, jaka część sesji z dźwiękiem obejrzała dany moment. Może chwilowo rosnąć, gdy widzowie przewijają. Podgląd bez dźwięku z autostartu się nie wlicza.</li>
          <li><b>CTA</b> liczymy we wszystkich sesjach, także bez dźwięku. Pokazuje się w ustawionej sekundzie, dlatego może mieć więcej sesji niż krok wyżej.</li>
          <li>Karty nad tą sekcją pochodzą ze starszego licznika i liczą inaczej, więc liczby nie muszą się zgadzać.</li>
          <li>Nie zapisujemy adresu IP ani danych przeglądarki. Blokady reklam i zamknięcie strony mogą zaniżać wyniki.</li>
        </ul>
      </details>
    </div>
  );
}

const VslAnalytics = ({ videoId }: { videoId: string }) => {
  const [days, setDays] = useState<number>(30);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ videoId: string; result: VslStatsResult } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let stale = false;
    setLoading(true);
    fetchVslStats(videoId, days).then((result) => {
      if (stale) return;
      setLoaded({ videoId, result });
      setLoading(false);
    });
    return () => {
      stale = true;
    };
  }, [videoId, days, attempt]);

  // Przy zmianie zakresu zostaje poprzedni widok (przygaszony), ale nigdy dane innego filmu.
  const result = loaded?.videoId === videoId ? loaded.result : null;
  const retry = (
    <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => setAttempt((a) => a + 1)}>
      <RefreshCw className="mr-2 h-3.5 w-3.5" aria-hidden="true" />
      Sprawdź ponownie
    </Button>
  );

  return (
    <section aria-label="Analityka VSL" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Analityka VSL</h3>
        {result?.status !== "needs_sql" && (
          <Choice<number>
            label="Zakres dni"
            options={RANGES.map((d) => ({ value: d, label: `${d} dni` }))}
            value={days}
            onChange={setDays}
          />
        )}
      </div>
      <div aria-busy={loading} className={loading && result ? "opacity-60" : undefined}>
        {!result && <p className="py-6 text-center text-sm text-muted-foreground">Ładowanie analityki VSL...</p>}
        {result?.status === "needs_sql" && (
          <Card className="space-y-3 p-4 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <Database className="h-4 w-4 shrink-0" aria-hidden="true" />
              Wymaga uruchomienia SQL
            </p>
            <p className="text-muted-foreground">
              Baza nie ma jeszcze tabel VSL. Wklej plik <code className="break-words text-xs">docs/vsl/sql/01-vsl.sql</code> w
              Supabase → SQL Editor i kliknij Run. Skrypt tylko dodaje nowe tabele, reszta aplikacji się nie zmieni.
            </p>
            {retry}
          </Card>
        )}
        {result?.status === "error" && (
          <Card className="space-y-3 p-4 text-sm" role="alert">
            <p className="font-medium">Nie udało się pobrać analityki VSL</p>
            <p className="text-muted-foreground">Sprawdź połączenie i czy nadal jesteś zalogowany, a potem spróbuj ponownie.</p>
            {retry}
          </Card>
        )}
        {result?.status === "ok" && result.stats.loads === 0 && (
          <Card className="space-y-2 p-4 text-sm">
            <p className="font-medium">Brak danych z ostatnich {days} dni</p>
            <p className="text-muted-foreground">
              Dane zaczną się zbierać, gdy w ustawieniach VSL tego filmu włączysz tryb VSL i analitykę, a na stronie
              podmienisz kod osadzenia na nowy. Wcześniejszych wyświetleń nie da się odtworzyć.
            </p>
            {retry}
          </Card>
        )}
        {result?.status === "ok" && result.stats.loads > 0 && <Report stats={result.stats} />}
      </div>
    </section>
  );
};

export default VslAnalytics;
