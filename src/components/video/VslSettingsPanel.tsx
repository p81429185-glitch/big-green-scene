import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AlertCircle, Info, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { ColorPicker } from "@/components/ui/color-picker";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { formatVslTime, parseVslTime, validateVslSettings, type VslErrors, type VslSettingsApi } from "@/hooks/useVslSettings";
import { toHex } from "@/lib/color";
import { cn } from "@/lib/utils";
import type { VslSettings } from "@/lib/vsl/types";

const EVENTS: [name: string, meaning: string][] = [
  ["vsl_play", "film ruszył"],
  ["vsl_unmute", "widz włączył dźwięk"],
  ["vsl_25", "obejrzano 25% filmu"],
  ["vsl_50", "obejrzano 50% filmu"],
  ["vsl_75", "obejrzano 75% filmu"],
  ["vsl_complete", "obejrzano do końca"],
  ["vsl_cta_show", "pojawił się przycisk"],
  ["vsl_cta_click", "kliknięto przycisk"],
];

const CONTROLS: [key: keyof VslSettings["controls"], label: string, help: string][] = [
  ["hideProgress", "Ukryj pasek postępu", "Widz nie widzi, ile filmu zostało."],
  ["hideSpeed", "Ukryj zmianę prędkości", "Film zawsze leci w normalnym tempie."],
  ["hideSkip", "Ukryj przyciski przewijania", "Znikają przyciski skoku w przód i w tył."],
  ["blockForwardSeek", "Zablokuj przewijanie do przodu", "Widz może się cofnąć, ale nie przeskoczy dalej, niż obejrzał."],
];

interface FieldProps {
  label: string;
  help?: ReactNode;
  error?: string;
  children: (props: { id: string; "aria-invalid": boolean; "aria-describedby": string | undefined }) => ReactNode;
}

/** Etykieta + pole + podpowiedź albo błąd, powiązane dla czytników ekranu. */
const Field = ({ label, help, error, children }: FieldProps) => {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      {children({ id, "aria-invalid": !!error, "aria-describedby": error || help ? `${id}-info` : undefined })}
      {(error || help) && (
        <p id={`${id}-info`} className={cn("text-xs", error ? "text-destructive" : "text-muted-foreground")}>{error || help}</p>
      )}
    </div>
  );
};

/** Pole mm:ss. Trzyma wpisany tekst; do ustawień trafia liczba sekund albo NaN przy złym zapisie. */
const TimeField = ({ label, help, error, value, onChange }: Omit<FieldProps, "children"> & { value: number; onChange: (seconds: number) => void }) => {
  const [text, setText] = useState(() => formatVslTime(value));
  // Zmiana z zewnątrz (np. „Anuluj”) — pole pokazuje nową wartość.
  useEffect(() => {
    setText((current) => (Object.is(parseVslTime(current), value) ? current : formatVslTime(value)));
  }, [value]);
  return (
    <Field label={label} help={help} error={error}>
      {(field) => (
        <Input
          {...field}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            onChange(parseVslTime(e.target.value));
          }}
          placeholder="1:30"
          maxLength={8}
          autoComplete="off"
          className="h-9 w-28"
        />
      )}
    </Field>
  );
};

interface SectionProps {
  title: string;
  help: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  children?: ReactNode;
}

/** Sekcja z przełącznikiem; pola pokazują się dopiero po włączeniu. */
const Section = ({ title, help, checked, onCheckedChange, children }: SectionProps) => {
  const id = useId();
  return (
    <section aria-labelledby={id} className="space-y-3 border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Label id={id} htmlFor={`${id}-switch`} className="cursor-pointer text-sm">{title}</Label>
          <p id={`${id}-help`} className="text-xs text-muted-foreground">{help}</p>
        </div>
        <Switch id={`${id}-switch`} aria-describedby={`${id}-help`} checked={checked} onCheckedChange={onCheckedChange} />
      </div>
      {checked && children}
    </section>
  );
};

interface VslSettingsPanelProps {
  vsl: VslSettingsApi;
  /** Długość filmu w sekundach, jeśli znana. */
  durationSeconds?: number | null;
}

/** Ustawienia trybu VSL jednego filmu. Zmiany widać od razu w podglądzie, a zapisuje je dopiero „Zapisz”. */
const VslSettingsPanel = ({ vsl, durationSeconds }: VslSettingsPanelProps) => {
  const { draft, update, status } = vsl;
  const root = useRef<HTMLDivElement>(null);
  const mainId = useId();

  if (status === "error") {
    return (
      <div role="alert" className="space-y-3 rounded-md border border-destructive/50 p-3 text-sm">
        <p className="font-medium">Nie udało się wczytać ustawień VSL tego filmu.</p>
        <p className="text-xs text-muted-foreground">Edycja jest zablokowana, żeby nie nadpisać tego, co jest już zapisane. Sprawdź internet i spróbuj ponownie.</p>
        <Button type="button" size="sm" variant="outline" onClick={vsl.reload}>Wczytaj ponownie</Button>
      </div>
    );
  }
  if (status !== "ready") {
    return (
      <p role="status" className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
        Wczytywanie ustawień VSL...
      </p>
    );
  }

  const errors: VslErrors = validateVslSettings(draft, durationSeconds);
  const hasErrors = Object.keys(errors).length > 0;

  const handleSave = async () => {
    if (hasErrors) {
      root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      toast.error("Popraw zaznaczone pola, żeby zapisać ustawienia.");
      return;
    }
    if (await vsl.save()) {
      toast.success("Zapisano ustawienia VSL", { description: "Skopiuj kod i wklej go na stronę zamiast poprzedniego." });
    } else {
      toast.error("Nie udało się zapisać ustawień VSL. Spróbuj ponownie.");
    }
  };

  const ctaSample = (
    <span
      data-testid="vsl-cta-sample"
      className="block w-full break-words rounded-md px-4 py-2.5 text-center text-sm font-semibold"
      style={{ background: draft.cta.color, color: draft.cta.textColor }}
    >
      {draft.cta.text || "Tekst przycisku"}
    </span>
  );
  const colorFields = [
    { label: "Kolor przycisku", key: "color" },
    { label: "Kolor tekstu", key: "textColor" },
  ] as const;

  return (
    <div ref={root} className="space-y-4 [&_button]:scroll-mb-24 [&_input]:scroll-mb-24">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Label htmlFor={mainId} className="cursor-pointer text-sm font-semibold">Tryb VSL</Label>
          <p id={`${mainId}-help`} className="text-xs text-muted-foreground">
            Film sprzedażowy: sam startuje, prowadzi widza do przycisku i mierzy oglądanie. Wyłączony nie zmienia zwykłego playera.
          </p>
        </div>
        <Switch id={mainId} aria-describedby={`${mainId}-help`} checked={draft.enabled} onCheckedChange={(v) => update("enabled", v)} />
      </div>

      {vsl.localOnly && (
        <p className="flex items-start gap-2 rounded-md border border-amber-500/50 px-3 py-2 text-xs">
          <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
          <span>Ustawienia zapisują się tylko w tej przeglądarce, bo w bazie nie ma jeszcze tabeli VSL. Skopiowany kod działa normalnie.</span>
        </p>
      )}

      {draft.enabled && (
        <>
          <Section
            title="Start bez dźwięku"
            help="Film rusza sam i jest wyciszony, bo przeglądarki blokują autostart z dźwiękiem. Kliknięcie włącza dźwięk i cofa film do początku. Kto nie włączy dźwięku, nie zobaczy przycisku ani ukrytej sekcji."
            checked={draft.autoplay.enabled}
            onCheckedChange={(enabled) => update("autoplay", { enabled })}
          >
            <Field label="Tekst na filmie" error={errors.autoplayText}>
              {(field) => (
                <Input {...field} value={draft.autoplay.text} maxLength={120} onChange={(e) => update("autoplay", { text: e.target.value })} className="h-9" />
              )}
            </Field>
          </Section>

          <Section
            title="Wznowienie oglądania"
            help="Kto wróci na stronę, wybierze: kontynuować od miejsca, w którym skończył, albo zacząć od początku."
            checked={draft.resume.enabled}
            onCheckedChange={(enabled) => update("resume", { enabled })}
          />

          <Section
            title="Przycisk pod filmem"
            help="Pojawia się dopiero w wybranym momencie filmu, np. gdy mówisz o ofercie."
            checked={draft.cta.enabled}
            onCheckedChange={(enabled) => update("cta", { enabled })}
          >
            <Field label="Tekst przycisku" error={errors.ctaText}>
              {(field) => (
                <Input {...field} value={draft.cta.text} maxLength={120} onChange={(e) => update("cta", { text: e.target.value })} className="h-9" />
              )}
            </Field>
            <Field label="Link" error={errors.ctaUrl} help="Adres strony, mailto:, tel: albo miejsce na tej samej stronie, np. #formularz">
              {(field) => (
                <Input
                  {...field}
                  inputMode="url"
                  value={draft.cta.url}
                  maxLength={2000}
                  onChange={(e) => update("cta", { url: e.target.value })}
                  placeholder="https://mojastrona.pl/rozmowa"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-9"
                />
              )}
            </Field>
            <TimeField
              label="Pokaż w momencie filmu (minuty:sekundy)"
              value={draft.cta.atSeconds}
              onChange={(atSeconds) => update("cta", { atSeconds })}
              error={errors.ctaTime}
            />
            <div className="grid grid-cols-2 gap-2">
              {colorFields.map(({ label, key }) => (
                <div key={key} className="space-y-1.5">
                  <span className="block text-xs font-medium leading-none">{label}</span>
                  <ColorPicker label={label} value={draft.cta[key]} onChange={(hex) => update("cta", { [key]: hex })} preview={ctaSample}>
                    <button
                      type="button"
                      aria-label={`Zmień kolor: ${label}`}
                      className="flex min-h-[36px] w-full items-center gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                    >
                      <span className="h-7 w-7 shrink-0 rounded border border-border" style={{ background: draft.cta[key] }} />
                      <span className="truncate font-mono text-xs text-muted-foreground">{toHex(draft.cta[key])}</span>
                    </button>
                  </ColorPicker>
                </div>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <Checkbox id={`${mainId}-tab`} checked={draft.cta.newTab} onCheckedChange={(v) => update("cta", { newTab: v === true })} />
              <Label htmlFor={`${mainId}-tab`} className="cursor-pointer text-xs">Otwieraj link w nowej karcie</Label>
            </div>
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Tak będzie wyglądał przycisk:</p>
              {ctaSample}
            </div>
          </Section>

          <Section
            title="Odkrywanie sekcji strony"
            help="Wybrana część Twojej strony, np. cena albo formularz, jest ukryta do podanego momentu filmu."
            checked={draft.reveal.enabled}
            onCheckedChange={(enabled) => update("reveal", { enabled })}
          >
            <Field
              label="Którą sekcję ukryć"
              error={errors.revealSelector}
              help={<>Nadaj sekcji id w kreatorze strony, np. <code>oferta</code>, i wpisz tutaj <code>#oferta</code>. Dla klasy użyj kropki: <code>.oferta</code>.</>}
            >
              {(field) => (
                <Input
                  {...field}
                  value={draft.reveal.selector}
                  maxLength={300}
                  onChange={(e) => update("reveal", { selector: e.target.value })}
                  placeholder="#oferta"
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  className="h-9 font-mono"
                />
              )}
            </Field>
            <TimeField
              label="Odkryj w momencie filmu (minuty:sekundy)"
              value={draft.reveal.atSeconds}
              onChange={(atSeconds) => update("reveal", { atSeconds })}
              error={errors.revealTime}
              help="W podglądzie nie ma Twojej strony, więc sprawdź to po wklejeniu kodu."
            />
          </Section>

          <fieldset className="space-y-3 border-t border-border pt-4">
            <legend className="float-left mb-3 w-full text-sm font-medium leading-none">Sterowanie filmem</legend>
            {CONTROLS.map(([key, label, help]) => (
              <div key={key} className="clear-both flex items-start gap-2">
                <Checkbox
                  id={`${mainId}-${key}`}
                  aria-describedby={`${mainId}-${key}-help`}
                  checked={draft.controls[key]}
                  onCheckedChange={(v) => update("controls", { [key]: v === true })}
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <Label htmlFor={`${mainId}-${key}`} className="cursor-pointer text-xs">{label}</Label>
                  <p id={`${mainId}-${key}-help`} className="text-xs text-muted-foreground">{help}</p>
                </div>
              </div>
            ))}
          </fieldset>

          <Section
            title="Zdarzenia do Meta Pixel i Google Tag Manager"
            help="Player zgłasza, co robi widz. Działa, jeśli na stronie jest już Pixel lub GTM; niczego nie trzeba tu wklejać."
            checked={draft.events.enabled}
            onCheckedChange={(enabled) => update("events", { enabled })}
          >
            <details className="text-xs">
              <summary className="cursor-pointer rounded py-1 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">Lista zdarzeń</summary>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                {EVENTS.map(([name, meaning]) => (
                  <div key={name} className="contents">
                    <dt className="select-all font-mono">{name}</dt>
                    <dd className="text-muted-foreground">{meaning}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-muted-foreground">W Meta są to zdarzenia niestandardowe. Możesz z nich zbudować grupy odbiorców i konwersje.</p>
            </details>
          </Section>

          <Section
            title="Analityka oglądania"
            help="Pokazuje, w którym momencie widzowie odpadają i ilu klika przycisk. Zbiera losowy numer przeglądarki, bez imion i e-maili. Wyniki są na stronie filmu w zakładce „Analityka”."
            checked={draft.analytics.enabled}
            onCheckedChange={(enabled) => update("analytics", { enabled })}
          />
        </>
      )}

      {(draft.enabled || vsl.saved.enabled) && (
        <p className="flex items-start gap-2 rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
          <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Kod wklejony wcześniej na stronę nie zmieni się sam. Po każdej zmianie skopiuj kod i wklej go ponownie.</span>
        </p>
      )}

      <div role="status" className={cn(vsl.dirty && "sticky bottom-0 z-10")}>
        {vsl.dirty && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-500/50 bg-background px-3 py-2.5 shadow-lg">
            <div className="min-w-0 flex-1 basis-32">
              <p className="text-sm font-medium">Niezapisane zmiany</p>
              {vsl.saveError ? (
                <p className="text-xs text-destructive">Zapis się nie udał. Zmiany nadal tu są, spróbuj ponownie.</p>
              ) : hasErrors ? (
                <p className="text-xs text-destructive">Popraw zaznaczone pola.</p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button type="button" variant="ghost" size="sm" onClick={vsl.discard} disabled={vsl.saving}>Anuluj</Button>
              <Button type="button" size="sm" onClick={handleSave} disabled={vsl.saving}>{vsl.saving ? "Zapisywanie..." : "Zapisz"}</Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default VslSettingsPanel;
