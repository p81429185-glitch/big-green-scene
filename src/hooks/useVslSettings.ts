import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { safeCtaUrl, safeRevealSelector } from "@/lib/embed/vslSnippet";
import { DEFAULT_VSL_SETTINGS, normalizeVslSettings, type VslSettings } from "@/lib/vsl/types";

// ── Czas mm:ss ──

/** Sekundy → „m:ss” (od godziny „g:mm:ss”). */
export function formatVslTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "";
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** „m:ss”, „mm:ss” albo „g:mm:ss” → sekundy; zły zapis → NaN. Sama liczba jest odrzucana, bo nie wiadomo, czy to minuty, czy sekundy. */
export function parseVslTime(text: string): number {
  const m = /^(?:(\d{1,2}):(?=\d{2}:))?(\d{1,3}):([0-5]\d)$/.exec(text.trim());
  if (!m) return NaN;
  const minutes = Number(m[2]);
  if (m[1] !== undefined && minutes > 59) return NaN;
  const total = Number(m[1] ?? 0) * 3600 + minutes * 60 + Number(m[3]);
  return total <= 86400 ? total : NaN;
}

// ── Walidacja ──

export type VslField = "autoplayText" | "ctaText" | "ctaUrl" | "ctaTime" | "revealSelector" | "revealTime";
export type VslErrors = Partial<Record<VslField, string>>;

const URL_HELP = "Wpisz pełny adres, np. https://mojastrona.pl/rozmowa";

function linkError(raw: string): string | null {
  const url = raw.trim();
  if (!url) return "Podaj link, do którego ma prowadzić przycisk.";
  if (/\s/.test(url)) return "Link nie może zawierać spacji.";
  // Generator pominąłby taki link bez słowa, więc przycisk nie pojawiłby się na stronie.
  if (!safeCtaUrl(url)) return `Nieprawidłowy link. ${URL_HELP}`;
  if (/^https?:\/\//i.test(url)) {
    try {
      const host = new URL(url).hostname;
      return host.includes(".") || host === "localhost" ? null : `Nieprawidłowy link. ${URL_HELP}`;
    } catch {
      return `Nieprawidłowy link. ${URL_HELP}`;
    }
  }
  if (/^mailto:/i.test(url)) return /^mailto:[^@]+@[^@]+$/i.test(url) ? null : "Nieprawidłowy adres e-mail. Przykład: mailto:kontakt@mojastrona.pl";
  if (/^tel:/i.test(url)) return /^tel:\+?[\d().-]{3,}$/i.test(url) ? null : "Nieprawidłowy numer. Przykład: tel:+48600100200";
  if (/^\/(?![/\\])/.test(url) || /^#[^#]+$/.test(url)) return null;
  if (/^[\w-]+(\.[\w-]+)+([/?#].*)?$/.test(url)) return `Brakuje początku adresu. Wpisz https://${url}`;
  return `Nieprawidłowy link. ${URL_HELP}`;
}

function selectorError(raw: string): string | null {
  const selector = raw.trim();
  if (!selector) return "Podaj, którą sekcję strony ukryć, np. #oferta";
  try {
    document.createDocumentFragment().querySelector(selector);
  } catch {
    return "Nieprawidłowy zapis. Użyj np. #oferta (id sekcji) albo .cennik (klasa).";
  }
  // Generator odrzuca znaki, które mogłyby zepsuć arkusz stylów strony.
  if (!safeRevealSelector(selector)) return "Ten zapis zawiera niedozwolone znaki. Użyj np. #oferta albo .cennik.";
  if (selector.split(",").some((part) => /^(\*|html|body|:root|head)$/i.test(part.trim()))) {
    return "To ukryłoby całą stronę razem z filmem. Wskaż jedną sekcję, np. #oferta";
  }
  return null;
}

function timeError(seconds: number, duration: number | null | undefined): string | null {
  if (!Number.isFinite(seconds)) return "Wpisz czas jako minuty:sekundy, np. 1:30";
  if (duration && Number.isFinite(duration) && seconds > Math.floor(duration)) {
    return `Film trwa ${formatVslTime(duration)}. Wpisz wcześniejszy moment.`;
  }
  return null;
}

/** Błędy blokujące zapis i kopiowanie. Sprawdzane są tylko włączone sekcje; przy wyłączonym VSL nic nie blokuje. */
export function validateVslSettings(s: VslSettings, duration?: number | null): VslErrors {
  const errors: VslErrors = {};
  if (!s.enabled) return errors;
  const add = (field: VslField, message: string | null) => {
    if (message) errors[field] = message;
  };
  if (s.autoplay.enabled) add("autoplayText", s.autoplay.text.trim() ? null : "Wpisz tekst, który zachęci do włączenia dźwięku.");
  if (s.cta.enabled) {
    add("ctaText", s.cta.text.trim() ? null : "Wpisz tekst przycisku.");
    add("ctaUrl", linkError(s.cta.url));
    add("ctaTime", timeError(s.cta.atSeconds, duration));
  }
  if (s.reveal.enabled) {
    add("revealSelector", selectorError(s.reveal.selector));
    add("revealTime", timeError(s.reveal.atSeconds, duration));
  }
  return errors;
}

// ── Baza i localStorage ──

type DbError = { code?: string; message?: string };
interface VslTable {
  select(columns: string): {
    eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: { settings: unknown } | null; error: DbError | null }> };
  };
  upsert(
    row: { video_id: string; settings: VslSettings; updated_at: string },
    options: { onConflict: string },
  ): PromiseLike<{ error: DbError | null }>;
}
/** Jedyne miejsce z rzutowaniem: tabeli nie ma w wygenerowanych typach Supabase. */
const vslTable = () => (supabase as unknown as { from(name: string): VslTable }).from("video_vsl_settings");

const isMissingTable = (error: DbError) => error.code === "42P01" || error.code === "PGRST205";
const localKey = (videoId: string) => `bgs-vsl-${videoId}`;

function readLocal(videoId: string): VslSettings | null {
  try {
    const raw = localStorage.getItem(localKey(videoId));
    return raw ? normalizeVslSettings(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Bez odpowiedzi po tym czasie uznajemy odczyt za nieudany, żeby nie blokować okna w nieskończoność. */
const LOAD_TIMEOUT_MS = 10_000;

interface Loaded {
  saved: VslSettings;
  draft: VslSettings;
  localOnly: boolean;
}

/** Rzuca wyjątek przy błędzie odczytu — „brak wiersza” to co innego niż „nie wiadomo, co jest zapisane”. */
async function loadSettings(videoId: string): Promise<Loaded> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Przekroczono czas odczytu")), LOAD_TIMEOUT_MS);
  });
  try {
    const { data, error } = await Promise.race([vslTable().select("settings").eq("video_id", videoId).maybeSingle(), timeout]);
    if (error && !isMissingTable(error)) throw error;
    if (data) {
      const saved = normalizeVslSettings(data.settings);
      return { saved, draft: saved, localOnly: false };
    }
    const local = readLocal(videoId);
    if (error) {
      const saved = local ?? DEFAULT_VSL_SETTINGS;
      return { saved, draft: saved, localOnly: true };
    }
    // Tabela już jest, a ustawienia zostały w przeglądarce z czasu, gdy jej nie było: czekają na „Zapisz”.
    return { saved: DEFAULT_VSL_SETTINGS, draft: local ?? DEFAULT_VSL_SETTINGS, localOnly: false };
  } finally {
    clearTimeout(timer);
  }
}

/** Zapisuje i zwraca, czy trafiło tylko do przeglądarki. Rzuca wyjątek, gdy zapis się nie udał. */
async function storeSettings(videoId: string, settings: VslSettings): Promise<{ localOnly: boolean }> {
  const { error } = await vslTable().upsert(
    { video_id: videoId, settings, updated_at: new Date().toISOString() },
    { onConflict: "video_id" },
  );
  if (error && !isMissingTable(error)) throw error;
  if (error) {
    localStorage.setItem(localKey(videoId), JSON.stringify(settings));
    return { localOnly: true };
  }
  try {
    // Kopia sprzed utworzenia tabeli jest już w bazie.
    localStorage.removeItem(localKey(videoId));
  } catch {
    // brak dostępu do localStorage — nie ma czego sprzątać
  }
  return { localOnly: false };
}

/** Ustawienia bez zbędnych spacji; niepoprawny czas (NaN) zastępuje ostatnio zapisany. */
function cleanSettings(draft: VslSettings, saved: VslSettings): VslSettings {
  const time = (value: number, fallback: number) => (Number.isFinite(value) ? value : fallback);
  return normalizeVslSettings({
    ...draft,
    autoplay: { ...draft.autoplay, text: draft.autoplay.text.trim() },
    cta: {
      ...draft.cta,
      text: draft.cta.text.trim(),
      url: draft.cta.url.trim(),
      atSeconds: time(draft.cta.atSeconds, saved.cta.atSeconds),
    },
    reveal: {
      ...draft.reveal,
      selector: draft.reveal.selector.trim(),
      atSeconds: time(draft.reveal.atSeconds, saved.reveal.atSeconds),
    },
  });
}

// ── Hook ──

type Status = "idle" | "loading" | "ready" | "error";

interface State extends Loaded {
  videoId: string | null;
  status: Status;
  saveError: boolean;
}

const emptyState = (videoId: string | null, status: Status): State => ({
  videoId,
  status,
  saved: DEFAULT_VSL_SETTINGS,
  draft: DEFAULT_VSL_SETTINGS,
  localOnly: false,
  saveError: false,
});

const isDirty = (s: State) => s.status === "ready" && s.draft !== s.saved && JSON.stringify(s.draft) !== JSON.stringify(s.saved);

export interface VslSettingsApi {
  /** `error` = nie wiadomo, co jest zapisane: edycja i zapis są zablokowane do udanego `reload`. */
  status: Status;
  /** Wersja robocza (to, co widać w formularzu). Niepoprawnie wpisany czas ma wartość NaN. */
  draft: VslSettings;
  /** Wersja robocza oczyszczona — dokładnie to trafia do kodu, podglądu i zapisu. */
  settings: VslSettings;
  saved: VslSettings;
  dirty: boolean;
  /** Brak tabeli w bazie — ustawienia żyją tylko w tej przeglądarce. */
  localOnly: boolean;
  saving: boolean;
  saveError: boolean;
  /** Zmienia jedną sekcję wersji roboczej. */
  update: <K extends keyof VslSettings>(key: K, value: VslSettings[K] extends object ? Partial<VslSettings[K]> : VslSettings[K]) => void;
  /** `false` = nie zapisano (wersja robocza zostaje). */
  save: () => Promise<boolean>;
  discard: () => void;
  reload: () => void;
  /** Czeka na trwające wczytywanie. `null` = odczyt się nie udał albo dotyczył już innego filmu. */
  whenLoaded: () => Promise<{ settings: VslSettings; dirty: boolean } | null>;
}

/** Ustawienia VSL jednego filmu. `active` = okno jest otwarte (dopiero wtedy czytamy bazę). */
export function useVslSettings(videoId: string | undefined, active = true): VslSettingsApi {
  const [state, setRenderState] = useState<State>(() => emptyState(null, "idle"));
  const [pendingSaves, setPendingSaves] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const stateRef = useRef(state);
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const loading = useRef<Promise<unknown>>(Promise.resolve());

  const setState = useCallback((next: State) => {
    stateRef.current = next;
    setRenderState(next);
  }, []);

  useEffect(() => {
    if (!videoId || !active) return;
    // Ponowne otwarcie okna nie kasuje niezapisanych zmian.
    if (stateRef.current.videoId === videoId && isDirty(stateRef.current)) return;
    let stale = false;
    setState(emptyState(videoId, "loading"));
    loading.current = (async () => {
      try {
        // Trwający zapis musi się skończyć, inaczej odczyt zwróciłby stan sprzed niego.
        await saveQueue.current;
        if (stale) return;
        const loaded = await loadSettings(videoId);
        if (!stale) setState({ videoId, status: "ready", saveError: false, ...loaded });
      } catch (e) {
        if (stale) return;
        console.error("Nie udało się wczytać ustawień VSL", e);
        setState(emptyState(videoId, "error"));
      }
    })();
    return () => {
      stale = true;
    };
  }, [videoId, active, reloadKey, setState]);

  const update = useCallback<VslSettingsApi["update"]>(
    (key, value) => {
      const current = stateRef.current;
      if (current.status !== "ready" || current.videoId !== videoId) return;
      const next = typeof value === "object" ? { ...(current.draft[key] as object), ...value } : value;
      setState({ ...current, draft: { ...current.draft, [key]: next } });
    },
    [setState, videoId],
  );

  const save = useCallback(async (): Promise<boolean> => {
    const start = stateRef.current;
    if (!videoId || start.videoId !== videoId || start.status !== "ready") return false;
    const settings = cleanSettings(start.draft, start.saved);
    setPendingSaves((n) => n + 1);
    // Zapisy idą po kolei: starszy nie może nadpisać nowszego.
    const job = saveQueue.current.then(() => storeSettings(videoId, settings));
    saveQueue.current = job.catch(() => {});
    try {
      const { localOnly } = await job;
      const now = stateRef.current;
      if (now.videoId === videoId && now.status === "ready") {
        // Zmiany wprowadzone już po kliknięciu „Zapisz” zostają jako robocze.
        setState({ ...now, saved: settings, draft: now.draft === start.draft ? settings : now.draft, localOnly, saveError: false });
      }
      return true;
    } catch (e) {
      console.error("Nie udało się zapisać ustawień VSL", e);
      const now = stateRef.current;
      if (now.videoId === videoId && now.status === "ready") setState({ ...now, saveError: true });
      return false;
    } finally {
      setPendingSaves((n) => n - 1);
    }
  }, [setState, videoId]);

  const discard = useCallback(() => {
    const current = stateRef.current;
    if (current.status === "ready") setState({ ...current, draft: current.saved, saveError: false });
  }, [setState]);

  const reload = useCallback(() => setReloadKey((n) => n + 1), []);

  const whenLoaded = useCallback<VslSettingsApi["whenLoaded"]>(async () => {
    await loading.current;
    const now = stateRef.current;
    if (now.status !== "ready" || now.videoId !== videoId) return null;
    return { settings: cleanSettings(now.draft, now.saved), dirty: isDirty(now) };
  }, [videoId]);

  // Tuż po zmianie filmu stan należy jeszcze do poprzedniego — nie pokazujemy go nawet na jedną klatkę.
  const view = useMemo(
    () => (state.videoId === (videoId ?? null) ? state : emptyState(videoId ?? null, videoId && active ? "loading" : "idle")),
    [state, videoId, active],
  );
  const dirty = isDirty(view);
  const settings = useMemo(() => cleanSettings(view.draft, view.saved), [view.draft, view.saved]);

  // Zamknięcie karty z niezapisanymi zmianami — przeglądarka zapyta o potwierdzenie.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return {
    status: view.status,
    draft: view.draft,
    settings,
    saved: view.saved,
    dirty,
    localOnly: view.localOnly,
    saving: pendingSaves > 0,
    saveError: view.saveError,
    update,
    save,
    discard,
    reload,
    whenLoaded,
  };
}
