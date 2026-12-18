import { useState, useMemo, useEffect, useRef } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
} from "@/components/ui/collapsible";
import {
  Eye,
  EyeOff,
  ChevronDown,
  ChevronUp,
  Info,
  Code,
  Mail,
  FileText,
  Monitor,
  MessageSquareText,
  Layers,
  Palette,
} from "lucide-react";
import { toast } from "sonner";
import { useBrandSettings } from "@/hooks/useBrandSettings";
import { supabase } from "@/integrations/supabase/client";
import {
  generatePlayerCode,
  generatePopoverCode,
  normalizeDomainList,
  newPlayerUid,
  playerAspect,
  fixedPlayerWidth,
} from "@/lib/embed/generatePlayerCode";

/** Opóźnienie przeładowania podglądu po zmianie ustawień (wpisywanie szerokości nie przeładowuje iframe co znak). */
const PREVIEW_DEBOUNCE_MS = 250;

/**
 * Kopiowanie do schowka. `ready` to praca, która musi się udać PRZED skopiowaniem (zapis ustawień domeny).
 * Safari pozwala pisać do schowka tylko w geście użytkownika, więc po `await` zwykłe writeText() jest odrzucane —
 * dlatego tam, gdzie się da, schowek dostaje obietnicę (ClipboardItem) jeszcze w trakcie kliknięcia.
 * Zwraca "ok", "ready-failed" (nic nie skopiowano, bo `ready` się nie udało) albo "clipboard-failed".
 */
async function copyWhenReady(text: string, ready: Promise<void> | null): Promise<"ok" | "ready-failed" | "clipboard-failed"> {
  let readyFailed = false;
  const gate = (ready ?? Promise.resolve()).catch((e) => {
    readyFailed = true;
    throw e;
  });
  // Bez tego odrzucona obietnica byłaby zgłaszana jako nieobsłużona w gałęzi, która na nią nie czeka.
  gate.catch(() => {});
  const clip = navigator.clipboard;
  if (ready && clip && typeof clip.write === "function" && typeof ClipboardItem !== "undefined") {
    try {
      const item = new ClipboardItem({ "text/plain": gate.then(() => new Blob([text], { type: "text/plain" })) });
      await clip.write([item]);
      return "ok";
    } catch {
      if (readyFailed) return "ready-failed";
      // Starsza przeglądarka bez obietnic w ClipboardItem — próbujemy zwykłą drogą poniżej.
    }
  }
  try {
    await gate;
  } catch {
    return "ready-failed";
  }
  try {
    if (!clip || typeof clip.writeText !== "function") return "clipboard-failed";
    await clip.writeText(text);
    return "ok";
  } catch {
    return "clipboard-failed";
  }
}

const CLIPBOARD_FAILED = "Nie udało się skopiować automatycznie. Zaznacz kod i skopiuj go ręcznie (Ctrl+C).";

interface EmbedDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  videoUrl: string;
  videoId?: string;
  thumbnailUrl: string | null;
  transcription?: string | null;
  storage_path?: string;
  mux_playback_id?: string | null;
  mux_status?: string;
  audio_track_path?: string | null;
  aspect_ratio?: string | null;
  /** Tytuł filmu — używany jako alt postera i aria-label playera w kodzie embed. */
  title?: string | null;
}

const EmbedDialog = ({
  open,
  onOpenChange,
  videoUrl,
  videoId,
  thumbnailUrl,
  transcription,
  storage_path,
  mux_playback_id,
  mux_status,
  audio_track_path,
  aspect_ratio,
  title,
}: EmbedDialogProps) => {
  const [embedTab, setEmbedTab] = useState("inline");
  const [sizeMode, setSizeMode] = useState("responsive");
  const [embedWidth, setEmbedWidth] = useState("640");
  const [embedMethod, setEmbedMethod] = useState("standard");
  const [useLegacy, setUseLegacy] = useState(false);
  const [useOembed, setUseOembed] = useState(false);
  const [injectSeo, setInjectSeo] = useState(true);
  const [showCode, setShowCode] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [allowedDomain, setAllowedDomain] = useState("");
  const [domainRestricted, setDomainRestricted] = useState(false);
  /** Ograniczenie zapisane w bazie dla tego filmu (null = brak albo wyłączone). */
  const [savedDomains, setSavedDomains] = useState<string[] | null>(null);
  const [posterLazy, setPosterLazy] = useState(false);
  const [copying, setCopying] = useState(false);
  /** Użytkownik ruszył już pola domeny — spóźniona odpowiedź z bazy nie może nadpisać tego, co wpisał. */
  const domainTouched = useRef(false);

  const [popoverMode, setPopoverMode] = useState("thumbnail");
  const [popoverWidth, setPopoverWidth] = useState("150");
  const [popoverHeight, setPopoverHeight] = useState("84");
  const [popoverResponsive, setPopoverResponsive] = useState(false);
  const [popoverText, setPopoverText] = useState("Kliknij, aby obejrzeć wideo");

  const { settings: brandSettings } = useBrandSettings();
  const [brandColor, setBrandColor] = useState("#16a34a");
  const [brandIconColor, setBrandIconColor] = useState("#ffffff");
  const [brandProgressColor, setBrandProgressColor] = useState("#ffffff");
  const [brandLogoUrl, setBrandLogoUrl] = useState("");
  const [brandPlayBgColor, setBrandPlayBgColor] = useState("rgba(22,163,74,0.8)");
  const [brandSkipBgColor, setBrandSkipBgColor] = useState("rgba(0,0,0,0.45)");
  const [brandingOpen, setBrandingOpen] = useState(false);

  useEffect(() => {
    if (open) {
      setBrandColor(brandSettings.player_color);
      setBrandIconColor(brandSettings.icon_color);
      setBrandProgressColor(brandSettings.progress_color);
      setBrandLogoUrl(brandSettings.logo_url);
      setBrandPlayBgColor(brandSettings.play_bg_color);
      setBrandSkipBgColor(brandSettings.skip_bg_color);
    }
  }, [open, brandSettings]);

  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const anonKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

  // Po otwarciu wczytujemy zapisane ograniczenie domeny — inaczej dialog zawsze startowałby z odznaczonym polem,
  // a właściciel nie wiedziałby, że film ma już ograniczenie (ani do jakiej domeny).
  useEffect(() => {
    if (!open || !videoId) return;
    let stale = false;
    domainTouched.current = false;
    setSavedDomains(null);
    (async () => {
      try {
        const { data } = await supabase
          .from("video_embed_settings")
          .select("restrict_domain, allowed_domains")
          .eq("video_id", videoId)
          .maybeSingle();
        if (stale) return;
        const domains = data?.restrict_domain ? normalizeDomainList((data.allowed_domains ?? []).join(" ")).domains : [];
        if (!domains.length) return;
        setSavedDomains(domains);
        if (domainTouched.current) return;
        setDomainRestricted(true);
        setAllowedDomain(domains.join(", "));
        setAdvancedOpen(true);
      } catch (e) {
        console.error("Nie udało się wczytać ustawień osadzania", e);
      }
    })();
    return () => {
      stale = true;
    };
  }, [open, videoId]);

  // „Ogranicz do domeny": zapisujemy i porównujemy same hosty (bez https://, www., ścieżki, portu); można podać kilka.
  const domainEntry = useMemo(() => normalizeDomainList(allowedDomain), [allowedDomain]);
  const domainInvalid = domainRestricted && !!domainEntry.invalid;
  const domainMissing = domainRestricted && !domainEntry.invalid && !domainEntry.domains.length;
  const restrictActive = domainRestricted && !domainEntry.invalid && domainEntry.domains.length > 0 && !!videoId;
  const domainsText = domainEntry.domains.join(", ");
  const isPlayerTab = embedTab === "inline" || embedTab === "llm";

  // Stałe id kontenera na czas pracy z filmem: te same ustawienia dają ten sam kod (podgląd nie przeładowuje się bez potrzeby).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- nowe id celowo tylko przy zmianie filmu
  const playerUid = useMemo(() => newPlayerUid(), [videoId]);

  const [embedCode, previewCode] = useMemo(() => {
    if (isPlayerTab) {
      const audioPublicUrl = audio_track_path
        ? `${supabaseUrl}/storage/v1/object/public/audio-tracks/${audio_track_path}`
        : null;
      const build = (skipDomainCheck: boolean) =>
        generatePlayerCode({
          brandColor,
          brandIconColor,
          brandProgressColor,
          brandLogoUrl,
          brandPlayBgColor,
          brandSkipBgColor,
          sizeMode,
          embedWidth,
          videoId: videoId || "",
          supabaseUrl,
          anonKey,
          thumbnailUrl,
          skipDomainCheck,
          storagePath: storage_path || "",
          muxPlaybackId: mux_playback_id,
          muxStatus: mux_status,
          audioTrackUrl: audioPublicUrl,
          aspectRatio: aspect_ratio,
          title,
          uid: playerUid,
          posterLoading: posterLazy ? "lazy" : "high",
        });
      const code = build(!restrictActive);
      // Podgląd działa w ramce bez domeny (srcdoc), więc bramka zawsze by go odrzuciła komunikatem
      // „Ten film nie jest dostępny na tej stronie". Pokazujemy ten sam player bez sprawdzania domeny.
      return [code, restrictActive ? build(true) : code];
    }
    if (embedTab === "popover") {
      const code = generatePopoverCode({
        videoUrl,
        thumbnailUrl,
        muxPlaybackId: mux_playback_id,
        muxStatus: mux_status,
        mode: popoverMode,
        width: popoverWidth,
        height: popoverHeight,
        responsive: popoverResponsive,
        text: popoverText,
      });
      return [code, code];
    }
    return ["", ""];
  }, [
    isPlayerTab, embedTab, sizeMode, embedWidth, videoUrl, thumbnailUrl, videoId,
    popoverMode, popoverWidth, popoverHeight, popoverResponsive, popoverText,
    restrictActive, playerUid, posterLazy,
    brandColor, brandIconColor, brandProgressColor, brandLogoUrl, brandPlayBgColor, brandSkipBgColor,
    supabaseUrl, anonKey, mux_playback_id, mux_status, storage_path, audio_track_path, aspect_ratio, title,
  ]);

  const sameDomains = (a: string[] | null, b: string[]) => !!a && a.length === b.length && a.every((d, i) => d === b[i]);

  const handleCopy = async () => {
    if (copying || !embedCode) return;
    if (isPlayerTab && domainInvalid) {
      toast.error(`Nieprawidłowa domena: „${domainEntry.invalid}”. Wpisz sam adres, np. mojastrona.pl`);
      return;
    }
    if (isPlayerTab && domainMissing) {
      setAdvancedOpen(true);
      toast.error("Wpisz domenę, na której film ma działać, albo odznacz „Ogranicz do domeny”.");
      return;
    }
    const domains = domainEntry.domains;
    // Zapis jest potrzebny tylko wtedy, gdy kopiowany kod używa bramki, a w bazie jest co innego niż w polu.
    const needSave = isPlayerTab && restrictActive && !!videoId && !sameDomains(savedDomains, domains);
    const save = needSave
      ? (async () => {
          const { error } = await supabase
            .from("video_embed_settings")
            .upsert({ video_id: videoId, restrict_domain: true, allowed_domains: domains }, { onConflict: "video_id" });
          if (error) throw error;
          setSavedDomains(domains);
        })()
      : null;
    setCopying(true);
    const result = await copyWhenReady(embedCode, save);
    setCopying(false);
    if (result === "ready-failed") {
      toast.error("Nie udało się zapisać ograniczenia domeny, więc kod nie został skopiowany. Spróbuj ponownie.");
      return;
    }
    if (result === "clipboard-failed") {
      setShowCode(true);
      toast.error(CLIPBOARD_FAILED);
      return;
    }
    if (isPlayerTab && restrictActive) {
      toast.success("Kod skopiowany do schowka", { description: `Film zadziała tylko na: ${domainsText}` });
    } else {
      toast.success("Kod skopiowany do schowka");
    }
  };

  /** Świadome wyłączenie ograniczenia — osobna akcja; samo skopiowanie kodu nigdy nie zdejmuje ochrony z wklejonych już embedów. */
  const handleDisableRestriction = async () => {
    if (!videoId) return;
    const { error } = await supabase
      .from("video_embed_settings")
      .update({ restrict_domain: false })
      .eq("video_id", videoId);
    if (error) {
      toast.error("Nie udało się wyłączyć ograniczenia domeny. Spróbuj ponownie.");
      return;
    }
    setSavedDomains(null);
    toast.success("Ograniczenie domeny wyłączone — film działa na każdej stronie.");
  };

  const handleCopyTranscript = async () => {
    const result = await copyWhenReady(transcription || "", null);
    if (result === "ok") toast.success("Transkrypcja skopiowana");
    else toast.error("Nie udało się skopiować automatycznie. Zaznacz tekst i skopiuj go ręcznie (Ctrl+C).");
  };

  const [aspectW, aspectH] = playerAspect(aspect_ratio);
  const fixedWidth = fixedPlayerWidth(embedWidth);
  const fixedHeight = Math.round(((fixedWidth || 640) * aspectH) / aspectW);

  const handleBrandColorChange = (color: string) => {
    setBrandColor(color);
    const r = parseInt(color.slice(1, 3), 16);
    const g = parseInt(color.slice(3, 5), 16);
    const b = parseInt(color.slice(5, 7), 16);
    setBrandPlayBgColor(`rgba(${r},${g},${b},0.8)`);
  };

  const brandingJsx = (
    <Collapsible open={brandingOpen} onOpenChange={setBrandingOpen}>
      <CollapsibleTrigger className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors w-full py-2">
        {brandingOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        <Palette className="h-4 w-4" />
        Branding
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-2">
        <div className="space-y-1.5">
          <Label className="text-xs">URL logo</Label>
          <Input value={brandLogoUrl} onChange={(e) => setBrandLogoUrl(e.target.value)} placeholder="https://example.com/logo.png" className="h-8 text-xs" />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-xs">Pasek kontrolny</Label>
            <div className="flex items-center gap-1.5">
              <input type="color" value={brandColor} onChange={(e) => handleBrandColorChange(e.target.value)} className="w-7 h-7 rounded cursor-pointer border border-border" />
              <span className="text-[10px] text-muted-foreground font-mono">{brandColor}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Ikony</Label>
            <div className="flex items-center gap-1.5">
              <input type="color" value={brandIconColor} onChange={(e) => setBrandIconColor(e.target.value)} className="w-7 h-7 rounded cursor-pointer border border-border" />
              <span className="text-[10px] text-muted-foreground font-mono">{brandIconColor}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Postęp</Label>
            <div className="flex items-center gap-1.5">
              <input type="color" value={brandProgressColor} onChange={(e) => setBrandProgressColor(e.target.value)} className="w-7 h-7 rounded cursor-pointer border border-border" />
              <span className="text-[10px] text-muted-foreground font-mono">{brandProgressColor}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Tło play</Label>
            <div className="flex items-center gap-1.5">
              <input type="color" value={brandColor} onChange={(e) => { const c = e.target.value; const r = parseInt(c.slice(1,3),16); const g = parseInt(c.slice(3,5),16); const b = parseInt(c.slice(5,7),16); setBrandPlayBgColor(`rgba(${r},${g},${b},0.8)`); }} className="w-7 h-7 rounded cursor-pointer border border-border" />
              <span className="text-[10px] text-muted-foreground font-mono truncate">{brandPlayBgColor}</span>
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs">Tło skip</Label>
            <div className="flex items-center gap-1.5">
              <input type="color" value={brandSkipBgColor.startsWith("rgba") ? "#000000" : brandSkipBgColor} onChange={(e) => { const c = e.target.value; const r = parseInt(c.slice(1,3),16); const g = parseInt(c.slice(3,5),16); const b = parseInt(c.slice(5,7),16); setBrandSkipBgColor(`rgba(${r},${g},${b},0.45)`); }} className="w-7 h-7 rounded cursor-pointer border border-border" />
              <span className="text-[10px] text-muted-foreground font-mono truncate">{brandSkipBgColor}</span>
            </div>
          </div>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );

  const sizeOptionsJsx = (
    <div className="space-y-2">
      <Label className="text-sm font-medium">Rozmiar</Label>
      <RadioGroup value={sizeMode} onValueChange={setSizeMode} className="space-y-2">
        <div className="flex items-start gap-2">
          <RadioGroupItem value="responsive" id="size-responsive" className="mt-0.5" />
          <div>
            <Label htmlFor="size-responsive" className="font-medium cursor-pointer text-sm">
              Responsywny
              <span className="ml-1.5 text-[10px] text-emerald-600 bg-emerald-50 px-1 py-0.5 rounded">Zalecany</span>
            </Label>
            <p className="text-xs text-muted-foreground">Dostosuje się do kontenera.</p>
          </div>
        </div>
        <div className="flex items-start gap-2">
          <RadioGroupItem value="fixed" id="size-fixed" className="mt-0.5" />
          <div>
            <Label htmlFor="size-fixed" className="font-medium cursor-pointer text-sm">Stały rozmiar</Label>
            {sizeMode === "fixed" && (
              <div className="mt-1.5 space-y-1">
                <div className="flex items-center gap-1.5">
                  <Input type="number" min={120} max={7680} value={embedWidth} onChange={(e) => setEmbedWidth(e.target.value)} aria-label="Szerokość playera w pikselach" className="w-20 h-7 text-xs" />
                  <span className="text-xs text-muted-foreground">× {fixedHeight} px</span>
                </div>
                {fixedWidth ? (
                  <p className="text-[11px] text-muted-foreground">Wysokość wynika z proporcji filmu ({aspectW}:{aspectH}). Na węższym ekranie player sam się zmniejszy.</p>
                ) : (
                  <p className="text-[11px] text-destructive">Szerokość musi mieć co najmniej 120 px — kod użyje 640 px.</p>
                )}
              </div>
            )}
          </div>
        </div>
      </RadioGroup>
    </div>
  );

  const soonBadge = <span className="ml-1.5 text-[10px] bg-muted px-1 py-0.5 rounded">Wkrótce</span>;

  const advancedOptionsJsx = (
    <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
      <CollapsibleTrigger className="flex items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground transition-colors w-full py-2">
        {advancedOpen ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        Zaawansowane
      </CollapsibleTrigger>
      <CollapsibleContent className="space-y-3 pt-2">
        <div>
          <Label className="text-sm font-medium mb-1.5 block">Metoda osadzania</Label>
          <RadioGroup value={embedMethod} onValueChange={setEmbedMethod} className="space-y-1.5">
            <div className="flex items-start gap-2">
              <RadioGroupItem value="standard" id="method-standard" className="mt-0.5" />
              <Label htmlFor="method-standard" className="font-medium cursor-pointer text-sm">
                Standardowy
                <span className="ml-1.5 text-[10px] text-emerald-600 bg-emerald-50 px-1 py-0.5 rounded">Zalecany</span>
              </Label>
            </div>
            <div className="flex items-start gap-2">
              <RadioGroupItem value="fallback" id="method-fallback" className="mt-0.5" disabled />
              <Label htmlFor="method-fallback" className="font-medium text-sm text-muted-foreground">
                Fallback (iframe)
                {soonBadge}
              </Label>
            </div>
          </RadioGroup>
        </div>
        <Separator />
        <div className="space-y-2">
          {/* Opcje jeszcze nie mają wpływu na kod — wyłączone, żeby nie udawały działania. */}
          <div className="flex items-center gap-2">
            <Checkbox id="legacy" checked={useLegacy} onCheckedChange={(v) => setUseLegacy(v === true)} disabled />
            <Label htmlFor="legacy" className="text-xs text-muted-foreground">Starszy kod embed{soonBadge}</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="oembed" checked={useOembed} onCheckedChange={(v) => setUseOembed(v === true)} disabled />
            <Label htmlFor="oembed" className="text-xs text-muted-foreground">oEmbed URL{soonBadge}</Label>
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="seo" checked={injectSeo} onCheckedChange={(v) => setInjectSeo(v === true)} disabled />
            <Label htmlFor="seo" className="text-xs text-muted-foreground">Metadane SEO{soonBadge}</Label>
          </div>
        </div>
        <Separator />
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Checkbox id="poster-lazy" checked={posterLazy} onCheckedChange={(v) => setPosterLazy(v === true)} />
            <Label htmlFor="poster-lazy" className="text-xs cursor-pointer">Player jest daleko w dole strony</Label>
          </div>
          <p className="text-[11px] text-muted-foreground">Miniatura wczyta się dopiero przy przewijaniu. Zostaw odznaczone, gdy film widać zaraz po wejściu na stronę.</p>
        </div>
        <Separator />
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <Checkbox
              id="domain-restrict"
              checked={domainRestricted}
              disabled={!videoId}
              onCheckedChange={(v) => {
                domainTouched.current = true;
                setDomainRestricted(v === true);
              }}
            />
            <Label htmlFor="domain-restrict" className="text-xs cursor-pointer">Ogranicz do domeny</Label>
          </div>
          {domainRestricted && (
            <Input
              value={allowedDomain}
              onChange={(e) => {
                domainTouched.current = true;
                setAllowedDomain(e.target.value);
              }}
              placeholder="np. mojastrona.pl"
              aria-label="Dozwolone domeny"
              aria-invalid={domainInvalid || domainMissing}
              className="h-7 text-xs"
            />
          )}
          {domainRestricted && !domainInvalid && !domainMissing && (
            <p className="text-[11px] text-muted-foreground">Kilka domen oddziel przecinkami. Subdomeny (np. sklep.mojastrona.pl) działają automatycznie.</p>
          )}
          {domainMissing && (
            <p className="text-[11px] text-destructive">Wpisz domenę, na której film ma działać — bez niej nie skopiujemy kodu z ograniczeniem.</p>
          )}
          {domainInvalid && (
            <p className="text-[11px] text-destructive">Nieprawidłowa domena: „{domainEntry.invalid}”. Wpisz sam adres, np. mojastrona.pl</p>
          )}
          {restrictActive && domainsText !== allowedDomain.trim() && (
            <p className="text-[11px] text-muted-foreground">Zostanie zapisane jako: {domainsText}</p>
          )}
          {savedDomains && (
            <div className="rounded-md bg-muted px-2 py-1.5 text-[11px] text-muted-foreground space-y-1">
              <p>Zapisane ograniczenie tego filmu: {savedDomains.join(", ")}. Dotyczy też kodów wklejonych wcześniej.</p>
              {!domainRestricted && (
                <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-[11px]" onClick={handleDisableRestriction}>
                  Wyłącz ograniczenie dla tego filmu
                </Button>
              )}
            </div>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );

  const placeholderJsx = (label: string) => (
    <div className="flex flex-col items-center justify-center py-12 text-muted-foreground gap-2">
      <Mail className="h-8 w-8" />
      <p className="text-sm font-medium">{label}</p>
      <p className="text-xs">Wkrótce dostępne</p>
    </div>
  );

  const leftColumnContent = () => {
    if (embedTab === "inline") {
      return (
        <div className="space-y-3">
          {brandingJsx}
          <Separator />
          {sizeOptionsJsx}
          <Separator />
          {advancedOptionsJsx}
        </div>
      );
    }
    if (embedTab === "popover") {
      return (
        <RadioGroup value={popoverMode} onValueChange={setPopoverMode} className="space-y-3">
          <div className="flex items-start gap-2">
            <RadioGroupItem value="thumbnail" id="pop-thumb" className="mt-0.5" />
            <div className="space-y-2">
              <Label htmlFor="pop-thumb" className="font-medium cursor-pointer text-sm">Miniaturka</Label>
              {popoverMode === "thumbnail" && (
                <div className="space-y-2">
                  <div className="flex items-center gap-1.5">
                    <Input type="number" value={popoverWidth} onChange={(e) => setPopoverWidth(e.target.value)} className="w-16 h-7 text-xs" />
                    <span className="text-xs text-muted-foreground">×</span>
                    <Input type="number" value={popoverHeight} onChange={(e) => setPopoverHeight(e.target.value)} className="w-16 h-7 text-xs" />
                    <span className="text-xs text-muted-foreground">px</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Checkbox id="pop-responsive" checked={popoverResponsive} onCheckedChange={(v) => setPopoverResponsive(v === true)} />
                    <Label htmlFor="pop-responsive" className="text-xs cursor-pointer">Responsywny</Label>
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-start gap-2">
            <RadioGroupItem value="textlink" id="pop-text" className="mt-0.5" />
            <div className="space-y-2">
              <Label htmlFor="pop-text" className="font-medium cursor-pointer text-sm">Link tekstowy</Label>
              {popoverMode === "textlink" && (
                <Input value={popoverText} onChange={(e) => setPopoverText(e.target.value)} className="h-7 text-xs" placeholder="Tekst linku..." />
              )}
            </div>
          </div>
        </RadioGroup>
      );
    }
    if (embedTab === "llm") {
      return (
        <div className="space-y-3">
          {sizeOptionsJsx}
        </div>
      );
    }
    if (embedTab === "email") {
      return placeholderJsx("Osadzanie w emailach");
    }
    if (embedTab === "transcript") {
      return transcription ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">Skopiuj transkrypcję do osadzenia na stronie:</p>
          <div className="bg-muted rounded-md p-3 max-h-[300px] overflow-y-auto">
            <pre className="text-xs whitespace-pre-wrap select-all">{transcription}</pre>
          </div>
          <Button size="sm" variant="outline" onClick={handleCopyTranscript}>
            Kopiuj transkrypcję
          </Button>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center py-12 text-muted-foreground gap-2">
          <FileText className="h-8 w-8" />
          <p className="text-sm font-medium">Brak transkrypcji</p>
          <p className="text-xs">Najpierw wykonaj transkrypcję na stronie wideo</p>
        </div>
      );
    }
    return null;
  };

  // Podgląd przeładowuje się chwilę po ostatniej zmianie (nie po każdym wpisanym znaku).
  const [shownPreview, setShownPreview] = useState(previewCode);
  useEffect(() => {
    const timer = setTimeout(() => setShownPreview(previewCode), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [previewCode]);

  const previewSrcDoc = useMemo(() => {
    return `<!DOCTYPE html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#f5f5f5;font-family:sans-serif;padding:20px;box-sizing:border-box;}body>div{width:100%;max-width:800px;}</style></head><body>${shownPreview}</body></html>`;
  }, [shownPreview]);

  const rightColumnContent = () => {
    if (showCode) {
      return (
        <div className="flex-1 min-h-0 overflow-auto">
          <div className="bg-muted rounded-md p-4 h-full">
            <code className="text-xs break-all whitespace-pre-wrap select-all">{embedCode}</code>
          </div>
        </div>
      );
    }

    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {/* Browser mockup */}
        <div className="rounded-lg overflow-hidden border border-border flex flex-col flex-1 min-h-0">
          <div className="bg-muted/60 px-3 py-2 flex items-center gap-2 border-b border-border shrink-0">
            <div className="flex gap-1.5">
              <div className="w-2.5 h-2.5 rounded-full bg-red-400" />
              <div className="w-2.5 h-2.5 rounded-full bg-yellow-400" />
              <div className="w-2.5 h-2.5 rounded-full bg-green-400" />
            </div>
            <div className="bg-background px-3 py-1 rounded text-[11px] text-muted-foreground flex-1 truncate">
              https://your-site.com/page
            </div>
          </div>
          {/* Bez allow-same-origin: kod podglądu nie ma dostępu do sesji i danych panelu. */}
          <iframe
            sandbox="allow-scripts"
            allowFullScreen
            srcDoc={previewSrcDoc}
            className="w-full flex-1 border-none bg-neutral-100"
            style={{ minHeight: "200px" }}
            title="Podgląd embed"
          />
        </div>
        {isPlayerTab && restrictActive && (
          <p className="mt-2 text-[11px] text-muted-foreground shrink-0">
            Podgląd pomija ograniczenie domeny. Po wklejeniu kodu film zadziała tylko na: {domainsText}.
          </p>
        )}
      </div>
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-6xl h-[90vh] flex flex-col p-0 gap-0">
        {/* Header */}
        <div className="px-6 pt-5 pb-3 space-y-2 shrink-0">
          <DialogHeader>
            <DialogTitle className="text-xl">Osadź media</DialogTitle>
            <DialogDescription>Wybierz sposób osadzania i dostosuj wygląd.</DialogDescription>
          </DialogHeader>
          <div className="flex items-start gap-2 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 rounded-md px-3 py-2 text-xs">
            <Info className="h-4 w-4 shrink-0 mt-0.5" />
            <span>Standardowe osadzanie inline jest najlepsze dla większości platform CMS.</span>
          </div>
        </div>

        {/* Tabs header */}
        <Tabs value={embedTab} onValueChange={setEmbedTab} className="flex-1 flex flex-col min-h-0">
          <div className="px-6 shrink-0">
            <TabsList className="w-full bg-transparent border-b border-border rounded-none h-auto p-0 gap-0">
              <TabsTrigger value="inline" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-4 py-2 text-sm">
                <Monitor className="h-4 w-4 mr-1.5" />Inline
              </TabsTrigger>
              <TabsTrigger value="popover" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-4 py-2 text-sm">
                <Layers className="h-4 w-4 mr-1.5" />Popover
              </TabsTrigger>
              <TabsTrigger value="llm" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-4 py-2 text-sm">
                <MessageSquareText className="h-4 w-4 mr-1.5" />LLM
              </TabsTrigger>
              <TabsTrigger value="email" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-4 py-2 text-sm">
                <Mail className="h-4 w-4 mr-1.5" />Email
              </TabsTrigger>
              <TabsTrigger value="transcript" className="rounded-none border-b-2 border-transparent data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none px-4 py-2 text-sm">
                <FileText className="h-4 w-4 mr-1.5" />Transkrypcja
              </TabsTrigger>
            </TabsList>
          </div>

          {/* Two-column body */}
          <div className="flex-1 min-h-0 grid grid-cols-5 gap-0">
            {/* Left: settings */}
            <div className="col-span-2 border-r border-border overflow-y-auto p-4">
              {leftColumnContent()}
            </div>

            {/* Right: live preview / code */}
            <div className="col-span-3 p-4 flex flex-col min-h-0">
              {rightColumnContent()}
            </div>
          </div>
        </Tabs>

        {/* Footer */}
        <div className="border-t border-border px-6 py-3 flex items-center justify-between shrink-0">
          <Button
            variant={showCode ? "secondary" : "ghost"}
            size="sm"
            onClick={() => setShowCode(!showCode)}
            className="text-muted-foreground"
          >
            {showCode ? <EyeOff className="h-4 w-4 mr-1.5" /> : <Eye className="h-4 w-4 mr-1.5" />}
            {showCode ? "Podgląd" : "Pokaż kod"}
          </Button>
          <Button
            size="sm"
            onClick={handleCopy}
            disabled={!embedCode || copying}
            title={embedCode ? undefined : "Ta zakładka nie ma kodu do skopiowania"}
          >
            <Code className="h-4 w-4 mr-1.5" />
            Kopiuj kod
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default EmbedDialog;
