"use client";

import { useCallback, useEffect } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { photoUrl, unpinnedReason, type FlightPhoto } from "./photos";
import type { ReplayShareAudience } from "@/lib/flights/replay-share";

/**
 * Thumbnail grid + lightbox (prev/next, keyboard). The open photo is controlled
 * via `openId` so a map-pin click can open it too. Viewing photos leaves
 * replay timing alone. Deleting is a separate
 * capability (`canDelete`) from viewing — the flight page shows photos
 * read-only; deleting happens on the flight-edit page instead.
 */
export function PhotoGallery({
  flightId,
  photos,
  sharedAudience,
  canDelete = false,
  openId = null,
  onOpenChange,
  onPhotoSelect,
  onChanged,
  showHeading = true,
}: {
  flightId: string;
  photos: FlightPhoto[];
  sharedAudience?: ReplayShareAudience;
  canDelete?: boolean;
  openId?: string | null;
  onOpenChange?: (id: string | null) => void;
  onPhotoSelect?: (photo: FlightPhoto) => void;
  onChanged?: () => void;
  showHeading?: boolean;
}) {
  const openIdx = openId ? photos.findIndex((p) => p.id === openId) : -1;
  const open = openIdx >= 0 ? photos[openIdx] : null;

  const close = useCallback(() => onOpenChange?.(null), [onOpenChange]);
  const step = useCallback(
    (dir: number) => {
      if (openIdx < 0 || photos.length === 0) return;
      const photo = photos[(openIdx + dir + photos.length) % photos.length];
      onOpenChange?.(photo.id);
      onPhotoSelect?.(photo);
    },
    [openIdx, photos, onOpenChange, onPhotoSelect],
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close, step]);

  function select(p: FlightPhoto) {
    onOpenChange?.(p.id);
    onPhotoSelect?.(p);
  }

  async function del(photoId: string) {
    if (!confirm("Delete this photo?")) return;
    const res = await fetch(`/api/flights/${flightId}/photos/${photoId}`, { method: "DELETE" });
    if (res.ok) {
      close();
      onChanged?.();
    }
  }

  if (photos.length === 0) return null;

  return (
    <div className="flex flex-col gap-2">
      {showHeading && (
        <h2 className="font-condensed text-sm font-bold uppercase tracking-wide text-gray-500">
          Photos
        </h2>
      )}
      <div className="flex flex-wrap gap-2">
        {photos.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => select(p)}
            className="group relative h-20 w-20 overflow-hidden rounded-md border-2 border-gray-200 bg-gray-100"
            style={p.flightId ? { borderColor: p.isPrimary ? "var(--replay-group-primary)" : "var(--replay-group-companion)" } : undefined}
            title={[p.ownerName, p.placementSource === "unpinned" ? `Unpinned — ${unpinnedReason(p)}` : null].filter(Boolean).join(" · ") || undefined}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoUrl(p.flightId ?? flightId, p.id, "thumb", sharedAudience)}
              alt={p.originalFilename ?? "Flight photo"}
              loading="lazy"
              className="h-full w-full object-cover transition group-hover:opacity-90"
            />
            {p.placementSource === "unpinned" && (
              <span className="absolute bottom-0 right-0 bg-ink/70 px-1 text-[9px] font-bold text-paper">
                unpinned
              </span>
            )}
          </button>
        ))}
      </div>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-4"
          onClick={close}
        >
          <div className="relative max-h-full max-w-5xl" onClick={(e) => e.stopPropagation()}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={photoUrl(open.flightId ?? flightId, open.id, "display", sharedAudience)}
              alt={open.originalFilename ?? "Flight photo"}
              className="max-h-[85vh] w-auto max-w-full rounded-md"
            />
            <div className="absolute left-0 right-0 top-0 flex items-center justify-between p-2 text-paper">
              <span className="rounded bg-ink/60 px-2 py-0.5 text-xs">
                {open.ownerName ? `${open.ownerName} · ` : ""}{openIdx + 1} / {photos.length}
              </span>
              <div className="flex items-center gap-2">
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => del(open.id)}
                    className="rounded bg-ink/60 px-2 py-0.5 text-xs hover:bg-red-600"
                  >
                    Delete
                  </button>
                )}
              </div>
            </div>
            {open.placementSource === "unpinned" && (
              <div className="absolute bottom-0 left-0 right-0 bg-ink/70 px-3 py-1.5 text-center text-xs text-paper">
                Not on the map — {unpinnedReason(open)}
              </div>
            )}
          </div>
          {photos.length > 1 && (
            <>
              <NavButton side="left" onClick={() => step(-1)} />
              <NavButton side="right" onClick={() => step(1)} />
            </>
          )}
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); close(); }}
            className={`absolute right-4 top-4 ${lightboxButtonClass}`}
            aria-label="Close"
          >
            <X className="h-8 w-8" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

const lightboxButtonClass = "flex h-14 w-14 items-center justify-center rounded-full bg-ink/60 text-paper hover:bg-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-paper";

function NavButton({ side, onClick }: { side: "left" | "right"; onClick: () => void }) {
  const Icon = side === "left" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`absolute top-1/2 -translate-y-1/2 ${side === "left" ? "left-4" : "right-4"} ${lightboxButtonClass}`}
      aria-label={side === "left" ? "Previous" : "Next"}
    >
      <Icon className="h-8 w-8" aria-hidden="true" />
    </button>
  );
}
