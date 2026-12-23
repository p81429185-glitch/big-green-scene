import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, cleanup } from "@testing-library/react";

type Result = { data?: unknown; error: { code?: string; message?: string } | null };
const db = vi.hoisted(() => ({
  read: (_id: string): Promise<unknown> => Promise.resolve({ data: null, error: null }),
  write: (_row: { video_id: string; settings: unknown }): Promise<unknown> => Promise.resolve({ error: null }),
  writes: [] as { video_id: string; settings: { enabled: boolean; cta: { url: string; atSeconds: number } } }[],
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: (_c: string, id: string) => ({ maybeSingle: () => db.read(id) }) }),
      upsert: (row: (typeof db.writes)[number]) => {
        db.writes.push(row);
        return db.write(row);
      },
    }),
  },
}));

import { formatVslTime, parseVslTime, useVslSettings, validateVslSettings } from "@/hooks/useVslSettings";
import { DEFAULT_VSL_SETTINGS, normalizeVslSettings } from "@/lib/vsl/types";

const reads = (result: Result) => (db.read = () => Promise.resolve(result));
const stored = (id: string) => JSON.parse(localStorage.getItem(`bgs-vsl-${id}`) || "null");
const MISSING = { code: "PGRST205", message: "Could not find the table" };

async function ready(id = "film-a") {
  const hook = renderHook(({ videoId }) => useVslSettings(videoId), { initialProps: { videoId: id } });
  await waitFor(() => expect(hook.result.current.status).not.toBe("loading"));
  return hook;
}

beforeEach(() => {
  localStorage.clear();
  db.writes = [];
  reads({ data: null, error: null });
  db.write = () => Promise.resolve({ error: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useVslSettings", () => {
  it("brak wiersza = ustawienia domyślne, bez niezapisanych zmian; zapis idzie do bazy", async () => {
    const { result } = await ready();
    expect(result.current).toMatchObject({ status: "ready", draft: DEFAULT_VSL_SETTINGS, dirty: false, localOnly: false });
    act(() => result.current.update("enabled", true));
    act(() => result.current.update("cta", { url: "  https://a.pl  " }));
    expect(result.current.dirty).toBe(true);
    await act(async () => expect(await result.current.save()).toBe(true));
    expect(db.writes).toHaveLength(1);
    expect(db.writes[0]).toMatchObject({ video_id: "film-a", settings: { enabled: true, cta: { url: "https://a.pl" } } });
    expect(result.current.dirty).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it.each(["42P01", "PGRST205"])("brak tabeli (%s): zapis i odczyt z localStorage, flaga localOnly", async (code) => {
    reads({ data: null, error: { code } });
    db.write = () => Promise.resolve({ error: { code } });
    const first = await ready();
    expect(first.result.current).toMatchObject({ status: "ready", localOnly: true });
    act(() => first.result.current.update("enabled", true));
    await act(async () => expect(await first.result.current.save()).toBe(true));
    expect(stored("film-a").enabled).toBe(true);
    expect(first.result.current).toMatchObject({ localOnly: true, dirty: false });
    first.unmount();
    const second = await ready();
    expect(second.result.current.saved.enabled).toBe(true);
  });

  it("po utworzeniu tabeli ustawienia z przeglądarki czekają na zapis, a po nim kopia lokalna znika", async () => {
    localStorage.setItem("bgs-vsl-film-a", JSON.stringify({ enabled: true }));
    const { result } = await ready();
    expect(result.current).toMatchObject({ localOnly: false, dirty: true });
    expect(result.current.draft.enabled).toBe(true);
    await act(async () => expect(await result.current.save()).toBe(true));
    expect(db.writes[0].settings.enabled).toBe(true);
    expect(stored("film-a")).toBeNull();
  });

  it("błąd odczytu blokuje edycję i zapis, a ponowne wczytanie przywraca zapisane ustawienia", async () => {
    reads({ data: null, error: { code: "", message: "Failed to fetch" } });
    const { result } = await ready();
    expect(result.current.status).toBe("error");
    act(() => result.current.update("enabled", true));
    await act(async () => expect(await result.current.save()).toBe(false));
    expect(db.writes).toHaveLength(0);
    expect(localStorage.length).toBe(0);

    reads({ data: { settings: { enabled: true, cta: { url: "https://zapisany.pl" } } }, error: null });
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.saved.cta.url).toBe("https://zapisany.pl");
  });

  it("błąd zapisu: widoczna flaga, wersja robocza zostaje, nic nie trafia do localStorage", async () => {
    const { result } = await ready();
    act(() => result.current.update("cta", { text: "Kup teraz" }));
    db.write = () => Promise.resolve({ error: { code: "42501", message: "row-level security" } });
    await act(async () => expect(await result.current.save()).toBe(false));
    expect(result.current).toMatchObject({ saveError: true, dirty: true, saving: false });
    expect(result.current.draft.cta.text).toBe("Kup teraz");
    expect(localStorage.length).toBe(0);
  });

  it("spóźniona odpowiedź dla poprzedniego filmu nie nadpisuje bieżącego", async () => {
    const resolvers: Record<string, (r: Result) => void> = {};
    db.read = (id) => new Promise((resolve) => (resolvers[id] = resolve));
    const { result, rerender } = renderHook(({ videoId }) => useVslSettings(videoId), { initialProps: { videoId: "film-a" } });
    await waitFor(() => expect(resolvers["film-a"]).toBeDefined());
    rerender({ videoId: "film-b" });
    await waitFor(() => expect(resolvers["film-b"]).toBeDefined());
    await act(async () => resolvers["film-b"]({ data: { settings: { cta: { text: "B" } } }, error: null }));
    await act(async () => resolvers["film-a"]({ data: { settings: { cta: { text: "A" } } }, error: null }));
    expect(result.current.draft.cta.text).toBe("B");
  });

  it("po zmianie filmu od razu nie widać ustawień poprzedniego, a jego spóźniony zapis nie rusza bieżącego", async () => {
    const { result, rerender } = await ready();
    act(() => result.current.update("cta", { text: "A" }));
    let finish: (r: Result) => void = () => {};
    db.write = () => new Promise((resolve) => (finish = resolve));
    let saved: Promise<boolean>;
    act(() => {
      saved = result.current.save();
    });
    await waitFor(() => expect(db.writes).toHaveLength(1));
    rerender({ videoId: "film-b" });
    expect(result.current).toMatchObject({ status: "loading", dirty: false });
    expect(result.current.draft.cta.text).toBe(DEFAULT_VSL_SETTINGS.cta.text);
    await act(async () => {
      finish({ error: null });
      await saved;
    });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(db.writes[0].video_id).toBe("film-a");
    expect(result.current.saved.cta.text).toBe(DEFAULT_VSL_SETTINGS.cta.text);
  });

  it("zmiany zrobione w trakcie zapisu zostają jako robocze", async () => {
    const { result } = await ready();
    act(() => result.current.update("cta", { text: "Pierwszy" }));
    await act(async () => {
      const saving = result.current.save();
      result.current.update("cta", { text: "Drugi" });
      await saving;
    });
    expect(result.current.saved.cta.text).toBe("Pierwszy");
    expect(result.current.draft.cta.text).toBe("Drugi");
    expect(result.current.dirty).toBe(true);
  });

  it("zamknięcie i ponowne otwarcie okna nie kasuje niezapisanych zmian", async () => {
    const { result, rerender } = renderHook(({ active }) => useVslSettings("film-a", active), { initialProps: { active: true } });
    await waitFor(() => expect(result.current.status).toBe("ready"));
    act(() => result.current.update("cta", { text: "Robocze" }));
    rerender({ active: false });
    rerender({ active: true });
    expect(result.current).toMatchObject({ status: "ready", dirty: true });
    expect(result.current.draft.cta.text).toBe("Robocze");
  });
});

describe("czas i walidacja", () => {
  it("mm:ss w obie strony, zły zapis = NaN", () => {
    expect(["0:05", "1:30", "12:00", "90:00", "1:02:03"].map(parseVslTime)).toEqual([5, 90, 720, 5400, 3723]);
    for (const bad of ["", "90", "1:75", "1:3", "a:bc", "-1:00", "1:60:00", "1:30s"]) expect(parseVslTime(bad)).toBeNaN();
    expect([5, 90, 3723].map(formatVslTime)).toEqual(["0:05", "1:30", "1:02:03"]);
  });

  const withCta = (url: string, atSeconds = 60) =>
    normalizeVslSettings({ enabled: true, cta: { enabled: true, url, atSeconds } });

  it.each(["https://a.pl/x?y=1", "http://a.pl", "mailto:jan@a.pl", "tel:+48600100200", "/kontakt", "/", "#formularz"])("dozwolony link: %s", (url) => {
    expect(validateVslSettings(withCta(url))).toEqual({});
  });
  it.each(["", "a.pl", "//a.pl", "/\\a.pl", "#", "javascript:alert(1)", "data:text/html,x", "https://", "https://a b.pl", "mailto:", "tel:"])(
    "odrzucony link: „%s”",
    (url) => {
      expect(validateVslSettings(withCta(url)).ctaUrl).toBeTruthy();
    },
  );

  it("czas dłuższy niż film to błąd tylko przy znanej długości", () => {
    expect(validateVslSettings(withCta("#a", 100), 99.5).ctaTime).toContain("1:39");
    expect(validateVslSettings(withCta("#a", 99), 99.5)).toEqual({});
    expect(validateVslSettings(withCta("#a", 100), null)).toEqual({});
  });

  it("selektor: błędny zapis i ukrycie całej strony są blokowane", () => {
    const reveal = (selector: string) => validateVslSettings(normalizeVslSettings({ enabled: true, reveal: { enabled: true, selector } })).revealSelector;
    expect(reveal("#oferta, .cennik")).toBeUndefined();
    for (const bad of ["", "##x", "body", ".a, html", ".md\\:x"]) expect(reveal(bad)).toBeTruthy();
  });

  it("wyłączony VSL niczego nie blokuje", () => {
    expect(validateVslSettings({ ...withCta("zły"), enabled: false })).toEqual({});
  });
});
