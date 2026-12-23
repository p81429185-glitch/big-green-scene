import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";

export interface BrandSettings {
  logo_url: string;
  player_color: string;
  icon_color: string;
  progress_color: string;
  play_bg_color: string;
  skip_bg_color: string;
  font_family: string;
}

const STORAGE_KEY = "brand_settings";

const DEFAULT_SETTINGS: BrandSettings = {
  logo_url: "",
  player_color: "#16a34a",
  icon_color: "#ffffff",
  progress_color: "#ffffff",
  play_bg_color: "rgba(22,163,74,0.8)",
  skip_bg_color: "rgba(0,0,0,0.45)",
  font_family: "Inter",
};

interface BrandSettingsContextValue {
  /**
   * Ustawienia do wyświetlania: zapisane + zmiany robocze z `previewSetting`.
   * Player i próbki czytają to pole, więc zmieniają się na żywo, zanim cokolwiek trafi do bazy.
   */
  settings: BrandSettings;
  /** Ostatnio zapisane ustawienia (bez zmian roboczych). */
  savedSettings: BrandSettings;
  /** Zmiana widoczna tylko w podglądzie — bez zapisu do bazy i localStorage. */
  previewSetting: <K extends keyof BrandSettings>(key: K, value: BrandSettings[K]) => void;
  /** Czy podgląd różni się od zapisanych ustawień. */
  hasUnsavedChanges: boolean;
  /** Zapisuje zmiany robocze jednym zapisem. `false` = zapis się nie udał (zmiany zostają jako robocze). */
  commitPreview: () => Promise<boolean>;
  /** Odrzuca zmiany robocze — podgląd wraca do zapisanych ustawień. */
  discardPreview: () => void;
  saveSettings: (updated: BrandSettings) => void;
  /** Natychmiastowy zapis jednego pola (logo). Kolory i czcionka idą przez `previewSetting` + `commitPreview`. */
  updateSetting: <K extends keyof BrandSettings>(key: K, value: BrandSettings[K]) => void;
  uploadLogo: (file: File) => Promise<string | null>;
  removeLogo: () => void;
  saving: boolean;
  loaded: boolean;
}

const BrandSettingsContext = createContext<BrandSettingsContextValue | null>(null);

function readStored(): BrandSettings {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored ? { ...DEFAULT_SETTINGS, ...JSON.parse(stored) } : DEFAULT_SETTINGS;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function writeStored(settings: BrandSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // brak miejsca / tryb prywatny — pamięć podręczna jest tylko przyspieszeniem
  }
}

export function BrandSettingsProvider({ children }: { children: ReactNode }) {
  const [saved, setSavedState] = useState<BrandSettings>(readStored);
  const [draft, setDraftState] = useState<Partial<BrandSettings>>({});
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const dbRowId = useRef<string | null>(null);
  // Refy trzymają bieżący stan dla funkcji wywoływanych poza renderem (zapis po await, kilka zmian w jednej klatce).
  const savedRef = useRef(saved);
  const draftRef = useRef(draft);
  const pendingSaves = useRef(0);
  const loadPromise = useRef<Promise<void> | null>(null);

  const setSaved = useCallback((next: BrandSettings) => {
    savedRef.current = next;
    setSavedState(next);
  }, []);
  const setDraft = useCallback((next: Partial<BrandSettings>) => {
    draftRef.current = next;
    setDraftState(next);
  }, []);

  useEffect(() => {
    const loadFromDb = async () => {
      try {
        const { data, error } = await supabase
          .from("brand_settings")
          .select("*")
          .limit(1)
          .maybeSingle();

        if (!error && data) {
          dbRowId.current = data.id;
          const dbSettings: BrandSettings = {
            logo_url: data.logo_url ?? "",
            player_color: data.player_color,
            icon_color: data.icon_color,
            progress_color: data.progress_color,
            play_bg_color: data.play_bg_color,
            skip_bg_color: data.skip_bg_color ?? DEFAULT_SETTINGS.skip_bg_color,
            font_family: data.font_family,
          };
          setSaved(dbSettings);
          writeStored(dbSettings);
        }
      } catch {
        // fallback to localStorage
      } finally {
        setLoaded(true);
      }
    };
    loadPromise.current = loadFromDb();
  }, [setSaved]);

  const persistToDb = useCallback(async (updated: BrandSettings): Promise<boolean> => {
    pendingSaves.current += 1;
    setSaving(true);
    try {
      // Zapis przed końcem wczytywania nie znałby id wiersza i utworzyłby drugi.
      await loadPromise.current;
      const payload = {
        logo_url: updated.logo_url || null,
        player_color: updated.player_color,
        icon_color: updated.icon_color,
        progress_color: updated.progress_color,
        play_bg_color: updated.play_bg_color,
        skip_bg_color: updated.skip_bg_color,
        font_family: updated.font_family,
      };
      if (dbRowId.current) {
        const { error } = await supabase.from("brand_settings").update(payload).eq("id", dbRowId.current);
        if (error) return false;
      } else {
        const { data, error } = await supabase
          .from("brand_settings")
          .insert({ ...payload, user_id: null })
          .select("id")
          .single();
        if (error) return false;
        if (data) dbRowId.current = data.id;
      }
      return true;
    } catch {
      return false;
    } finally {
      pendingSaves.current -= 1;
      if (pendingSaves.current === 0) setSaving(false);
    }
  }, []);

  const saveSettings = useCallback((updated: BrandSettings) => {
    setSaved(updated);
    setDraft({});
    writeStored(updated);
    void persistToDb(updated);
  }, [persistToDb, setSaved, setDraft]);

  const updateSetting = useCallback(<K extends keyof BrandSettings>(key: K, value: BrandSettings[K]) => {
    const next = { ...savedRef.current, [key]: value };
    setSaved(next);
    if (key in draftRef.current) {
      const rest = { ...draftRef.current };
      delete rest[key];
      setDraft(rest);
    }
    writeStored(next);
    void persistToDb(next);
  }, [persistToDb, setSaved, setDraft]);

  const previewSetting = useCallback(<K extends keyof BrandSettings>(key: K, value: BrandSettings[K]) => {
    if (draftRef.current[key] === value) return;
    const next = { ...draftRef.current };
    // Powrót do zapisanej wartości to brak zmiany — pole znika ze zmian roboczych.
    if (savedRef.current[key] === value) delete next[key];
    else next[key] = value;
    setDraft(next);
  }, [setDraft]);

  const discardPreview = useCallback(() => {
    if (Object.keys(draftRef.current).length) setDraft({});
  }, [setDraft]);

  const commitPreview = useCallback(async (): Promise<boolean> => {
    const changes = draftRef.current;
    if (!Object.keys(changes).length) return true;
    const ok = await persistToDb({ ...savedRef.current, ...changes });
    if (!ok) return false;
    const next = { ...savedRef.current, ...changes };
    setSaved(next);
    writeStored(next);
    // Zmiany zrobione już po kliknięciu „Zapisz" zostają jako robocze.
    const rest: Partial<BrandSettings> = {};
    for (const key of Object.keys(draftRef.current) as (keyof BrandSettings)[]) {
      if (draftRef.current[key] !== next[key]) Object.assign(rest, { [key]: draftRef.current[key] });
    }
    setDraft(rest);
    return true;
  }, [persistToDb, setSaved, setDraft]);

  const uploadLogo = useCallback(async (file: File): Promise<string | null> => {
    const ext = file.name.split(".").pop() || "png";
    const path = `logos/${Date.now()}.${ext}`;
    const { error } = await supabase.storage.from("brand-assets").upload(path, file, { upsert: true });
    if (error) return null;
    const { data } = supabase.storage.from("brand-assets").getPublicUrl(path);
    return data.publicUrl;
  }, []);

  const removeLogo = useCallback(() => {
    updateSetting("logo_url", "");
  }, [updateSetting]);

  const settings = useMemo<BrandSettings>(
    () => (Object.keys(draft).length ? { ...saved, ...draft } : saved),
    [saved, draft],
  );
  const hasUnsavedChanges = useMemo(
    () => (Object.keys(draft) as (keyof BrandSettings)[]).some((key) => draft[key] !== saved[key]),
    [saved, draft],
  );

  const value = useMemo<BrandSettingsContextValue>(
    () => ({
      settings,
      savedSettings: saved,
      previewSetting,
      hasUnsavedChanges,
      commitPreview,
      discardPreview,
      saveSettings,
      updateSetting,
      uploadLogo,
      removeLogo,
      saving,
      loaded,
    }),
    [settings, saved, previewSetting, hasUnsavedChanges, commitPreview, discardPreview, saveSettings, updateSetting, uploadLogo, removeLogo, saving, loaded],
  );

  return <BrandSettingsContext.Provider value={value}>{children}</BrandSettingsContext.Provider>;
}

export function useBrandSettings() {
  const ctx = useContext(BrandSettingsContext);
  if (!ctx) throw new Error("useBrandSettings must be used within BrandSettingsProvider");
  return ctx;
}
