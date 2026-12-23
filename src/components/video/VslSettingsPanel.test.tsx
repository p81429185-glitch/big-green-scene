import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";

const h = vi.hoisted(() => ({
  toast: { success: vi.fn(), error: vi.fn() },
  row: null as unknown,
  readError: null as unknown,
  writeError: null as unknown,
  writes: [] as { settings: { enabled: boolean; cta: Record<string, unknown> } }[],
}));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: h.row, error: h.readError }) }) }),
      upsert: (row: (typeof h.writes)[number]) => {
        h.writes.push(row);
        return Promise.resolve({ error: h.writeError });
      },
    }),
  },
}));

import VslSettingsPanel from "@/components/video/VslSettingsPanel";
import { useVslSettings } from "@/hooks/useVslSettings";

const Harness = ({ duration }: { duration?: number }) => <VslSettingsPanel vsl={useVslSettings("film-a")} durationSeconds={duration} />;
const sw = (name: string) => screen.getByRole("switch", { name });
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const save = () => fireEvent.click(screen.getByRole("button", { name: "Zapisz" }));
const CTA_TIME = /Pokaż w momencie filmu/;

async function open(duration?: number) {
  render(<Harness duration={duration} />);
  await screen.findByRole("switch", { name: "Tryb VSL" });
}

beforeEach(() => {
  localStorage.clear();
  Object.assign(h, { row: null, readError: null, writeError: null, writes: [] });
  h.toast.success.mockClear();
  h.toast.error.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("VslSettingsPanel", () => {
  it("domyślnie widać tylko główny przełącznik; po włączeniu wszystkie sekcje", async () => {
    await open();
    expect(screen.getAllByRole("switch")).toHaveLength(1);
    fireEvent.click(sw("Tryb VSL"));
    for (const name of ["Start bez dźwięku", "Wznowienie oglądania", "Przycisk pod filmem", "Odkrywanie sekcji strony", "Zdarzenia do Meta Pixel i Google Tag Manager", "Analityka oglądania"]) {
      expect(sw(name)).toBeInTheDocument();
    }
    expect(screen.getByRole("group", { name: "Sterowanie filmem" })).toBeInTheDocument();
    expect(screen.getByText("vsl_cta_click")).toBeInTheDocument();
    expect(screen.getByText(/wklej go ponownie/)).toBeInTheDocument();
  });

  it("CTA bez linku nie zapisuje się i ustawia fokus na błędnym polu; po poprawce zapisuje całość", async () => {
    await open();
    fireEvent.click(sw("Tryb VSL"));
    fireEvent.click(sw("Przycisk pod filmem"));
    const link = screen.getByLabelText("Link");
    expect(link).toHaveAttribute("aria-invalid", "true");
    expect(link).toHaveAccessibleDescription(/Podaj link/);
    save();
    expect(h.writes).toHaveLength(0);
    expect(h.toast.error).toHaveBeenCalled();
    expect(link).toHaveFocus();

    type("Link", "https://a.pl/rozmowa");
    type("Tekst przycisku", "Umów się");
    type(CTA_TIME, "2:05");
    fireEvent.click(screen.getByLabelText("Otwieraj link w nowej karcie"));
    expect(link).toHaveAttribute("aria-invalid", "false");
    save();
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
    expect(h.writes[0].settings).toMatchObject({
      enabled: true,
      cta: { enabled: true, url: "https://a.pl/rozmowa", text: "Umów się", atSeconds: 125, newTab: true },
    });
    expect(screen.queryByText("Niezapisane zmiany")).toBeNull();
  });

  it("zły format czasu i czas dłuższy niż film są pokazane przy polu; „Anuluj” przywraca zapisane", async () => {
    h.row = { settings: { enabled: true, cta: { enabled: true, url: "#a", atSeconds: 90 } } };
    await open(120);
    const time = screen.getByLabelText(CTA_TIME);
    expect(time).toHaveValue("1:30");
    type(CTA_TIME, "90");
    expect(time).toHaveValue("90");
    expect(time).toHaveAccessibleDescription(/minuty:sekundy/);
    type(CTA_TIME, "2:01");
    expect(time).toHaveAccessibleDescription(/Film trwa 2:00/);
    save();
    expect(h.writes).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Anuluj" }));
    expect(time).toHaveValue("1:30");
  });

  it("kolor z próbnika od razu widać na przykładowym przycisku", async () => {
    h.row = { settings: { enabled: true, cta: { enabled: true, url: "#a" } } };
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Zmień kolor: Kolor przycisku" }));
    type("Kolor przycisku: kod koloru (hex)", "#ff0000");
    expect(screen.getAllByTestId("vsl-cta-sample")[0].style.background).toBe("rgb(255, 0, 0)");
  });

  it("błąd zapisu jest widoczny, a zmiany zostają", async () => {
    h.writeError = { code: "42501" };
    await open();
    fireEvent.click(sw("Tryb VSL"));
    save();
    expect(await screen.findByText(/Zapis się nie udał/)).toBeInTheDocument();
    expect(sw("Tryb VSL")).toBeChecked();
  });

  it("brak tabeli: informacja o zapisie tylko w przeglądarce", async () => {
    h.readError = { code: "42P01" };
    await open();
    expect(screen.getByText(/tylko w tej przeglądarce/)).toBeInTheDocument();
  });

  it("błąd odczytu: brak formularza, jest ponowne wczytanie", async () => {
    h.readError = { code: "500" };
    render(<Harness />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/Nie udało się wczytać/);
    expect(screen.queryByRole("switch")).toBeNull();
    h.readError = null;
    h.row = { settings: { enabled: true } };
    fireEvent.click(screen.getByRole("button", { name: "Wczytaj ponownie" }));
    await waitFor(() => expect(sw("Tryb VSL")).toBeChecked());
  });
});
