import { useEffect, useState, useRef, useCallback } from "react";
import { useParams, useNavigate, Link } from "react-router-dom";
import Hls from "hls.js";
import BrandedVideoPlayer, { BrandedVideoPlayerHandle } from "@/components/video/BrandedVideoPlayer";
import {
  ArrowLeft, HardDrive, Calendar, Play, MoreHorizontal, Code, Share2,
  Scissors, Settings, BarChart3, Pencil, FileVideo, MessageSquare,
  FileText, ExternalLink, BookOpen, AlertCircle, Loader2, RefreshCw, Music, Monitor, Target,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Breadcrumb, BreadcrumbList, BreadcrumbItem, BreadcrumbLink,
  BreadcrumbPage, BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { Progress } from "@/components/ui/progress";
import EmbedDialog from "@/components/dashboard/EmbedDialog";
import ChaptersTab from "@/components/video/ChaptersTab";
import TranscriptionTab from "@/components/video/TranscriptionTab";
import VideoCustomizeTab from "@/components/video/VideoCustomizeTab";
import VideoAnalyticsTab from "@/components/video/VideoAnalyticsTab";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useFFmpegConvert } from "@/hooks/useFFmpegConvert";

interface Video {
  id: string;
  title: string;
  file_name: string;
  size: number;
  storage_path: string;
  thumbnail_url: string | null;
  plays: number;
  created_at: string;
  folder_id: string | null;
  transcription: string | null;
  is_processed: boolean;
  processing_status: string;
  mux_asset_id: string | null;
  mux_playback_id: string | null;
  mux_status: string;
  audio_track_path: string | null;
  aspect_ratio: string | null;
}

interface Folder {
  id: string;
  name: string;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`;
  return `${(bytes / 1073741824).toFixed(2)} GB`;
}

type ActionTabId = "edytuj" | "dostosuj" | "analityka" | "klipy";

const actionTabs: { icon: typeof Pencil; label: string; id: ActionTabId }[] = [
  { icon: Pencil, label: "Edytuj", id: "edytuj" },
  { icon: Settings, label: "Dostosuj", id: "dostosuj" },
  { icon: BarChart3, label: "Analityka", id: "analityka" },
  { icon: Scissors, label: "Klipy", id: "klipy" },
];

// Video loading wrapper with progress, stall detection, and Mux auto-submit
interface VideoLoadingWrapperProps {
  src: string;
  poster?: string;
  subtitlesSrt: string | null;
  videoId: string;
  playerRef: React.RefObject<BrandedVideoPlayerHandle>;
  isProcessed: boolean;
  fileSize: number;
  muxStatus: string;
  muxPlaybackId: string | null;
  muxAssetId: string | null;
  audioTrackUrl: string | null;
  aspectRatio: string;
  storagePath: string;
  processingStatus?: string;
}

const VideoLoadingWrapper = ({ src, poster, subtitlesSrt, videoId, playerRef, isProcessed, fileSize, muxStatus, muxPlaybackId, muxAssetId, audioTrackUrl, aspectRatio, storagePath, processingStatus }: VideoLoadingWrapperProps) => {
  const [isLoading, setIsLoading] = useState(true);
  const [loadTimeout, setLoadTimeout] = useState(false);
  const [progress, setProgress] = useState(0);
  const [retryKey, setRetryKey] = useState(0);
  const [videoError, setVideoError] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [showRetryBelow, setShowRetryBelow] = useState(false);
  const [stallCount, setStallCount] = useState(0);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const progressRef = useRef<NodeJS.Timeout | null>(null);
  const bufferTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoSubmittedRef = useRef(false);

  const isMuxReady = muxStatus === "ready" && !!muxPlaybackId;
  const isMuxProcessing = muxStatus === "processing" || (muxStatus === "preparing" && !!muxPlaybackId);

  useEffect(() => {
    // #region agent log
    fetch("http://127.0.0.1:7939/ingest/406639ab-d399-4adb-99bb-94bd7c7ec39f", { method: "POST", headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "ea7bfa" }, body: JSON.stringify({ sessionId: "ea7bfa", runId: "pre-fix-processing", hypothesisId: "P1_P2", location: "VideoPlayer.tsx:VideoLoadingWrapper:statusProps", message: "Wrapper status props snapshot", data: { videoId, muxStatus, hasMuxPlaybackId: !!muxPlaybackId, hasMuxAssetId: !!muxAssetId, isMuxReady, isMuxProcessing, isProcessed, hasSrc: !!src }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
  }, [videoId, muxStatus, muxPlaybackId, muxAssetId, isMuxReady, isMuxProcessing, isProcessed, src]);

  // Auto-submit to Mux if not yet submitted (only for fully uploaded videos)
  useEffect(() => {
    if (autoSubmittedRef.current) return;
    if (!muxAssetId && muxStatus === "pending" && processingStatus !== "uploading" && processingStatus !== "failed") {
      autoSubmittedRef.current = true;
      supabase.functions.invoke("submit-to-mux", {
        body: { video_id: videoId, storage_path: storagePath },
      }).catch(() => {});
    }
  }, [videoId, muxAssetId, muxStatus, storagePath, processingStatus]);

  const clearBufferTimeout = useCallback(() => {
    if (bufferTimeoutRef.current) {
      clearTimeout(bufferTimeoutRef.current);
      bufferTimeoutRef.current = null;
    }
  }, []);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const handleCanPlay = useCallback(() => {
    setIsLoading(false);
    setLoadTimeout(false);
    setProgress(100);
    setVideoError(false);
    setIsBuffering(false);
    setShowRetryBelow(false);
    clearBufferTimeout();
    clearStallTimer();
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (progressRef.current) clearInterval(progressRef.current);
    // #region agent log
    fetch("http://127.0.0.1:7939/ingest/406639ab-d399-4adb-99bb-94bd7c7ec39f", { method: "POST", headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "ea7bfa" }, body: JSON.stringify({ sessionId: "ea7bfa", runId: "pre-fix-processing", hypothesisId: "P1", location: "VideoPlayer.tsx:handleCanPlay", message: "Player canplay fired", data: { videoId, isLoadingBefore: true, muxStatus, isMuxReady }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
  }, [clearBufferTimeout, clearStallTimer]);

  const handleError = useCallback(() => {
    setVideoError(true);
    setIsLoading(false);
    if (timeoutRef.current) clearTimeout(timeoutRef.current);
    if (progressRef.current) clearInterval(progressRef.current);
    // #region agent log
    fetch("http://127.0.0.1:7939/ingest/406639ab-d399-4adb-99bb-94bd7c7ec39f", { method: "POST", headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "ea7bfa" }, body: JSON.stringify({ sessionId: "ea7bfa", runId: "pre-fix-processing", hypothesisId: "P1_P3", location: "VideoPlayer.tsx:handleError", message: "Player error triggered processing overlay", data: { videoId, muxStatus, hasMuxPlaybackId: !!muxPlaybackId, hasMuxAssetId: !!muxAssetId, isMuxReady, isMuxProcessing, srcKind: src.includes(".m3u8") ? "hls" : "direct" }, timestamp: Date.now() }) }).catch(() => {});
    // #endregion
  }, [videoId, muxStatus, muxPlaybackId, muxAssetId, isMuxReady, isMuxProcessing, src]);

  const handleRetry = useCallback(() => {
    setIsLoading(true);
    setLoadTimeout(false);
    setVideoError(false);
    setIsBuffering(false);
    setShowRetryBelow(false);
    setStallCount(0);
    setProgress(0);
    clearBufferTimeout();
    clearStallTimer();
    setRetryKey(prev => prev + 1);
  }, [clearBufferTimeout, clearStallTimer]);

  const handleManualRetry = useCallback(() => {
    setShowRetryBelow(false);
    setIsBuffering(false);
    playerRef.current?.reload();
  }, [playerRef]);

  const handleWaiting = useCallback(() => {
    clearBufferTimeout();
    bufferTimeoutRef.current = setTimeout(() => {
      setIsBuffering(true);
    }, 3000);
  }, [clearBufferTimeout]);

  const handlePlaying = useCallback(() => {
    clearBufferTimeout();
    clearStallTimer();
    setIsBuffering(false);
    setShowRetryBelow(false);
    setStallCount(0);
  }, [clearBufferTimeout, clearStallTimer]);

  const handleStalled = useCallback(() => {
    setIsBuffering(true);
  }, []);

  const handleProgressResume = useCallback(() => {
    setIsBuffering(false);
  }, []);

  // Stall detection: if video stuck after play click, auto-retry once then show button
  useEffect(() => {
    if (!isBuffering || isLoading || isMuxReady) return;
    
    clearStallTimer();
    stallTimerRef.current = setTimeout(() => {
      if (stallCount === 0) {
        // First stall: auto-retry
        setStallCount(1);
        playerRef.current?.reload();
      } else {
        // Second stall: show retry button below player
        setShowRetryBelow(true);
      }
    }, 5000);

    return () => clearStallTimer();
  }, [isBuffering, isLoading, isMuxReady, stallCount, clearStallTimer, playerRef]);

  // Loading progress bar
  useEffect(() => {
    setIsLoading(true);
    setLoadTimeout(false);
    setVideoError(false);
    setProgress(0);

    progressRef.current = setInterval(() => {
      setProgress(prev => {
        if (prev >= 90) return prev;
        return prev + Math.random() * 10;
      });
    }, 500);

    timeoutRef.current = setTimeout(() => {
      setLoadTimeout(true);
      if (progressRef.current) clearInterval(progressRef.current);
    }, 15000);

    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      if (progressRef.current) clearInterval(progressRef.current);
    };
  }, [src, retryKey]);

  // Determine effective src: HLS if Mux ready, otherwise direct URL
  const effectiveSrc = isMuxReady
    ? `https://stream.mux.com/${muxPlaybackId}.m3u8`
    : src;

  return (
    <div>
      <div className="relative">
        {/* Mux processing badge — top right, non-blocking */}
        {isMuxProcessing && !isMuxReady && (
          <div className="absolute top-2 right-2 z-20 rounded-md bg-yellow-500/90 text-yellow-950 text-xs font-medium py-1 px-2.5 pointer-events-none animate-pulse">
            Mux: przetwarzanie...
          </div>
        )}

        {/* Buffering bar — slim YouTube-style top bar (hidden for HLS streams) */}
        {isBuffering && !isLoading && !isMuxReady && (
          <div className="absolute top-0 left-0 right-0 z-10 h-[3px] pointer-events-none overflow-hidden rounded-t-lg">
            <div className="h-full w-1/3 bg-primary animate-[bufferSlide_1.5s_ease-in-out_infinite] rounded-full" />
          </div>
        )}

        {/* Show poster/loading overlay while video loads */}
        {isLoading && (
          <div 
            className="absolute inset-0 z-10 bg-muted rounded-lg flex flex-col items-center justify-center gap-4"
            style={poster ? { backgroundImage: `url(${poster})`, backgroundSize: 'cover', backgroundPosition: 'center' } : {}}
          >
            <div className={`flex flex-col items-center justify-center gap-4 w-full h-full ${poster ? 'bg-black/60' : ''} rounded-lg p-6`}>
              {loadTimeout ? (
                <>
                  <div className="text-center">
                    <p className="text-lg font-medium text-foreground">
                      Ładowanie trwa dłużej niż zwykle
                    </p>
                    <p className="text-sm text-muted-foreground mt-2 max-w-md">
                      Plik może być wciąż przetwarzany lub jest bardzo duży. Spróbuj ponownie za chwilę.
                    </p>
                  </div>
                  <Button onClick={handleRetry} variant="outline" className="mt-2">
                    <RefreshCw className="h-4 w-4 mr-2" />
                    Spróbuj ponownie
                  </Button>
                </>
              ) : (
                <>
                  <Loader2 className="h-10 w-10 animate-spin text-primary" />
                  <div className="text-center">
                    <p className="text-sm font-medium text-foreground">Ładowanie wideo...</p>
                  </div>
                  <div className="w-48">
                    <Progress value={progress} className="h-1.5" />
                  </div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Video error state */}
        {(videoError || muxStatus === "error") && !isLoading && (
          <div className="absolute inset-0 z-10 bg-muted rounded-lg flex flex-col items-center justify-center gap-4 p-6 text-center">
            <AlertCircle className="h-12 w-12 text-destructive" />
            <div>
              <p className="text-lg font-medium">
                {muxStatus === "error" ? "Plik został odrzucony przez przetwarzanie" : "Błąd odtwarzania"}
              </p>
              <p className="text-sm text-muted-foreground mt-1 max-w-md">
                {muxStatus === "error"
                  ? "Wgrany plik jest uszkodzony lub w nieobsługiwanym formacie. Wgraj oryginalny plik jeszcze raz — najnowsza wersja aplikacji nie modyfikuje już bajtów wideo przed wysyłką."
                  : "Nie udało się załadować wideo. Sprawdź połączenie i spróbuj ponownie."}
              </p>
            </div>
            {muxStatus !== "error" && (
              <Button onClick={handleRetry} variant="outline" className="mt-2">
                <RefreshCw className="h-4 w-4 mr-2" />
                Spróbuj ponownie
              </Button>
            )}
          </div>
        )}

        {/* Actual video player */}
        <div className={isLoading || videoError ? 'invisible' : 'visible'}>
          <BrandedVideoPlayer
            key={retryKey}
            ref={playerRef}
            src={effectiveSrc}
            useHls={isMuxReady}
            subtitlesSrt={subtitlesSrt}
            videoId={videoId}
            audioTrackUrl={audioTrackUrl}
            aspectRatio={aspectRatio}
            onCanPlay={handleCanPlay}
            onError={handleError}
            onWaiting={handleWaiting}
            onPlaying={handlePlaying}
            onStalled={handleStalled}
            onProgressResume={handleProgressResume}
          />
        </div>
      </div>

      {/* Retry button BELOW the player — only after second stall */}
      {showRetryBelow && !isLoading && !isMuxReady && (
        <div className="mt-2 flex items-center justify-center">
          <Button onClick={handleManualRetry} variant="outline" size="sm">
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Odśwież odtwarzacz
          </Button>
        </div>
      )}
    </div>
  );
};
const VideoPlayer = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const playerRef = useRef<BrandedVideoPlayerHandle>(null);
  const [video, setVideo] = useState<Video | null>(null);
  const [folder, setFolder] = useState<Folder | null>(null);
  const [loading, setLoading] = useState(true);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [embedOpen, setEmbedOpen] = useState(false);
  const [embedSection, setEmbedSection] = useState<"vsl" | null>(null);
  const [durationSeconds, setDurationSeconds] = useState<number | null>(null);
  const playerBoxRef = useRef<HTMLDivElement>(null);
  const [transcription, setTranscription] = useState<string | null>(null);
  const [subtitlesSrt, setSubtitlesSrt] = useState<string | null>(null);
  const [activeActionTab, setActiveActionTab] = useState<ActionTabId | null>(null);
  const { convertToMp3, progress, isConverting } = useFFmpegConvert();

  useEffect(() => {
    if (!id) return;

    const load = async () => {
      const { data, error } = await supabase
        .from("videos")
        .select("*")
        .eq("id", id)
        .single();

      if (error || !data) {
        // #region agent log
        fetch("http://127.0.0.1:7939/ingest/406639ab-d399-4adb-99bb-94bd7c7ec39f", { method: "POST", headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "ea7bfa" }, body: JSON.stringify({ sessionId: "ea7bfa", runId: "pre-fix-processing", hypothesisId: "P4", location: "VideoPlayer.tsx:load:error", message: "Initial video load failed", data: { videoId: id, hasData: !!data, errorMessage: error?.message ?? null }, timestamp: Date.now() }) }).catch(() => {});
        // #endregion
        setLoading(false);
        return;
      }

      const v = data as Video;
      // #region agent log
      fetch("http://127.0.0.1:7939/ingest/406639ab-d399-4adb-99bb-94bd7c7ec39f", { method: "POST", headers: { "Content-Type": "application/json", "X-Debug-Session-Id": "ea7bfa" }, body: JSON.stringify({ sessionId: "ea7bfa", runId: "pre-fix-processing", hypothesisId: "P2_P5", location: "VideoPlayer.tsx:load:videoData", message: "Loaded video row", data: { videoId: v.id, processingStatus: v.processing_status, isProcessed: v.is_processed, muxStatus: v.mux_status, hasMuxPlaybackId: !!v.mux_playback_id, hasMuxAssetId: !!v.mux_asset_id }, timestamp: Date.now() }) }).catch(() => {});
      // #endregion
      setVideo(v);
      setTranscription(v.transcription ?? null);
      setSubtitlesSrt((data as any).subtitles_srt ?? null);

      if (v.folder_id) {
        const { data: folderData } = await supabase
          .from("folders")
          .select("id, name")
          .eq("id", v.folder_id)
          .single();
        if (folderData) setFolder(folderData as Folder);
      }

      const { data: urlData } = supabase.storage.from("videos").getPublicUrl(v.storage_path);
      setVideoUrl(urlData.publicUrl);

      await supabase.from("videos").update({ plays: v.plays + 1 }).eq("id", id);
      setLoading(false);
    };

    load();

    // Auto-sync stuck videos: if Mux webhook never fired, poll Mux directly
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    let syncInterval: ReturnType<typeof setInterval> | null = null;
    const triggerSync = () => {
      supabase.functions.invoke("sync-mux-status", { body: { video_id: id } })
        .catch((e) => console.warn("sync-mux-status failed:", e));
    };
    // First sync after 8s, then every 15s while still processing
    syncTimer = setTimeout(() => {
      triggerSync();
      syncInterval = setInterval(() => {
        setVideo((curr) => {
          if (curr && (curr.mux_status === "processing" || curr.mux_status === "pending")) {
            triggerSync();
          } else if (syncInterval) {
            clearInterval(syncInterval);
            syncInterval = null;
          }
          return curr;
        });
      }, 15000);
    }, 8000);

    // Realtime subscription for mux_status changes
    const channel = supabase
      .channel(`video-mux-${id}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "videos",
          filter: `id=eq.${id}`,
        },
        (payload) => {
          const updated = payload.new as Video;
          setVideo((prev) => prev ? { ...prev, ...updated } : prev);
        }
      )
      .subscribe();

    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      if (syncInterval) clearInterval(syncInterval);
      supabase.removeChannel(channel);
    };
  }, [id]);

  const handleShare = () => {
    navigator.clipboard.writeText(window.location.href);
    toast.success("Link skopiowany do schowka");
  };

  const openEmbed = (section: "vsl" | null) => {
    // Długości filmu nie ma w bazie — bierzemy ją z playera, jeśli zdążył ją poznać.
    const duration = playerBoxRef.current?.querySelector("video")?.duration;
    setDurationSeconds(duration && Number.isFinite(duration) ? duration : null);
    setEmbedSection(section);
    setEmbedOpen(true);
  };

  const handleSeek = (seconds: number) => {
    playerRef.current?.seek(seconds);
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="animate-pulse text-muted-foreground">Ładowanie...</div>
      </div>
    );
  }

  if (!video || !videoUrl) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-background gap-4">
        <p className="text-muted-foreground">Film nie został znaleziony</p>
        <Button variant="outline" onClick={() => navigate("/dashboard")}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Wróć do panelu
        </Button>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
        {/* Breadcrumb */}
        <Breadcrumb>
          <BreadcrumbList>
            <BreadcrumbItem>
              <BreadcrumbLink asChild>
                <Link to="/dashboard">Biblioteka</Link>
              </BreadcrumbLink>
            </BreadcrumbItem>
            {folder && (
              <>
                <BreadcrumbSeparator />
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <Link to="/dashboard">{folder.name}</Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
              </>
            )}
            <BreadcrumbSeparator />
            <BreadcrumbItem>
              <BreadcrumbPage>{video.title}</BreadcrumbPage>
            </BreadcrumbItem>
          </BreadcrumbList>
        </Breadcrumb>

        {/* Header row */}
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-2xl font-bold tracking-tight truncate">{video.title}</h1>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="ghost" size="icon">
              <MoreHorizontal className="h-5 w-5" />
            </Button>
            <Button variant="default" size="sm" onClick={() => openEmbed(null)}>
              <Code className="h-4 w-4 mr-1.5" />
              Osadź
            </Button>
            <Button variant="default" size="sm" onClick={handleShare}>
              <Share2 className="h-4 w-4 mr-1.5" />
              Udostępnij
            </Button>
          </div>
        </div>

        {/* Action tabs row */}
        <div className="flex items-center gap-1 border-b border-border">
          {actionTabs.map(({ icon: Icon, label, id }) => (
            <button
              key={id}
              onClick={() => {
                if (id === "edytuj" || id === "klipy") {
                  toast.info("Wkrótce dostępne");
                } else {
                  setActiveActionTab(activeActionTab === id ? null : id);
                }
              }}
              className={`flex items-center gap-1.5 px-3 py-2.5 text-sm transition-colors rounded-t-md ${
                activeActionTab === id
                  ? "text-foreground border-b-2 border-primary"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>

        {/* Active tab content */}
        {activeActionTab === "dostosuj" && <VideoCustomizeTab />}
        {activeActionTab === "analityka" && video && id && (
          <VideoAnalyticsTab videoId={id} video={video} />
        )}

        {/* Two-column layout */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: video player */}
          <div className="lg:col-span-2" ref={playerBoxRef}>
            <VideoLoadingWrapper
              src={videoUrl}
              poster={video.thumbnail_url || undefined}
              subtitlesSrt={subtitlesSrt}
              videoId={id}
              playerRef={playerRef}
              isProcessed={video.is_processed}
              fileSize={video.size}
              muxStatus={video.mux_status || "pending"}
              muxPlaybackId={video.mux_playback_id || null}
              muxAssetId={video.mux_asset_id || null}
              storagePath={video.storage_path}
              audioTrackUrl={
                (video as any).audio_track_path
                  ? supabase.storage.from("audio-tracks").getPublicUrl((video as any).audio_track_path).data.publicUrl
                  : null
              }
              aspectRatio={video.aspect_ratio || "16:9"}
            />
            <Button variant="outline" className="w-full mt-3" onClick={() => openEmbed("vsl")}>
              <Target className="h-4 w-4 mr-1.5" />
              Ustaw tryb VSL (film sprzedażowy)
            </Button>
            <Button variant="outline" className="w-full mt-2" asChild>
              <a href="https://notebooklm.google.com/" target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4 mr-1.5" />
                Otwórz w NotebookLM
              </a>
            </Button>
            <Button
              variant="outline"
              className="w-full mt-2"
              disabled={isConverting}
              onClick={() => convertToMp3(videoUrl, video.file_name.replace(/\.[^.]+$/, ".mp3"))}
            >
              {isConverting ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  {progress > 0 ? `Konwertowanie... ${progress}%` : "Ładowanie konwertera..."}
                </>
              ) : (
                <>
                  <Music className="w-4 h-4 mr-2" />
                  Pobierz MP3
                </>
              )}
            </Button>
          </div>

          {/* Right: sidebar panel */}
          <div className="lg:col-span-1">
            <Card className="h-full">
              <Tabs defaultValue="details" className="h-full flex flex-col">
                <TabsList className="w-full rounded-none border-b border-border bg-transparent px-2 pt-2">
                  <TabsTrigger value="details" className="flex-1 text-xs">Szczegóły</TabsTrigger>
                  <TabsTrigger value="chapters" className="flex-1 text-xs">
                    <BookOpen className="h-3.5 w-3.5 mr-1" />
                    Rozdziały
                  </TabsTrigger>
                  <TabsTrigger value="transcription" className="flex-1 text-xs">
                    <FileText className="h-3.5 w-3.5 mr-1" />
                    Transkrypcja
                  </TabsTrigger>
                  <TabsTrigger value="comments" className="flex-1 text-xs">Komentarze</TabsTrigger>
                </TabsList>

                <TabsContent value="details" className="flex-1 p-4 space-y-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-3">
                      <HardDrive className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div>
                        <p className="text-xs text-muted-foreground">Rozmiar</p>
                        <p className="text-sm font-medium">{formatSize(video.size)}</p>
                      </div>
                    </div>
                    <Separator />
                    <div className="flex items-center gap-3">
                      <Calendar className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div>
                        <p className="text-xs text-muted-foreground">Data dodania</p>
                        <p className="text-sm font-medium">
                          {new Date(video.created_at).toLocaleDateString("pl-PL")}
                        </p>
                      </div>
                    </div>
                    <Separator />
                    <div className="flex items-center gap-3">
                      <Play className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div>
                        <p className="text-xs text-muted-foreground">Odtworzenia</p>
                        <p className="text-sm font-medium">{video.plays + 1}</p>
                      </div>
                    </div>
                    <Separator />
                    <div className="flex items-center gap-3">
                      <FileVideo className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div>
                        <p className="text-xs text-muted-foreground">Nazwa pliku</p>
                        <p className="text-sm font-medium truncate">{video.file_name}</p>
                      </div>
                    </div>
                    <Separator />
                    <div className="flex items-center gap-3">
                      <Monitor className="h-4 w-4 text-muted-foreground shrink-0" />
                      <div className="flex-1">
                        <p className="text-xs text-muted-foreground">Orientacja</p>
                        <div className="flex items-center gap-2">
                          <select
                            value={video.aspect_ratio || "16:9"}
                            onChange={async (e) => {
                              const newAr = e.target.value;
                              await supabase.from("videos").update({ aspect_ratio: newAr } as any).eq("id", video.id);
                              setVideo((prev) => prev ? { ...prev, aspect_ratio: newAr } : prev);
                              toast.success("Orientacja zmieniona");
                            }}
                            className="text-sm font-medium bg-transparent border border-border rounded px-2 py-0.5 cursor-pointer"
                          >
                            <option value="16:9">Poziomy 16:9</option>
                            <option value="9:16">Pionowy 9:16</option>
                            <option value="1:1">Kwadrat 1:1</option>
                            <option value="4:3">Klasyczny 4:3</option>
                          </select>
                        </div>
                      </div>
                    </div>
                  </div>
                </TabsContent>

                <TabsContent value="chapters" className="flex-1 p-4">
                  <ChaptersTab videoId={video.id} onSeek={handleSeek} />
                </TabsContent>

                <TabsContent value="transcription" className="flex-1 p-4">
                  <TranscriptionTab
                    videoId={video.id}
                    transcription={transcription}
                    onTranscriptionChange={setTranscription}
                    subtitlesSrt={subtitlesSrt}
                    onSubtitlesChange={setSubtitlesSrt}
                  />
                </TabsContent>

                <TabsContent value="comments" className="flex-1 p-4">
                  <div className="flex flex-col items-center justify-center h-32 text-muted-foreground gap-2">
                    <MessageSquare className="h-8 w-8" />
                    <p className="text-sm">Brak komentarzy</p>
                  </div>
                </TabsContent>
              </Tabs>
            </Card>
          </div>
        </div>
      </div>

      <EmbedDialog
        open={embedOpen}
        onOpenChange={setEmbedOpen}
        videoUrl={videoUrl}
        videoId={video.id}
        thumbnailUrl={video.thumbnail_url}
        transcription={transcription}
        storage_path={video.storage_path}
        mux_playback_id={video.mux_playback_id}
        mux_status={video.mux_status}
        audio_track_path={(video as any).audio_track_path}
        aspect_ratio={video.aspect_ratio}
        title={video.title}
        durationSeconds={durationSeconds}
        initialSection={embedSection}
      />
    </div>
  );
};

export default VideoPlayer;
