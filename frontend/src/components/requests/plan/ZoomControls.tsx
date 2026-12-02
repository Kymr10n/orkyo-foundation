import { ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@foundation/src/components/ui/button";
import { cn } from "@foundation/src/lib/utils";
import type { AnchoredZoom } from "@foundation/src/hooks/useAnchoredZoom";

/**
 * Zoom out, reset and zoom in for a surface driven by `useAnchoredZoom`. The reset button shows
 * the current level, so the reader always knows how far from 100% they are.
 */
export function ZoomControls({ zoom, className }: { zoom: AnchoredZoom; className?: string }) {
  const percent = `${Math.round(zoom.zoom * 100)}%`;
  return (
    <div className={cn("flex items-center gap-1", className)}>
      <Button
        variant="outline" size="icon" aria-label="Zoom out"
        onClick={zoom.zoomOut}
        disabled={!zoom.canZoomOut}
      >
        <ZoomOut className="h-4 w-4" />
      </Button>
      <Button
        variant="outline" aria-label={`Reset zoom (now ${percent})`} title="Reset zoom to 100%"
        className="min-w-16 px-2 tabular-nums"
        onClick={zoom.reset}
      >
        {percent}
      </Button>
      <Button
        variant="outline" size="icon" aria-label="Zoom in"
        onClick={zoom.zoomIn}
        disabled={!zoom.canZoomIn}
      >
        <ZoomIn className="h-4 w-4" />
      </Button>
    </div>
  );
}
