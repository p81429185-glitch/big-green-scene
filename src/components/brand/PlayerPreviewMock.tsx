import { Image as ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PlayerPreviewColors {
  player_color: string;
  icon_color: string;
  progress_color: string;
  play_bg_color: string;
  skip_bg_color: string;
}

interface PlayerPreviewMockProps {
  colors: PlayerPreviewColors;
  logoUrl?: string;
  fontFamily?: string;
  /** Miniatura do okienka próbnika koloru (niższa, bez czasu i ikon dodatkowych). */
  compact?: boolean;
  className?: string;
}

const SKIP_BACK = (
  <>
    <polyline points="1 4 1 10 7 10" />
    <path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10" />
  </>
);
const SKIP_FWD = (
  <>
    <polyline points="23 4 23 10 17 10" />
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10" />
  </>
);

/**
 * Makieta playera w kolorach brandingu — sam wygląd, bez wideo.
 * Dostaje kolory z propsów, więc pokazuje to, co właśnie jest wybierane (zanim zostanie zapisane).
 */
const PlayerPreviewMock = ({ colors, logoUrl, fontFamily, compact = false, className }: PlayerPreviewMockProps) => {
  const play = compact ? 30 : 56;
  const skip = compact ? 22 : 40;
  return (
    <div
      role="img"
      aria-label="Podgląd playera w wybranych kolorach"
      className={cn(
        "relative overflow-hidden rounded-lg border border-border bg-neutral-900",
        compact ? "h-20 w-full" : "aspect-video w-full",
        className,
      )}
    >
      {!compact && (
        <div className="flex h-full w-full items-center justify-center">
          <ImageIcon className="h-12 w-12 text-neutral-700" />
        </div>
      )}
      {logoUrl && (
        <img src={logoUrl} alt="" className={cn("absolute z-10", compact ? "right-2 top-2 h-3.5" : "right-3 top-3 h-6")} />
      )}

      <div className={cn("absolute inset-0 flex items-center justify-center", compact ? "gap-3 pb-6" : "gap-6")}>
        <div data-brand-part="skip" className="flex items-center justify-center rounded-full" style={{ width: skip, height: skip, background: colors.skip_bg_color }}>
          <svg width={skip * 0.5} height={skip * 0.5} viewBox="0 0 24 24" fill="none" stroke={colors.icon_color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {SKIP_BACK}
          </svg>
        </div>
        <div data-brand-part="play" className="flex items-center justify-center rounded-full" style={{ width: play, height: play, background: colors.play_bg_color }}>
          <svg width={play * 0.45} height={play * 0.45} viewBox="0 0 24 24" fill={colors.icon_color}>
            <polygon points="5,3 19,12 5,21" />
          </svg>
        </div>
        <div data-brand-part="skip" className="flex items-center justify-center rounded-full" style={{ width: skip, height: skip, background: colors.skip_bg_color }}>
          <svg width={skip * 0.5} height={skip * 0.5} viewBox="0 0 24 24" fill="none" stroke={colors.icon_color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {SKIP_FWD}
          </svg>
        </div>
      </div>

      <div
        data-brand-part="bar"
        className={cn("absolute bottom-0 left-0 right-0 flex items-center gap-2", compact ? "px-2 py-1.5" : "px-3 py-2")}
        style={{ background: colors.player_color, fontFamily }}
      >
        <svg width={compact ? 12 : 16} height={compact ? 12 : 16} viewBox="0 0 24 24" fill={colors.icon_color}>
          <polygon points="5,3 19,12 5,21" />
        </svg>
        <span data-brand-part="time" className={compact ? "text-[10px] leading-none" : "text-xs"} style={{ color: colors.icon_color }}>
          {compact ? "0:42" : "0:42 / 3:45"}
        </span>
        <div className="h-1 flex-1 rounded-full" style={{ background: "rgba(255,255,255,0.3)" }}>
          <div data-brand-part="progress" className="h-full w-1/3 rounded-full" style={{ background: colors.progress_color }} />
        </div>
        <svg width={compact ? 11 : 14} height={compact ? 11 : 14} viewBox="0 0 24 24" fill="none" stroke={colors.icon_color} strokeWidth="2">
          <polygon points="11,5 6,9 2,9 2,15 6,15 11,19" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
        </svg>
        {!compact && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={colors.icon_color} strokeWidth="2">
            <polyline points="15,3 21,3 21,9" />
            <polyline points="9,21 3,21 3,15" />
            <line x1="21" y1="3" x2="14" y2="10" />
            <line x1="3" y1="21" x2="10" y2="14" />
          </svg>
        )}
      </div>
    </div>
  );
};

export default PlayerPreviewMock;
