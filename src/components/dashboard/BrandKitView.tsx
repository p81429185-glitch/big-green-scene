import { useState, useRef } from "react";
import { useBrandSettings } from "@/hooks/useBrandSettings";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ColorPicker } from "@/components/ui/color-picker";
import PlayerPreviewMock from "@/components/brand/PlayerPreviewMock";
import BrandUnsavedBar from "@/components/brand/BrandUnsavedBar";
import { brandColorValue } from "@/lib/color";
import { Upload, Trash2, Pencil } from "lucide-react";
import { toast } from "sonner";

const FONT_OPTIONS = ["Inter", "Roboto", "Open Sans", "Lato", "Montserrat", "Poppins"];

const COLOR_FIELDS = [
  { key: "player_color" as const, label: "Player Color", desc: "Kolor paska kontrolnego" },
  { key: "icon_color" as const, label: "Icon Color", desc: "Kolor ikon i przycisków" },
  { key: "progress_color" as const, label: "Progress Color", desc: "Kolor paska postępu" },
  { key: "play_bg_color" as const, label: "Play BG Color", desc: "Tło przycisku play" },
  { key: "skip_bg_color" as const, label: "Skip BG Color", desc: "Tło przycisków skip 15s" },
];

const BrandKitView = () => {
  // `settings` zawiera zmiany robocze, więc próbki i podgląd zmieniają się w trakcie wybierania koloru.
  const { settings, savedSettings, previewSetting, updateSetting, uploadLogo, removeLogo } = useBrandSettings();
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    const url = await uploadLogo(file);
    if (url) {
      updateSetting("logo_url", url);
      toast.success("Logo przesłane");
    } else {
      toast.error("Błąd przesyłania logo");
    }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = "";
  };

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h2 className="text-2xl font-bold text-foreground">Brand Kit</h2>
        <p className="text-muted-foreground text-sm mt-1">
          Skonfiguruj globalny branding dla wszystkich embedów. Zmiany widać od razu w podglądzie, a po kliknięciu „Zapisz” zostaną zastosowane w playerze.
        </p>
      </div>

      {/* LOGOS */}
      <section className="space-y-4">
        <h3 className="text-lg font-semibold text-foreground">Logos</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          {settings.logo_url ? (
            <Card className="relative group flex items-center justify-center p-6 bg-muted/30">
              <img src={settings.logo_url} alt="Logo" className="max-h-20 max-w-full object-contain" />
              <div className="absolute top-2 right-2 flex gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 transition-opacity">
                <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Zmień logo" onClick={() => fileRef.current?.click()}>
                  <Pencil className="h-3.5 w-3.5" />
                </Button>
                <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label="Usuń logo" onClick={() => { removeLogo(); toast.success("Logo usunięte"); }}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </div>
            </Card>
          ) : null}

          <Card
            className="flex flex-col items-center justify-center p-6 border-2 border-dashed border-border hover:border-primary/50 cursor-pointer transition-colors min-h-[120px]"
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? (
              <p className="text-sm text-muted-foreground">Przesyłanie...</p>
            ) : (
              <>
                <div className="w-10 h-10 rounded-full bg-muted flex items-center justify-center mb-2">
                  <Upload className="h-5 w-5 text-muted-foreground" />
                </div>
                <span className="text-sm font-medium text-foreground">Upload</span>
                <span className="text-xs text-muted-foreground mt-0.5">SVG, PNG, JPG</span>
              </>
            )}
          </Card>
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
      </section>

      {/* COLORS */}
      <section className="space-y-4">
        <h3 className="text-lg font-semibold text-foreground">Colors</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {COLOR_FIELDS.map((field) => {
            const colorVal = settings[field.key];
            const changed = colorVal !== savedSettings[field.key];
            return (
              <ColorPicker
                key={field.key}
                label={field.label}
                value={colorVal}
                onChange={(hex) => previewSetting(field.key, brandColorValue(field.key, hex))}
                preview={<PlayerPreviewMock compact colors={settings} logoUrl={settings.logo_url} fontFamily={settings.font_family} />}
              >
                <button
                  type="button"
                  aria-label={`Zmień kolor: ${field.label} (${field.desc})`}
                  className="group relative flex h-full flex-col items-stretch justify-start overflow-hidden rounded-lg border bg-card text-left text-card-foreground shadow-sm outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
                >
                  <div data-color-swatch={field.key} className="h-20 w-full shrink-0" style={{ background: colorVal }} />
                  <div className="p-3 space-y-1">
                    <p className="text-sm font-medium text-foreground">{field.label}</p>
                    <p className="text-xs text-muted-foreground font-mono break-all">{colorVal}</p>
                    {changed && <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">Niezapisane</p>}
                  </div>
                  <span
                    aria-hidden="true"
                    className="absolute top-2 right-2 h-7 w-7 rounded-md bg-background/80 backdrop-blur flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-visible:opacity-100 transition-opacity"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </span>
                </button>
              </ColorPicker>
            );
          })}
        </div>
      </section>

      {/* FONTS */}
      <section className="space-y-4">
        <h3 className="text-lg font-semibold text-foreground">Fonts</h3>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
          <Card className="p-4 space-y-2">
            <p className="text-sm font-medium text-foreground">Czcionka playera</p>
            <Select value={settings.font_family} onValueChange={(v) => previewSetting("font_family", v)}>
              <SelectTrigger className="h-9" aria-label="Czcionka playera">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FONT_OPTIONS.map((f) => (
                  <SelectItem key={f} value={f}>{f}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-2xl mt-2" style={{ fontFamily: settings.font_family }}>
              Aa Bb Cc 123
            </p>
          </Card>
        </div>
      </section>

      {/* LIVE PREVIEW */}
      <section className="space-y-4">
        <h3 className="text-lg font-semibold text-foreground">Podgląd playera</h3>
        <PlayerPreviewMock
          colors={settings}
          logoUrl={settings.logo_url}
          fontFamily={settings.font_family}
          className="max-w-lg"
        />
      </section>

      <BrandUnsavedBar className="sticky bottom-4 z-30" />
    </div>
  );
};

export default BrandKitView;
