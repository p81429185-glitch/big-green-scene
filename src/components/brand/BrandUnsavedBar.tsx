import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useBrandSettings } from "@/hooks/useBrandSettings";

/**
 * Pasek „Niezapisane zmiany" dla edytorów brandingu (Brand Kit, zakładka „Dostosuj").
 *
 * Kolory i czcionka zmieniają się w podglądzie od razu, a do bazy trafiają dopiero po „Zapisz".
 * Komponent żyje razem z edytorem: wyjście z widoku bez zapisu odrzuca zmiany robocze,
 * żeby player nie został w kolorach, których nikt nie zatwierdził.
 */
const BrandUnsavedBar = ({ className }: { className?: string }) => {
  const { hasUnsavedChanges, commitPreview, discardPreview, saving } = useBrandSettings();

  const dirty = useRef(hasUnsavedChanges);
  const discard = useRef(discardPreview);
  useEffect(() => {
    dirty.current = hasUnsavedChanges;
    discard.current = discardPreview;
  }, [hasUnsavedChanges, discardPreview]);

  useEffect(
    () => () => {
      if (!dirty.current) return;
      discard.current();
      toast.info("Niezapisane zmiany wyglądu zostały odrzucone.");
    },
    [],
  );

  // Zamknięcie karty / odświeżenie z niezapisanymi zmianami — przeglądarka zapyta o potwierdzenie.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [hasUnsavedChanges]);

  const handleSave = async () => {
    const ok = await commitPreview();
    if (ok) toast.success("Zapisano wygląd playera");
    else toast.error("Nie udało się zapisać zmian. Spróbuj ponownie.");
  };

  return (
    <div role="status" aria-live="polite" className={cn(hasUnsavedChanges && className)}>
      {hasUnsavedChanges && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-amber-500/50 bg-background/95 px-4 py-3 shadow-lg backdrop-blur">
          <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full bg-amber-500" />
          <div className="min-w-0 flex-1 basis-40">
            <p className="text-sm font-medium text-foreground">Niezapisane zmiany</p>
            <p className="text-xs text-muted-foreground">Podgląd pokazuje nowy wygląd. Zapisz, żeby zastosować go w playerze.</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={discardPreview} disabled={saving}>
              Anuluj
            </Button>
            <Button type="button" size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "Zapisywanie..." : "Zapisz"}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};

export default BrandUnsavedBar;
