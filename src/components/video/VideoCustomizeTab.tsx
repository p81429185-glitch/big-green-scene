import { useRef, useState } from "react";
import { useBrandSettings } from "@/hooks/useBrandSettings";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ColorPicker } from "@/components/ui/color-picker";
import PlayerPreviewMock from "@/components/brand/PlayerPreviewMock";
import BrandUnsavedBar from "@/components/brand/BrandUnsavedBar";
import { brandColorValue } from "@/lib/color";
import { Upload, Trash2, Pencil } from "lucide-react";
import { toast } from "sonner";

const FONT_OPTIONS = ["Inter", "Roboto", "Open Sans", "Lato", "Montserrat", "Poppins"];

const COLOR_FIELDS = [
  { key: "player_color" as const, label: "Pasek kontrolny" },
  { key: "icon_color" as const, label: "Ikony" },
  { key: "progress_color" as const, label: "Postęp" },
  { key: "play_bg_color" as const, label: "Tło play" },
  { key: "skip_bg_color" as const, label: "Tło skip 15s" },
] as const;

const VideoCustomizeTab = () => {
  // `settings` zawiera zmiany robocze — player pod spodem przemalowuje się w trakcie wybierania koloru.
  const { settings, previewSetting, updateSetting, uploadLogo, removeLogo } = useBrandSettings();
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
    <div className="space-y-6 py-4">
      {/* Logo */}
      <section className="space-y-2">
        <Label className="text-sm font-semibold">Logo</Label>
        <div className="flex items-center gap-3">
          {settings.logo_url ? (
            <div className="flex items-center gap-2">
              <img src={settings.logo_url} alt="Logo" className="h-8 max-w-[120px] object-contain rounded border border-border p-1" />
              <Button variant="ghost" size="icon" className="h-7 w-7" aria-label="Zmień logo" onClick={() => fileRef.current?.click()}>
                <Pencil className="h-3.5 w-3.5" />
              </Button>
              <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" aria-label="Usuń logo" onClick={() => { removeLogo(); toast.success("Logo usunięte"); }}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </div>
          ) : (
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={uploading}>
              <Upload className="h-4 w-4 mr-1.5" />
              {uploading ? "Przesyłanie..." : "Prześlij logo"}
            </Button>
          )}
        </div>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleLogoUpload} />
      </section>

      {/* Colors */}
      <section className="space-y-2">
        <Label className="text-sm font-semibold">Kolory</Label>
        <div className="grid grid-cols-2 gap-3">
          {COLOR_FIELDS.map((field) => (
            <ColorPicker
              key={field.key}
              label={field.label}
              value={settings[field.key]}
              onChange={(hex) => previewSetting(field.key, brandColorValue(field.key, hex))}
              preview={<PlayerPreviewMock compact colors={settings} logoUrl={settings.logo_url} fontFamily={settings.font_family} />}
            >
              <button
                type="button"
                aria-label={`Zmień kolor: ${field.label}`}
                className="flex min-h-[40px] items-center gap-2 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                <span
                  data-color-swatch={field.key}
                  className="w-8 h-8 rounded-md border border-border shrink-0"
                  style={{ background: settings[field.key] }}
                />
                <span className="text-xs text-muted-foreground">{field.label}</span>
              </button>
            </ColorPicker>
          ))}
        </div>
      </section>

      {/* Font */}
      <section className="space-y-2">
        <Label className="text-sm font-semibold">Czcionka</Label>
        <Select value={settings.font_family} onValueChange={(v) => previewSetting("font_family", v)}>
          <SelectTrigger className="h-9 w-full max-w-[200px]" aria-label="Czcionka">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {FONT_OPTIONS.map((f) => (
              <SelectItem key={f} value={f}>{f}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </section>

      <BrandUnsavedBar className="sticky bottom-4 z-30" />
    </div>
  );
};

export default VideoCustomizeTab;
