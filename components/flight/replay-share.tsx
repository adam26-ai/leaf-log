"use client";

import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import { Share2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatLocalTime } from "@/lib/flights/format";
import type { CompanionFlight } from "@/lib/flights/group-replay";
import { canShareReplayFlight, replaySharePath, type ReplayShareAudience, type ReplayShareOptions } from "@/lib/flights/replay-share";
import { BASEMAPS } from "./basemaps";

const OpenReplayShare = createContext<(() => void) | null>(null);

export function ReplayShareButton() {
  const open = useContext(OpenReplayShare);
  return (
    <button
      type="button"
      onClick={open ?? undefined}
      disabled={!open}
      aria-haspopup="dialog"
      aria-label="Share replay"
      title="Share replay"
      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-gray-600 transition-colors hover:bg-gray-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-blue disabled:opacity-60"
    >
      <Share2 className="h-4 w-4" aria-hidden="true" />
    </button>
  );
}

type OpeningView = Required<ReplayShareOptions>;

export function ReplayShare({ header, ready, primary, candidates, isVisible, view, discovering }: {
  header: ReactNode;
  ready: boolean;
  primary: CompanionFlight;
  candidates: CompanionFlight[];
  isVisible: (pilotId: string) => boolean;
  view: OpeningView;
  discovering: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const defaultAudience = primary.visibility === "friends" ? "friends" : "public";
  const [selectedAudience, setSelectedAudience] = useState<ReplayShareAudience>(defaultAudience);
  const audience = primary.visibility === "friends" ? "friends" : selectedAudience;
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [openingView, setOpeningView] = useState<OpeningView>(view);
  const [includeTime, setIncludeTime] = useState(false);
  const [includeView, setIncludeView] = useState(false);
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "manual">("idle");
  const linkInput = useRef<HTMLInputElement>(null);
  const companions = candidates.filter(flight => flight.id !== primary.id &&
    flight.takeoffMs < primary.landingMs && flight.landingMs > primary.takeoffMs);
  const includedIds = selectedIds.filter(id => companions.some(flight => flight.id === id && canShareReplayFlight(flight.visibility, audience)));
  const canShare = canShareReplayFlight(primary.visibility, audience);
  const showAudienceChoice = primary.visibility === "public" &&
    (audience === "friends" || companions.some(flight => flight.visibility === "friends"));

  function open() {
    setSelectedAudience(defaultAudience);
    setSelectedIds(companions.filter(flight => canShareReplayFlight(flight.visibility, "friends") && isVisible(flight.owner.id)).map(flight => flight.id));
    setOpeningView(view);
    setIncludeTime(false);
    setIncludeView(false);
    setCopyStatus("idle");
    dialog.current?.showModal();
  }

  async function copy(button: HTMLButtonElement) {
    const url = new URL(replaySharePath(primary.id, includedIds, {
      seconds: includeTime ? openingView.seconds : undefined,
      basemap: includeView ? openingView.basemap : undefined,
      camera: includeView ? openingView.camera : undefined,
    }, audience), window.location.origin).href;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        setCopyStatus("copied");
        return;
      } catch {
        // The local site can also be opened over plain HTTP on the LAN.
      }
    }
    const input = linkInput.current;
    if (input) {
      input.value = url;
      input.focus();
      input.select();
      try {
        if (document.execCommand?.("copy")) {
          button.focus();
          setCopyStatus("copied");
          return;
        }
      } catch {
        // Leave the link selected for manual copying.
      }
    }
    setCopyStatus("manual");
  }

  return (
    <>
      <OpenReplayShare.Provider value={ready ? open : null}>{header}</OpenReplayShare.Provider>
      <dialog ref={dialog} aria-labelledby={titleId} className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-md max-h-[calc(100%-2rem)] overflow-y-auto rounded-xl border border-gray-200 bg-paper p-5 text-ink shadow-xl backdrop:bg-black/40">
        <div className="flex items-center justify-between gap-3">
          <h2 id={titleId} className="font-condensed text-2xl font-bold">Share replay</h2>
          <button type="button" className="rounded-md p-2 hover:bg-gray-100" aria-label="Close share replay" onClick={() => dialog.current?.close()}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
        {showAudienceChoice && (
          <fieldset className="mt-3">
            <legend className="font-semibold">Link audience</legend>
            <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2 text-sm">
              {(["public", "friends"] as const).map(option => (
                <label key={option} className="flex items-center gap-2">
                  <input type="radio" name={`${titleId}-audience`} className="size-4 accent-ink" checked={audience === option}
                    onChange={() => { setSelectedAudience(option); setCopyStatus("idle"); }} />
                  {option === "public" ? "Public link" : "Friends link"}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <fieldset className="mt-3">
          <legend className="font-semibold">Include flights</legend>
          <div className="mt-2 max-h-52 overflow-y-auto rounded-lg border border-gray-200 divide-y divide-gray-200">
            {[primary, ...companions].map(flight => {
              const anchor = flight.id === primary.id;
              const selected = includedIds.includes(flight.id);
              const selectable = canShareReplayFlight(flight.visibility, audience);
              const visibilityLabel = flight.visibility === "public" ? "Public" : flight.visibility === "friends" ? "Friends only" : "Private";
              const label = flight.owner.displayName || flight.owner.handle || "Pilot";
              return (
                <label key={flight.id} className={`flex items-start gap-3 px-3 py-2 ${selectable ? "" : "text-gray-600"}`}>
                  <input type="checkbox" className="mt-1 size-4 accent-ink" checked={anchor || selected} disabled={anchor || !selectable}
                    onChange={event => {
                      const checked = event.target.checked;
                      setSelectedIds(ids => checked ? [...ids, flight.id] : ids.filter(id => id !== flight.id));
                      setCopyStatus("idle");
                    }} />
                  <span className="min-w-0">
                    <span className="break-words font-medium">{label}</span>{" "}
                    <span className="ml-2 whitespace-nowrap text-xs text-gray-600">
                      {formatLocalTime(new Date(flight.takeoffMs), flight.offsetMin ?? null)}–{formatLocalTime(new Date(flight.landingMs), flight.offsetMin ?? null)}
                    </span>
                    <span className="block text-xs text-gray-600">
                      {anchor && "Opened flight · "}{visibilityLabel}
                      {!selectable && (flight.visibility === "friends" ? " · Available with a friends link" : " · Unavailable for sharing")}
                    </span>
                  </span>
                </label>
              );
            })}
          </div>
          {discovering && <p className="mt-1 text-xs text-gray-600" role="status">Finding overlapping flights…</p>}
        </fieldset>
        <fieldset className="mt-4 space-y-2">
          <legend className="mb-2 font-semibold">Opening view</legend>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-ink" checked={includeTime} onChange={event => { setIncludeTime(event.target.checked); setCopyStatus("idle"); }} />
            Start at the current replay time
          </label>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-ink" checked={includeView} onChange={event => { setIncludeView(event.target.checked); setCopyStatus("idle"); }} />
            <span>Use my current map and camera mode <span className="block text-xs text-gray-600">
              {BASEMAPS.find(map => map.id === openingView.basemap)?.label} · <span className="capitalize">{openingView.camera}</span>
            </span></span>
          </label>
        </fieldset>
        <p className="mt-4 text-sm text-gray-600">
          {!canShare ? "The opened flight must be public or Friends only to copy a replay link." :
            audience === "friends" ? "Recipients sign in to open this link. Friends-only flights are visible only to each pilot’s accepted friends, so recipients may see different tracks." :
              `Anyone with the link can watch ${includedIds.length ? `these ${includedIds.length + 1} public flights` : "this public flight"}.`}
        </p>
        <div className="relative mt-3 flex items-center justify-end gap-3">
          <input ref={linkInput} aria-label="Replay link" readOnly tabIndex={copyStatus === "manual" ? 0 : -1}
            className={copyStatus === "manual" ? "min-w-0 flex-1 rounded-md border border-gray-300 p-2 text-xs" : "absolute size-px opacity-0"}
            onFocus={event => event.target.select()} />
          {copyStatus === "copied" && <span role="status" className="text-sm text-gray-600">Link copied</span>}
          {copyStatus === "manual" && <span role="status" className="sr-only">Select the replay link and copy it.</span>}
          <Button type="button" size="sm" disabled={!canShare} onClick={event => void copy(event.currentTarget)}>
            {audience === "friends" ? "Copy friends link" : "Copy public link"}
          </Button>
        </div>
      </dialog>
    </>
  );
}
