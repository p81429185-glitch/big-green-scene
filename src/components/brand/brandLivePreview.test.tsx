/**
 * Podgląd brandingu na żywo: kolor wybierany w próbniku widać od razu w próbkach, makiecie i prawdziwym playerze,
 * a do bazy trafia dopiero po „Zapisz" (jeden zapis). „Anuluj" i wyjście z edytora przywracają zapisane kolory.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";

type Payload = Record<string, unknown>;
type DbError = { message: string; code?: string } | null;
interface DbOp {
  table: string;
  type: string;
  payload: Payload | null;
  filters: unknown[][];
}
type DbResult = { data: unknown; error: DbError };

const h = vi.hoisted(() => {
  const db = {
    ops: [] as DbOp[],
    row: null as Payload | null,
    writeError: null as DbError,
  };
  const toast = { success: vi.fn(), error: vi.fn(), info: vi.fn() };
  return { db, toast };
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from(table: string) {
      const op: DbOp = { table, type: "select", payload: null, filters: [] };
      const b = {
        select: () => b,
        limit: () => b,
        update(p: Payload) {
          op.type = "update";
          op.payload = p;
          return b;
        },
        insert(p: Payload) {
          op.type = "insert";
          op.payload = p;
          return b;
        },
        eq(k: string, v: unknown) {
          op.filters.push([k, v]);
          return b;
        },
        maybeSingle(): Promise<DbResult> {
          h.db.ops.push(op);
          return Promise.resolve({ data: h.db.row, error: null });
        },
        single(): Promise<DbResult> {
          h.db.ops.push(op);
          return Promise.resolve({ data: h.db.writeError ? null : { id: "new-row" }, error: h.db.writeError });
        },
        then<T>(res: (value: DbResult) => T, rej?: (reason: unknown) => T) {
          h.db.ops.push(op);
          return Promise.resolve<DbResult>({ data: null, error: h.db.writeError }).then(res, rej);
        },
      };
      return b;
    },
  },
}));
vi.mock("sonner", () => ({ toast: h.toast }));

import { BrandSettingsProvider, useBrandSettings } from "@/contexts/BrandSettingsContext";
import BrandKitView from "@/components/dashboard/BrandKitView";
import VideoCustomizeTab from "@/components/video/VideoCustomizeTab";
import BrandedVideoPlayer from "@/components/video/BrandedVideoPlayer";
import { toHex } from "@/lib/color";

const ROW = {
  id: "row-1",
  logo_url: null,
  player_color: "#112233",
  icon_color: "#ffffff",
  progress_color: "#ffffff",
  play_bg_color: "rgba(17,34,51,0.8)",
  skip_bg_color: "rgba(0,0,0,0.45)",
  font_family: "Inter",
};

const writes = () => h.db.ops.filter((o) => o.type !== "select");
/** jsdom zapisuje kolory w stylach jako rgb(); porównujemy po #rrggbb. */
const bg = (el: Element | null) => toHex((el as HTMLElement).style.backgroundColor || (el as HTMLElement).style.background, "?");
const part = (name: string, root: ParentNode = document) => Array.from(root.querySelectorAll(`[data-brand-part="${name}"]`));
const swatch = (key: string) => document.querySelector(`[data-color-swatch="${key}"]`);
const stored = () => JSON.parse(localStorage.getItem("brand_settings") || "null");

/** Podgląd stanu kontekstu — to samo, co czyta każdy player w aplikacji. */
function Probe() {
  const { settings, savedSettings, hasUnsavedChanges, updateSetting, previewSetting } = useBrandSettings();
  return (
    <div>
      <output data-testid="shown">{settings.player_color}</output>
      <output data-testid="saved">{savedSettings.player_color}</output>
      <output data-testid="font">{settings.font_family}</output>
      <output data-testid="dirty">{String(hasUnsavedChanges)}</output>
      <button onClick={() => updateSetting("logo_url", "https://cdn.example/logo.png")}>ustaw logo</button>
      <button onClick={() => previewSetting("font_family", "Roboto")}>czcionka Roboto</button>
    </div>
  );
}

function App({ editor }: { editor: "brandkit" | "customize" }) {
  const [shown, setShown] = useState(true);
  return (
    <BrandSettingsProvider>
      <Probe />
      <button onClick={() => setShown(false)}>wyjdź z edytora</button>
      {editor === "customize" && <BrandedVideoPlayer src="" />}
      {shown && (editor === "brandkit" ? <BrandKitView /> : <VideoCustomizeTab />)}
    </BrandSettingsProvider>
  );
}

async function renderApp(editor: "brandkit" | "customize" = "brandkit") {
  const view = render(<App editor={editor} />);
  await waitFor(() => expect(screen.getByTestId("saved").textContent).toBe(ROW.player_color));
  return view;
}

/** Otwiera próbnik danego pola i zwraca jego okienko. */
function openPicker(name: RegExp) {
  fireEvent.click(screen.getByRole("button", { name }));
  return screen.getByRole("dialog");
}
function areaOf(popover: HTMLElement) {
  const el = within(popover).getByRole("slider", { name: /nasycenie i jasność/ });
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  return el;
}
const pointer = (el: Element, type: string, clientX: number, clientY: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 }));
const typeHex = (popover: HTMLElement, value: string) =>
  fireEvent.change(within(popover).getByLabelText(/kod koloru \(hex\)/), { target: { value } });

beforeEach(() => {
  h.db.ops = [];
  h.db.row = { ...ROW };
  h.db.writeError = null;
  h.toast.success.mockClear();
  h.toast.error.mockClear();
  h.toast.info.mockClear();
  localStorage.clear();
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

describe("Brand Kit — podgląd na żywo", () => {
  it("przeciąganie w próbniku przemalowuje próbkę i podgląd playera przy każdym ruchu — bez zapisu do bazy", async () => {
    await renderApp();
    const popover = openPicker(/Zmień kolor: Player Color/);
    const area = areaOf(popover);
    // Dwa podglądy: miniatura w okienku próbnika i duży „Podgląd playera".
    expect(part("bar")).toHaveLength(2);
    expect(part("bar").map(bg)).toEqual(["#112233", "#112233"]);

    pointer(area, "pointerdown", 200, 0);
    const first = bg(swatch("player_color"));
    expect(first).not.toBe("#112233");
    expect(part("bar").map(bg)).toEqual([first, first]);
    expect(screen.getByTestId("shown").textContent).toBe(first);

    // Kolejny ruch (wskaźnik nadal wciśnięty) — kolejny kolor, od razu.
    pointer(area, "pointermove", 100, 50);
    const second = bg(swatch("player_color"));
    expect(second).not.toBe(first);
    expect(part("bar").map(bg)).toEqual([second, second]);
    expect(screen.getByTestId("shown").textContent).toBe(second);

    expect(screen.getByText("Niezapisane zmiany")).toBeTruthy();
    expect(screen.getByText("Niezapisane")).toBeTruthy();
    // Nic nie poszło do bazy ani do pamięci podręcznej; zapisany kolor jest nadal stary.
    expect(writes()).toHaveLength(0);
    expect(stored().player_color).toBe("#112233");
    expect(screen.getByTestId("saved").textContent).toBe("#112233");
  });

  it("wpisywany hex działa od razu; „Anuluj” przywraca zapisane kolory i nic nie zapisuje", async () => {
    await renderApp();
    const popover = openPicker(/Zmień kolor: Player Color/);
    typeHex(popover, "#ff0000");
    expect(part("bar").map(bg)).toEqual(["#ff0000", "#ff0000"]);
    expect(bg(swatch("player_color"))).toBe("#ff0000");
    expect(screen.getByTestId("dirty").textContent).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(part("bar").map(bg)).toEqual(["#112233", "#112233"]);
    expect(bg(swatch("player_color"))).toBe("#112233");
    expect(screen.queryByText("Niezapisane zmiany")).toBeNull();
    // Otwarty próbnik też wraca do zapisanego koloru.
    expect((within(popover).getByLabelText(/kod koloru \(hex\)/) as HTMLInputElement).value).toBe("#112233");
    expect(writes()).toHaveLength(0);
    expect(h.toast.success).not.toHaveBeenCalled();
  });

  it("powrót do zapisanego koloru to brak zmian — pasek „Niezapisane zmiany” znika", async () => {
    await renderApp();
    const popover = openPicker(/Zmień kolor: Player Color/);
    typeHex(popover, "#ff0000");
    expect(screen.getByText("Niezapisane zmiany")).toBeTruthy();
    typeHex(popover, "#112233");
    expect(screen.queryByText("Niezapisane zmiany")).toBeNull();
    expect(screen.getByTestId("dirty").textContent).toBe("false");
  });

  it("„Zapisz” wysyła JEDEN zapis ze wszystkimi zmianami (kilka ruchów, dwa pola), tła dostają stałą przezroczystość", async () => {
    await renderApp();
    let popover = openPicker(/Zmień kolor: Player Color/);
    for (const value of ["#aa0000", "#bb0000", "#cc0000", "#dd0000"]) typeHex(popover, value);
    fireEvent.click(within(popover).getByRole("button", { name: "Gotowe" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    popover = openPicker(/Zmień kolor: Play BG Color/);
    typeHex(popover, "#0000ff");
    expect(bg(part("play")[0])).toBe("#0000ff");
    expect(writes()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith("Zapisano wygląd playera"));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]).toMatchObject({
      table: "brand_settings",
      type: "update",
      filters: [["id", "row-1"]],
      payload: { player_color: "#dd0000", play_bg_color: "rgba(0,0,255,0.8)", icon_color: "#ffffff", skip_bg_color: "rgba(0,0,0,0.45)" },
    });
    // Po zapisie: kolory zostają, pasek znika, pamięć podręczna ma nowe wartości.
    expect(screen.queryByText("Niezapisane zmiany")).toBeNull();
    expect(bg(swatch("player_color"))).toBe("#dd0000");
    expect(screen.getByTestId("saved").textContent).toBe("#dd0000");
    expect(stored()).toMatchObject({ player_color: "#dd0000", play_bg_color: "rgba(0,0,255,0.8)" });
  });

  it("nieudany zapis: komunikat o błędzie, zmiany zostają jako niezapisane (nic nie udaje sukcesu)", async () => {
    await renderApp();
    typeHex(openPicker(/Zmień kolor: Player Color/), "#ff0000");
    h.db.writeError = { message: "permission denied", code: "42501" };
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledTimes(1));
    expect(h.toast.success).not.toHaveBeenCalled();
    expect(screen.getByText("Niezapisane zmiany")).toBeTruthy();
    expect(bg(swatch("player_color"))).toBe("#ff0000");
    expect(screen.getByTestId("saved").textContent).toBe("#112233");
    expect(stored().player_color).toBe("#112233");
    // Ponowna próba po usunięciu przyczyny zapisuje.
    h.db.writeError = null;
    await waitFor(() => expect((screen.getByRole("button", { name: "Zapisz" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("saved").textContent).toBe("#ff0000");
  });

  it("wyjście z edytora bez zapisu przywraca zapisane kolory w całej aplikacji i mówi o tym", async () => {
    await renderApp();
    typeHex(openPicker(/Zmień kolor: Player Color/), "#ff0000");
    expect(screen.getByTestId("shown").textContent).toBe("#ff0000");
    fireEvent.click(screen.getByRole("button", { name: "wyjdź z edytora" }));
    await waitFor(() => expect(screen.getByTestId("shown").textContent).toBe("#112233"));
    expect(screen.getByTestId("dirty").textContent).toBe("false");
    expect(h.toast.info).toHaveBeenCalledWith("Niezapisane zmiany wyglądu zostały odrzucone.");
    expect(writes()).toHaveLength(0);
  });

  it("wyjście z edytora bez zmian niczego nie zgłasza", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "wyjdź z edytora" }));
    expect(h.toast.info).not.toHaveBeenCalled();
  });

  it("czcionka też jest zmianą roboczą: widać ją od razu, zapis dopiero po „Zapisz”", async () => {
    await renderApp();
    fireEvent.click(screen.getByRole("button", { name: "czcionka Roboto" }));
    expect(screen.getByTestId("font").textContent).toBe("Roboto");
    expect((part("bar")[0] as HTMLElement).style.fontFamily).toBe("Roboto");
    expect(screen.getByText("Niezapisane zmiany")).toBeTruthy();
    expect(writes()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload?.font_family).toBe("Roboto");
  });

  it("natychmiastowy zapis logo nie zapisuje przy okazji niezatwierdzonych kolorów", async () => {
    await renderApp();
    typeHex(openPicker(/Zmień kolor: Player Color/), "#ff0000");
    fireEvent.click(screen.getByRole("button", { name: "ustaw logo" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload).toMatchObject({ logo_url: "https://cdn.example/logo.png", player_color: "#112233" });
    // Kolor roboczy nadal jest w podglądzie i nadal czeka na „Zapisz".
    expect(bg(swatch("player_color"))).toBe("#ff0000");
    expect(screen.getByText("Niezapisane zmiany")).toBeTruthy();
  });

  it("zamknięcie karty z niezapisanymi zmianami wywołuje ostrzeżenie przeglądarki; bez zmian — nie", async () => {
    await renderApp();
    const leave = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leave()).toBe(false);
    typeHex(openPicker(/Zmień kolor: Player Color/), "#ff0000");
    expect(leave()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(leave()).toBe(false);
  });
});

describe("zakładka „Dostosuj” pod filmem — prawdziwy player", () => {
  /** Pasek kontrolny playera: rodzic licznika czasu. */
  const playerBar = () => screen.getByText("0:00 / 0:00").parentElement as HTMLElement;

  it("player przemalowuje się w trakcie wybierania koloru; „Anuluj” przywraca, zapis dopiero po „Zapisz”", async () => {
    await renderApp("customize");
    expect(bg(playerBar())).toBe("#112233");

    const popover = openPicker(/Zmień kolor: Pasek kontrolny/);
    const area = areaOf(popover);
    pointer(area, "pointerdown", 200, 0);
    pointer(area, "pointermove", 150, 20);
    const live = bg(swatch("player_color"));
    expect(live).not.toBe("#112233");
    expect(bg(playerBar())).toBe(live);
    expect(writes()).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(bg(playerBar())).toBe("#112233");

    typeHex(popover, "#00aa00");
    expect(bg(playerBar())).toBe("#00aa00");
    fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()[0].payload?.player_color).toBe("#00aa00");
    expect(bg(playerBar())).toBe("#00aa00");
  });

  it("kolor ikon i tło skip trafiają do playera na żywo", async () => {
    await renderApp("customize");
    const time = () => screen.getByText("0:00 / 0:00") as HTMLElement;
    let popover = openPicker(/Zmień kolor: Ikony/);
    typeHex(popover, "#ffcc00");
    expect(toHex(time().style.color)).toBe("#ffcc00");
    fireEvent.click(within(popover).getByRole("button", { name: "Gotowe" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    popover = openPicker(/Zmień kolor: Tło skip 15s/);
    typeHex(popover, "#ff00ff");
    expect(screen.getByTestId("dirty").textContent).toBe("true");
    expect(bg(swatch("skip_bg_color"))).toBe("#ff00ff");
    expect((swatch("skip_bg_color") as HTMLElement).style.background).toMatch(/0\.45\)$/);
    expect(writes()).toHaveLength(0);
  });
});
