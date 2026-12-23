/** Dialog „Osadź media" + tryb VSL: kod, podgląd, zapis przy kopiowaniu. */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react";

const h = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
  row: null as unknown,
  readError: null as unknown,
  writeError: null as unknown,
  log: [] as string[],
  writes: [] as { settings: { enabled: boolean; cta: { text: string } } }[],
  /** Opcje przekazane do generatora. */
  options: [] as Record<string, unknown>[],
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: () => Promise.resolve(table === "video_vsl_settings" ? { data: h.row, error: h.readError } : { data: null, error: null }),
        }),
      }),
      upsert: (row: (typeof h.writes)[number]) => {
        h.log.push(`zapis ${table}`);
        h.writes.push(row);
        return Promise.resolve({ error: h.writeError });
      },
    }),
  },
}));
vi.mock("@/hooks/useBrandSettings", () => {
  const settings = {
    logo_url: "",
    player_color: "#16a34a",
    icon_color: "#ffffff",
    progress_color: "#ffffff",
    play_bg_color: "rgba(22,163,74,0.8)",
    skip_bg_color: "rgba(0,0,0,0.45)",
    font_family: "Inter",
  };
  return { useBrandSettings: () => ({ settings }) };
});
vi.mock("@/lib/embed/generatePlayerCode", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/embed/generatePlayerCode")>();
  return {
    ...real,
    generatePlayerCode: (options: Parameters<typeof real.generatePlayerCode>[0]) => {
      h.options.push(options as unknown as Record<string, unknown>);
      return real.generatePlayerCode(options);
    },
  };
});

import EmbedDialog from "@/components/dashboard/EmbedDialog";

const base = {
  open: true,
  onOpenChange: vi.fn(),
  videoUrl: "https://example.supabase.co/storage/v1/object/public/videos/user-1/video.mp4",
  videoId: "11111111-2222-3333-4444-555555555555",
  thumbnailUrl: null,
  storage_path: "user-1/video.mp4",
  mux_playback_id: "DS00Spx1CV902MCtPj5WknGlR102V5HFkDe",
  mux_status: "ready",
  aspect_ratio: "16:9",
  initialSection: "vsl" as const,
};
const VSL_ON = { settings: { enabled: true, cta: { enabled: true, url: "https://a.pl", text: "Zapisz mnie" } } };
const srcDoc = () => screen.getByTitle("Podgląd embed").getAttribute("srcdoc") || "";
const shownCode = () => {
  if (!document.querySelector("code.select-all")) fireEvent.click(screen.getByRole("button", { name: /Pokaż kod/ }));
  return document.querySelector("code.select-all")?.textContent || "";
};
const copyButton = () => screen.getByRole("button", { name: "Kopiuj kod" });
const writeText = vi.fn((_text: string) => Promise.resolve());

async function open(props: Partial<React.ComponentProps<typeof EmbedDialog>> = {}) {
  const view = render(<EmbedDialog {...base} {...props} />);
  await waitFor(() => expect(screen.queryByText(/Wczytywanie ustawień VSL/)).toBeNull());
  await act(async () => {});
  return view;
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(h, { row: null, readError: null, writeError: null, writes: [], options: [], log: [] });
  Object.values(h.toast).forEach((fn) => fn.mockClear());
  base.onOpenChange.mockClear();
  writeText.mockClear();
  writeText.mockImplementation((_text: string) => {
    h.log.push("schowek");
    return Promise.resolve();
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EmbedDialog — VSL wyłączony", () => {
  it("generator nie dostaje żadnego pola VSL, a podgląd i kopiowany kod to ten sam tekst co dotąd", async () => {
    h.row = { settings: { ...VSL_ON.settings, enabled: false } };
    await open();
    expect(h.options.length).toBeGreaterThan(0);
    for (const options of h.options) {
      expect("vsl" in options).toBe(false);
      expect("vslPreview" in options).toBe(false);
    }
    const code = shownCode();
    fireEvent.click(copyButton());
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(code));
    fireEvent.click(screen.getByRole("button", { name: /Podgląd/ }));
    expect(srcDoc()).toContain(code);
    expect(h.writes).toHaveLength(0);
    expect(h.toast.success).toHaveBeenCalledWith("Kod skopiowany do schowka");
  });
});

describe("EmbedDialog — VSL włączony", () => {
  it("kod dostaje zapisane ustawienia, a podgląd dodatkowo tryb podglądu", async () => {
    h.row = VSL_ON;
    await open();
    const withVsl = h.options.filter((o) => "vsl" in o);
    expect(withVsl.some((o) => !("vslPreview" in o))).toBe(true);
    expect(withVsl.some((o) => o.vslPreview === true)).toBe(true);
    expect(withVsl[0].vsl).toMatchObject({ enabled: true, cta: { text: "Zapisz mnie", url: "https://a.pl" } });
    expect(shownCode()).toContain("Zapisz mnie");
  });

  it("podgląd reaguje na zmianę wersji roboczej bez zapisu", async () => {
    h.row = VSL_ON;
    await open();
    fireEvent.change(screen.getByLabelText("Tekst przycisku"), { target: { value: "Kup online" } });
    await waitFor(() => expect(srcDoc()).toContain("Kup online"));
    expect(h.writes).toHaveLength(0);
  });

  it("kopiowanie z niezapisanymi zmianami najpierw je zapisuje", async () => {
    h.row = VSL_ON;
    await open();
    fireEvent.change(screen.getByLabelText("Tekst przycisku"), { target: { value: "Kup online" } });
    fireEvent.click(copyButton());
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
    expect(h.log).toEqual(["zapis video_vsl_settings", "schowek"]);
    expect(h.writes[0].settings.cta.text).toBe("Kup online");
    expect(writeText.mock.calls[0][0]).toContain("Kup online");
    expect(screen.queryByText("Niezapisane zmiany")).toBeNull();
  });

  it("nieudany zapis: nic nie trafia do schowka", async () => {
    h.row = VSL_ON;
    h.writeError = { code: "42501" };
    await open();
    fireEvent.change(screen.getByLabelText("Tekst przycisku"), { target: { value: "Kup online" } });
    fireEvent.click(copyButton());
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith(expect.stringContaining("ustawień VSL")));
    expect(writeText).not.toHaveBeenCalled();
  });

  it("schowek dostaje obietnicę jeszcze w kliknięciu (Safari), a tekst dopiero po zapisie", async () => {
    h.row = VSL_ON;
    const write = vi.fn(async (items: { data: Record<string, Promise<Blob>> }[]) => {
      await items[0].data["text/plain"];
      h.log.push("schowek");
    });
    vi.stubGlobal("ClipboardItem", class { constructor(public data: Record<string, Promise<Blob>>) {} });
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText } });
    await open();
    fireEvent.change(screen.getByLabelText("Tekst przycisku"), { target: { value: "Kup online" } });
    fireEvent.click(copyButton());
    expect(write).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(h.log).toEqual(["zapis video_vsl_settings", "schowek"]));
    expect(writeText).not.toHaveBeenCalled();
  });

  it("błędne ustawienia blokują kopiowanie z komunikatem i otwierają sekcję", async () => {
    h.row = VSL_ON;
    await open({ initialSection: null });
    expect(screen.queryByLabelText("Link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /VSL \(film sprzedażowy\)/ }));
    fireEvent.change(screen.getByLabelText("Link"), { target: { value: "javascript:alert(1)" } });
    fireEvent.click(screen.getByRole("button", { name: /VSL \(film sprzedażowy\)/ }));
    fireEvent.click(copyButton());
    expect(h.toast.error).toHaveBeenCalledWith(expect.stringContaining("popraw ustawienia VSL"), expect.objectContaining({ description: expect.stringContaining("link") }));
    expect(writeText).not.toHaveBeenCalled();
    expect(h.writes).toHaveLength(0);
    expect(screen.getByLabelText("Link")).toBeInTheDocument();
  });

  it("wyłączenie VSL bez zapisu: kopiowanie zapisuje wyłączenie i daje zwykły kod", async () => {
    h.row = VSL_ON;
    await open();
    fireEvent.click(screen.getByRole("switch", { name: "Tryb VSL" }));
    fireEvent.click(copyButton());
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(h.writes[0].settings.enabled).toBe(false);
    expect("vsl" in h.options[h.options.length - 1]).toBe(false);
  });

  it("zamknięcie okna z niezapisanymi zmianami przypomina o zapisie", async () => {
    h.row = VSL_ON;
    await open();
    fireEvent.change(screen.getByLabelText("Tekst przycisku"), { target: { value: "Kup online" } });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(h.toast.info).toHaveBeenCalled();
    expect(base.onOpenChange).toHaveBeenCalledWith(false);
  });
});

it("kliknięcie „Kopiuj kod” przed wczytaniem ustawień czeka na nie i kopiuje kod z VSL", async () => {
  h.row = VSL_ON;
  render(<EmbedDialog {...base} />);
  fireEvent.click(copyButton());
  await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith("Kod z trybem VSL skopiowany do schowka", expect.anything()));
  expect(writeText).toHaveBeenCalledTimes(1);
  expect(writeText.mock.calls[0][0]).toContain("Zapisz mnie");
});

it("błąd odczytu ustawień VSL: kopiowanie działa, ale ostrzega, że kod jest bez VSL", async () => {
  h.readError = { code: "500" };
  await open();
  fireEvent.click(copyButton());
  await waitFor(() => expect(h.toast.warning).toHaveBeenCalled());
  expect(writeText).toHaveBeenCalled();
});
