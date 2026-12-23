import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ColorPickerPanel } from "./color-picker";

afterEach(cleanup);

/** jsdom nie liczy układu — pole nasycenie × jasność dostaje stały prostokąt 200 × 100 px. */
function area() {
  const el = screen.getByRole("slider", { name: "Pasek: nasycenie i jasność" });
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  return el;
}
/** jsdom 20 nie ma PointerEvent; React rozpoznaje zdarzenie po nazwie, a współrzędne niesie MouseEvent. */
const pointer = (el: Element, type: string, clientX: number, clientY: number) =>
  fireEvent(el, new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 }));

function Harness({ initial, onChange }: { initial: string; onChange: (hex: string) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <ColorPickerPanel
        label="Pasek"
        value={value}
        onChange={(hex) => {
          onChange(hex);
          setValue(hex);
        }}
      />
      <output data-testid="value">{value}</output>
      <button onClick={() => setValue("#0000ff")}>z zewnątrz</button>
    </>
  );
}

describe("ColorPickerPanel — zmiany na żywo", () => {
  it("przeciąganie po polu zgłasza kolor przy KAŻDYM ruchu, bez czekania na puszczenie wskaźnika", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    const el = area();

    pointer(el, "pointerdown", 200, 0);
    // Prawy górny róg = pełne nasycenie i jasność = kolor wyjściowy, więc nic nowego do zgłoszenia.
    expect(onChange).not.toHaveBeenCalled();

    pointer(el, "pointermove", 100, 0);
    expect(onChange).toHaveBeenLastCalledWith("#ff8080");
    pointer(el, "pointermove", 0, 0);
    expect(onChange).toHaveBeenLastCalledWith("#ffffff");
    pointer(el, "pointermove", 200, 50);
    expect(onChange).toHaveBeenLastCalledWith("#800000");
    // Trzy ruchy = trzy zgłoszenia, a wskaźnik nadal jest wciśnięty.
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId("value").textContent).toBe("#800000");

    // Poza polem wartości są przycinane do krawędzi.
    pointer(el, "pointermove", 500, 500);
    expect(onChange).toHaveBeenLastCalledWith("#000000");
  });

  it("ruch bez wciśniętego wskaźnika i po puszczeniu niczego nie zmienia", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    const el = area();
    pointer(el, "pointermove", 0, 0);
    expect(onChange).not.toHaveBeenCalled();
    pointer(el, "pointerdown", 100, 0);
    pointer(el, "pointerup", 100, 0);
    onChange.mockClear();
    pointer(el, "pointermove", 0, 100);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("suwak odcienia zgłasza kolor przy każdej zmianie i zachowuje nasycenie oraz jasność", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    const hue = screen.getByRole("slider", { name: "Pasek: odcień" });
    fireEvent.change(hue, { target: { value: "120" } });
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
    fireEvent.change(hue, { target: { value: "240" } });
    expect(onChange).toHaveBeenLastCalledWith("#0000ff");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("odcień nie gubi się przy szarościach: po zejściu do czerni i powrocie kolor ma ten sam odcień", () => {
    const onChange = vi.fn();
    render(<Harness initial="#00ff00" onChange={onChange} />);
    const el = area();
    pointer(el, "pointerdown", 200, 100);
    expect(onChange).toHaveBeenLastCalledWith("#000000");
    pointer(el, "pointermove", 200, 0);
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
  });

  it("wpisywanie hex: poprawna wartość działa od razu, niepełna jest oznaczona jako błędna i niczego nie zgłasza", () => {
    const onChange = vi.fn();
    render(<Harness initial="#16a34a" onChange={onChange} />);
    const input = screen.getByLabelText("Pasek: kod koloru (hex)") as HTMLInputElement;
    expect(input.value).toBe("#16a34a");

    fireEvent.change(input, { target: { value: "#ff00" } });
    expect(onChange).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");

    fireEvent.change(input, { target: { value: "#FF0000" } });
    expect(onChange).toHaveBeenLastCalledWith("#ff0000");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    // Tekst zostaje taki, jak wpisał użytkownik; po wyjściu z pola jest normalizowany.
    expect(input.value).toBe("#FF0000");
    fireEvent.blur(input);
    expect(input.value).toBe("#ff0000");

    // Skrót #rgb i zapis bez # też działają.
    fireEvent.change(input, { target: { value: "0f0" } });
    expect(onChange).toHaveBeenLastCalledWith("#00ff00");
    // Błędny wpis po wyjściu z pola wraca do bieżącego koloru.
    fireEvent.change(input, { target: { value: "zzz" } });
    fireEvent.blur(input);
    expect(input.value).toBe("#00ff00");
  });

  it("klawiatura: strzałki zmieniają nasycenie i jasność (Shift = krok 10)", () => {
    const onChange = vi.fn();
    render(<Harness initial="#ff0000" onChange={onChange} />);
    const el = area();
    fireEvent.keyDown(el, { key: "ArrowLeft", shiftKey: true });
    expect(el.getAttribute("aria-valuetext")).toBe("Nasycenie 90%, jasność 100%");
    fireEvent.keyDown(el, { key: "ArrowDown" });
    expect(el.getAttribute("aria-valuetext")).toBe("Nasycenie 90%, jasność 99%");
    expect(onChange).toHaveBeenCalledTimes(2);
    // Na krawędzi wartość się nie przekręca.
    fireEvent.keyDown(el, { key: "ArrowUp", shiftKey: true });
    expect(el.getAttribute("aria-valuetext")).toBe("Nasycenie 90%, jasność 100%");
  });

  it("gotowe kolory i „Przywróć”: jedno kliknięcie ustawia kolor, „Przywróć” wraca do koloru z chwili otwarcia", () => {
    const onChange = vi.fn();
    render(<Harness initial="#16a34a" onChange={onChange} />);
    const restore = screen.getByRole("button", { name: "Przywróć" }) as HTMLButtonElement;
    expect(restore.disabled).toBe(true);
    expect(screen.getByRole("button", { name: "Kolor #16a34a" }).getAttribute("aria-pressed")).toBe("true");

    fireEvent.click(screen.getByRole("button", { name: "Kolor #2563eb" }));
    expect(onChange).toHaveBeenLastCalledWith("#2563eb");
    expect(restore.disabled).toBe(false);

    fireEvent.click(restore);
    expect(onChange).toHaveBeenLastCalledWith("#16a34a");
    expect(restore.disabled).toBe(true);
  });

  it("zmiana wartości z zewnątrz (np. „Anuluj”) przestawia próbnik", () => {
    render(<Harness initial="#ff0000" onChange={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "z zewnątrz" }));
    expect((screen.getByLabelText("Pasek: kod koloru (hex)") as HTMLInputElement).value).toBe("#0000ff");
    expect((screen.getByRole("slider", { name: "Pasek: odcień" }) as HTMLInputElement).value).toBe("240");
  });
});
