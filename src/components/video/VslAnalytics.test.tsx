import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc } }));

import VslAnalytics from "./VslAnalytics";

const ok = (data: unknown) => ({ data, error: null });
const full = {
  loads: 200, visitors: 150, plays: 180, unmuted: 100, watched25: 70, watched50: 50, watched75: 30,
  completed: 20, cta_shown: 40, cta_clicked: 10, duration: 600,
  retention: Array.from({ length: 100 }, (_, i) => (i < 20 ? 100 : 60)),
  sources: [{ key: "facebook", loads: 150, unmuted: 80, cta_clicked: 10 }],
  hosts: [{ key: "strona.pl", loads: 200, unmuted: 100, cta_clicked: 10 }],
};

describe("VslAnalytics", () => {
  beforeEach(() => {
    rpc.mockReset();
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  });

  it("brak funkcji w bazie: prosi o SQL i pozwala sprawdzić ponownie", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202" } }).mockResolvedValue(ok({}));
    render(<VslAnalytics videoId="a" />);
    expect(screen.getByText(/Ładowanie/)).toBeInTheDocument();
    expect(await screen.findByText("Wymaga uruchomienia SQL")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Sprawdź ponownie" }));
    expect(await screen.findByText("Brak danych z ostatnich 30 dni")).toBeInTheDocument();
  });

  it("błąd sieci nie wywala widoku", async () => {
    rpc.mockRejectedValue(new Error("x"));
    render(<VslAnalytics videoId="a" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Nie udało się pobrać");
  });

  it("pokazuje lejek, spadek z czasem i resztę źródeł", async () => {
    rpc.mockResolvedValue(ok(full));
    render(<VslAnalytics videoId="a" />);
    expect(await screen.findByText("Obejrzane ponad 25%")).toBeInTheDocument();
    expect(screen.getByText("01:30–02:00")).toBeInTheDocument();
    expect(screen.getByText("facebook")).toBeInTheDocument();
    expect(screen.getByText("Pozostałe").closest("tr")).toHaveTextContent("Pozostałe50200");
    expect(screen.queryByText(/Mało danych/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Strona" }));
    expect(screen.getByText("strona.pl")).toBeInTheDocument();
  });

  it("zmiana zakresu pobiera nowe dane, a spóźniona odpowiedź nie nadpisuje nowszej", async () => {
    let late: (v: unknown) => void = () => {};
    rpc.mockReturnValueOnce(new Promise((r) => { late = r; })).mockResolvedValue(ok({ ...full, loads: 777 }));
    render(<VslAnalytics videoId="a" />);
    fireEvent.click(screen.getByRole("button", { name: "7 dni" }));
    expect(await screen.findByText("777")).toBeInTheDocument();
    late(ok({ ...full, loads: 111 }));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("111")).toBeNull();
    const [a, b] = rpc.mock.calls.map((c) => Date.parse(c[1].p_from));
    expect(Math.round((b - a) / 86_400_000)).toBe(23);
  });
});
