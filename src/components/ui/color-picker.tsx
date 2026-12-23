import * as React from "react";

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { hexToHsv, hsvToHex, parseHex, toHex, type Hsv } from "@/lib/color";

const PRESETS = ["#16a34a", "#2563eb", "#7c3aed", "#dc2626", "#f59e0b", "#0ea5e9", "#000000", "#ffffff"];

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

interface ColorPickerPanelProps {
  /** Bieżący kolor: `#hex`, `rgb()` albo `rgba()` (przezroczystość jest pomijana). */
  value: string;
  /** Wywoływane przy KAŻDEJ zmianie (ruch wskaźnika, klawisz, poprawny hex) z `#rrggbb` — do podglądu na żywo. */
  onChange: (hex: string) => void;
  /** Nazwa pola, np. „Pasek kontrolny". */
  label: string;
  /** Miniaturowy podgląd pokazywany nad próbnikiem (widać go także wtedy, gdy okienko zasłania stronę). */
  preview?: React.ReactNode;
  onDone?: () => void;
}

/**
 * Próbnik koloru rysowany w stronie (zamiast natywnego `<input type="color">`).
 * Natywny próbnik na Androidzie i w Firefoksie zgłasza kolor dopiero po „Ustaw"/„OK",
 * więc podgląd nie mógł się zmieniać w trakcie wybierania.
 */
export function ColorPickerPanel({ value, onChange, label, preview, onDone }: ColorPickerPanelProps) {
  const hex = toHex(value);
  // Kolor z chwili otwarcia — do „Przywróć".
  const [initial] = React.useState(hex);
  const [hsv, setHsv] = React.useState<Hsv>(() => hexToHsv(hex));
  const [text, setText] = React.useState(hex);
  const emitted = React.useRef(hex);
  const areaRef = React.useRef<HTMLDivElement>(null);
  const dragging = React.useRef(false);

  // Zmiana z zewnątrz (np. „Anuluj" albo pole powiązane) — suwaki dosuwają się do nowej wartości.
  // Własne zmiany pomijamy: przeliczenie hex → HSV gubi odcień przy szarościach i wskaźnik by skakał.
  React.useEffect(() => {
    if (hex === emitted.current) return;
    emitted.current = hex;
    setHsv(hexToHsv(hex));
    setText(hex);
  }, [hex]);

  const emit = (next: Hsv, keepText = false) => {
    setHsv(next);
    const nextHex = hsvToHex(next);
    if (!keepText) setText(nextHex);
    if (nextHex !== emitted.current) {
      emitted.current = nextHex;
      onChange(nextHex);
    }
  };

  const moveArea = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = areaRef.current?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    emit({
      h: hsv.h,
      s: clamp01((e.clientX - rect.left) / rect.width) * 100,
      v: (1 - clamp01((e.clientY - rect.top) / rect.height)) * 100,
    });
  };

  const onAreaKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 1;
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, step],
      ArrowDown: [0, -step],
    };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    emit({ h: hsv.h, s: clamp01((hsv.s + d[0]) / 100) * 100, v: clamp01((hsv.v + d[1]) / 100) * 100 });
  };

  const onTextChange = (raw: string) => {
    setText(raw);
    const parsed = parseHex(raw);
    if (parsed) emit(hexToHsv(parsed), true);
  };

  const setHex = (next: string) => emit(hexToHsv(next));

  const current = hsvToHex(hsv);
  const textInvalid = parseHex(text) === null;
  const hexId = React.useId();

  return (
    <div className="space-y-2.5">
      {preview}

      <div
        ref={areaRef}
        role="slider"
        tabIndex={0}
        aria-label={`${label}: nasycenie i jasność`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(hsv.s)}
        aria-valuetext={`Nasycenie ${Math.round(hsv.s)}%, jasność ${Math.round(hsv.v)}%`}
        className="relative h-28 w-full cursor-crosshair touch-none select-none rounded-md border border-border outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        style={{
          backgroundColor: `hsl(${Math.round(hsv.h)} 100% 50%)`,
          backgroundImage: "linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, rgba(255,255,255,0))",
        }}
        onPointerDown={(e) => {
          if (e.button) return;
          dragging.current = true;
          try {
            // Przechwycenie wskaźnika: przeciąganie działa też po wyjechaniu poza pole.
            e.currentTarget.setPointerCapture?.(e.pointerId);
          } catch {
            // wskaźnik już nieaktywny — zostaje zwykłe śledzenie ruchu nad polem
          }
          moveArea(e);
        }}
        onPointerMove={(e) => {
          if (dragging.current) moveArea(e);
        }}
        onPointerUp={() => {
          dragging.current = false;
        }}
        onPointerCancel={() => {
          dragging.current = false;
        }}
        onKeyDown={onAreaKeyDown}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.4)]"
          style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%`, background: current }}
        />
      </div>

      <div className="relative flex h-7 items-center">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 h-3 rounded-full border border-border"
          style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
        />
        <input
          type="range"
          name="hue"
          min={0}
          max={360}
          step={1}
          value={Math.round(hsv.h)}
          onChange={(e) => emit({ ...hsv, h: Number(e.target.value) })}
          aria-label={`${label}: odcień`}
          className="color-picker-hue relative h-7 w-full cursor-pointer appearance-none bg-transparent outline-none"
        />
      </div>

      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="h-9 w-9 shrink-0 rounded-md border border-border" style={{ background: current }} />
        <label htmlFor={hexId} className="sr-only">{`${label}: kod koloru (hex)`}</label>
        <Input
          id={hexId}
          name="hex"
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          onBlur={() => setText(current)}
          aria-invalid={textInvalid}
          maxLength={7}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          placeholder="#16a34a"
          className={cn("h-9 font-mono", textInvalid && "border-destructive focus-visible:ring-destructive")}
        />
      </div>

      <div className="flex flex-wrap gap-[5px]" role="group" aria-label="Gotowe kolory">
        {PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            aria-label={`Kolor ${preset}`}
            aria-pressed={current === preset}
            onClick={() => setHex(preset)}
            className={cn(
              "h-6 w-6 rounded-full border border-border outline-none transition-transform hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              current === preset && "ring-2 ring-ring ring-offset-2 ring-offset-background",
            )}
            style={{ background: preset }}
          />
        ))}
      </div>

      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" className="h-8 px-2 text-xs" disabled={current === initial} onClick={() => setHex(initial)}>
          Przywróć
        </Button>
        {onDone && (
          <Button type="button" size="sm" className="h-8 px-3 text-xs" onClick={onDone}>
            Gotowe
          </Button>
        )}
      </div>
    </div>
  );
}

interface ColorPickerProps extends Omit<ColorPickerPanelProps, "onDone"> {
  /** Element otwierający próbnik (przycisk z próbką koloru). */
  children: React.ReactNode;
  align?: "start" | "center" | "end";
}

/** Przycisk-próbka + okienko z próbnikiem. Stan próbnika żyje tylko, gdy okienko jest otwarte. */
export function ColorPicker({ children, align = "start", label, ...panel }: ColorPickerProps) {
  const [open, setOpen] = React.useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align={align}
        collisionPadding={8}
        aria-label={`Wybór koloru: ${label}`}
        className="w-64 max-w-[calc(100vw-16px)] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto p-3"
      >
        <ColorPickerPanel label={label} onDone={() => setOpen(false)} {...panel} />
      </PopoverContent>
    </Popover>
  );
}
