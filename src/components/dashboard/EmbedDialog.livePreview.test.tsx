/**
 * Dialog „Osadź media": kolory brandingu zmieniają podgląd na żywo.
 * Zmiana samego koloru nie przeładowuje ramki podglądu — dialog wysyła do niej nowe wartości zmiennych `--bgs-*`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createElement } from "react";
import { render, screen, fireEvent, waitFor, cleanup, within, act } from "@testing-library/react";

const h = vi.hoisted(() => ({ toast: { success: vi.fn(), error: vi.fn() } }));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from() {
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: () => Promise.resolve({ data: null, error: null }),
      };
      return b;
    },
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
vi.mock("sonner", () => ({ toast: h.toast }));

import EmbedDialog from "@/components/dashboard/EmbedDialog";

const props = {
  open: true,
  onOpenChange: () => {},
  videoUrl: "https://example.supabase.co/storage/v1/object/public/videos/user-1/video.mp4",
  videoId: "11111111-2222-3333-4444-555555555555",
  thumbnailUrl: null,
  transcription: null,
  storage_path: "user-1/video.mp4",
  mux_playback_id: "DS00Spx1CV902MCtPj5WknGlR102V5HFkDe",
  mux_status: "ready",
  audio_track_path: null,
  aspect_ratio: "16:9",
};

const frame = () => screen.getByTitle("Podgląd embed") as HTMLIFrameElement;
const srcDoc = () => frame().getAttribute("srcdoc") || "";
const shownCode = () => {
  if (!document.querySelector("code")) fireEvent.click(screen.getByRole("button", { name: /Pokaż kod/ }));
  return (document.querySelector("code") as HTMLElement).textContent || "";
};

/** Wiadomości z kolorami wysłane do ramki podglądu (przechwycone na jej oknie). */
let sent: Array<Record<string, string>> = [];
const lastSent = () => sent[sent.length - 1];

/** Przechwytuje wiadomości wysyłane do bieżącego okna ramki (po przeładowaniu ramka może mieć nowe okno). */
function watchFrame() {
  const win = frame().contentWindow as Window & { __watched?: boolean };
  if (win.__watched) return;
  win.__watched = true;
  win.postMessage = ((message: { type?: string; vars?: Record<string, string> } | null) => {
    if (message?.type === "bgs-preview-vars") sent.push({ ...message.vars });
  }) as typeof win.postMessage;
}

/** Ramka zgłasza gotowość tak, jak robi to skrypt strony podglądu w przeglądarce. */
function frameReady(source?: unknown) {
  watchFrame();
  act(() => {
    window.dispatchEvent(
      new MessageEvent("message", { data: { type: "bgs-preview-ready" }, source: (source ?? frame().contentWindow) as Window }),
    );
  });
}

function renderDialog() {
  const view = render(createElement(EmbedDialog, props));
  watchFrame();
  return view;
}

function openPicker(label: string) {
  if (!screen.queryByRole("button", { name: `Zmień kolor: ${label}` })) fireEvent.click(screen.getByText("Branding"));
  fireEvent.click(screen.getByRole("button", { name: `Zmień kolor: ${label}` }));
  // Okienko próbnika (dialog „Osadź media" też ma rolę dialog).
  return screen.getByRole("dialog", { name: `Wybór koloru: ${label}` });
}
const hexInput = (popover: HTMLElement) => within(popover).getByLabelText(/kod koloru \(hex\)/) as HTMLInputElement;
const typeHex = (popover: HTMLElement, value: string) => fireEvent.change(hexInput(popover), { target: { value } });
const closePicker = async (popover: HTMLElement) => {
  fireEvent.click(within(popover).getByRole("button", { name: "Gotowe" }));
  await waitFor(() => expect(screen.queryByRole("dialog", { name: /Wybór koloru/ })).toBeNull());
};

beforeEach(() => {
  sent = [];
  h.toast.success.mockClear();
  h.toast.error.mockClear();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EmbedDialog — kolory na żywo w podglądzie", () => {
  it("zmiana koloru nie przeładowuje ramki: srcdoc zostaje, ramka dostaje nowe zmienne --bgs-* przy każdej zmianie", async () => {
    renderDialog();
    frameReady();
    // Po zgłoszeniu gotowości ramka dostaje bieżące kolory.
    expect(lastSent()).toMatchObject({ "--bgs-bar": "#16a34a", "--bgs-pb": "rgba(22,163,74,0.8)" });
    const before = srcDoc();
    const popover = openPicker("Pasek kontrolny");

    sent = [];
    for (const value of ["#aa0000", "#cc0000", "#ff0000"]) {
      typeHex(popover, value);
      expect(lastSent()["--bgs-bar"]).toBe(value);
      expect(srcDoc()).toBe(before);
    }
    expect(sent).toHaveLength(3);
    // Tło play idzie za kolorem paska; pozostałe zmienne zostają.
    expect(lastSent()).toEqual({
      "--bgs-bar": "#ff0000",
      "--bgs-ic": "#ffffff",
      "--bgs-pg": "#ffffff",
      "--bgs-pb": "rgba(255,0,0,0.8)",
      "--bgs-sb": "rgba(0,0,0,0.45)",
      "--bgs-ni": "#ffffff",
      "--bgs-np": "#ffffff",
    });

    // Także po czasie dawnego opóźnienia podglądu ramka nie jest przeładowywana.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 400));
    });
    expect(srcDoc()).toBe(before);
    // Kod do skopiowania ma nowy kolor od razu.
    expect(shownCode()).toContain("--bgs-bar:#ff0000");
    expect(shownCode()).toContain("--bgs-pb:rgba(255,0,0,0.8)");
  });

  it("miniatura w okienku próbnika pokazuje wybierane kolory", () => {
    renderDialog();
    frameReady();
    const popover = openPicker("Postęp");
    typeHex(popover, "#ff8800");
    const progress = popover.querySelector('[data-brand-part="progress"]') as HTMLElement;
    expect(progress.style.background).toBe("rgb(255, 136, 0)");
  });

  it("przeładowanie z innego powodu (zmiana rozmiaru) startuje już w bieżących kolorach", async () => {
    renderDialog();
    frameReady();
    const popover = openPicker("Pasek kontrolny");
    typeHex(popover, "#ff0000");
    expect(srcDoc()).toContain("--bgs-bar:#16a34a");
    await closePicker(popover);
    fireEvent.click(screen.getByLabelText("Stały rozmiar"));
    await waitFor(() => expect(srcDoc()).toContain("width:640px"));
    expect(srcDoc()).toContain("--bgs-bar:#ff0000");
    expect(srcDoc()).not.toContain("--bgs-bar:#16a34a");
  });

  it("po przeładowaniu ramka zgłasza się od nowa i dostaje kolory; zmiana koloru w trakcie ładowania trafia do dokumentu", async () => {
    renderDialog();
    frameReady();
    fireEvent.click(screen.getByLabelText("Stały rozmiar"));
    await waitFor(() => expect(srcDoc()).toContain("width:640px"));
    // Nowy dokument jeszcze się nie zgłosił: kolor trafia do kodu ramki (nie w próżnię).
    const popover = openPicker("Ikony");
    sent = [];
    typeHex(popover, "#00ffff");
    expect(sent).toHaveLength(0);
    expect(srcDoc()).toContain("--bgs-ic:#00ffff");
    // Po zgłoszeniu gotowości dalsze zmiany idą już wiadomością, bez ruszania srcdoc.
    frameReady();
    expect(lastSent()["--bgs-ic"]).toBe("#00ffff");
    const loaded = srcDoc();
    typeHex(popover, "#ff00ff");
    expect(lastSent()["--bgs-ic"]).toBe("#ff00ff");
    expect(srcDoc()).toBe(loaded);
  });

  it("kolory zmienione w widoku kodu są w podglądzie od razu po powrocie", () => {
    renderDialog();
    frameReady();
    const popover = openPicker("Pasek kontrolny");
    fireEvent.click(screen.getByRole("button", { name: /Pokaż kod/ }));
    typeHex(popover, "#123456");
    expect((document.querySelector("code") as HTMLElement).textContent).toContain("--bgs-bar:#123456");
    fireEvent.click(screen.getByRole("button", { name: /Podgląd/ }));
    expect(srcDoc()).toContain("--bgs-bar:#123456");
  });

  it("zgłoszenie gotowości z obcego okna jest ignorowane", () => {
    renderDialog();
    sent = [];
    frameReady(window);
    expect(sent).toHaveLength(0);
  });

  it("„Tło play” i „Tło skip” pokazują własny kolor (nie kolor paska ani zawsze czerń) i zachowują przezroczystość", async () => {
    renderDialog();
    frameReady();
    let popover = openPicker("Tło skip");
    expect(hexInput(popover).value).toBe("#000000");
    typeHex(popover, "#ff00ff");
    expect(lastSent()["--bgs-sb"]).toBe("rgba(255,0,255,0.45)");
    expect(screen.getByRole("button", { name: "Zmień kolor: Tło skip" }).textContent).toBe("#ff00ff");
    await closePicker(popover);

    popover = openPicker("Tło play");
    expect(hexInput(popover).value).toBe("#16a34a");
    typeHex(popover, "#0000ff");
    expect(lastSent()).toMatchObject({ "--bgs-pb": "rgba(0,0,255,0.8)", "--bgs-bar": "#16a34a" });
    await closePicker(popover);
    // Po ponownym otwarciu próbnik pokazuje kolor tła play, nie kolor paska.
    popover = openPicker("Tło play");
    expect(hexInput(popover).value).toBe("#0000ff");
  });

  it("„Przywróć” w próbniku cofa kolor do stanu sprzed otwarcia — także w podglądzie", () => {
    renderDialog();
    frameReady();
    const popover = openPicker("Pasek kontrolny");
    typeHex(popover, "#ff0000");
    fireEvent.click(within(popover).getByRole("button", { name: "Przywróć" }));
    expect(lastSent()["--bgs-bar"]).toBe("#16a34a");
    expect(shownCode()).toContain("--bgs-bar:#16a34a");
  });
});

describe("EmbedDialog — skrypt strony podglądu", () => {
  /** Uruchamia skrypt mostka z atrapami `parent`, `addEventListener` i dokumentem z jednym playerem. */
  function runBridge() {
    renderDialog();
    const doc = srcDoc();
    const head = doc.slice(0, doc.indexOf("</head>"));
    const js = /<script>([\s\S]*?)<\/script>/.exec(head)![1];
    const page = document.implementation.createHTMLDocument("podgląd");
    page.body.innerHTML = `<div class="bgs-player" style="--bgs-bar:#16a34a;--bgs-ic:#ffffff"></div>`;
    const player = page.querySelector(".bgs-player") as HTMLElement;
    const parent = { postMessage: vi.fn() };
    type Message = { source: unknown; data: unknown };
    let onMessage: (e: Message) => void = () => {};
    new Function("parent", "addEventListener", "document", js)(
      parent,
      (_type: string, fn: (e: Message) => void) => (onMessage = fn),
      page,
    );
    return { parent, player, send: (source: unknown, data: unknown) => onMessage({ source, data }) };
  }

  it("zgłasza gotowość rodzicowi i ustawia zmienne --bgs-* na playerze bez przeładowania", () => {
    const { parent, player, send } = runBridge();
    expect(parent.postMessage).toHaveBeenCalledWith({ type: "bgs-preview-ready" }, "*");
    send(parent, { type: "bgs-preview-vars", vars: { "--bgs-bar": "#ff0000", "--bgs-pb": "rgba(255,0,0,0.8)" } });
    expect(player.style.getPropertyValue("--bgs-bar")).toBe("#ff0000");
    expect(player.style.getPropertyValue("--bgs-pb")).toBe("rgba(255,0,0,0.8)");
    // Niezmieniane zmienne zostają.
    expect(player.style.getPropertyValue("--bgs-ic")).toBe("#ffffff");
  });

  it("ignoruje wiadomości od innych okien, inne typy i własności spoza --bgs-*", () => {
    const { parent, player, send } = runBridge();
    send({}, { type: "bgs-preview-vars", vars: { "--bgs-bar": "#000000" } });
    send(parent, { type: "cos-innego", vars: { "--bgs-bar": "#000000" } });
    send(parent, null);
    send(parent, { type: "bgs-preview-vars", vars: { display: "none", "--inne": "1", "--bgs-bar": "#0000ff" } });
    expect(player.style.getPropertyValue("--bgs-bar")).toBe("#0000ff");
    expect(player.style.display).toBe("");
    expect(player.style.getPropertyValue("--inne")).toBe("");
  });

  it("skrypt podglądu nie trafia do kodu embed kopiowanego na stronę klienta", () => {
    renderDialog();
    expect(srcDoc()).toContain("bgs-preview-ready");
    expect(shownCode()).not.toContain("bgs-preview");
  });
});
