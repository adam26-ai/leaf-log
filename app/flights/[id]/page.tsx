import { UnitToggle } from "@/components/flight/unit-toggle";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { Download, Pencil } from "lucide-react";
import { getCurrentProfile, getCurrentUserId } from "@/lib/profile";
import { prisma } from "@/lib/prisma";
import {
  getFlightForViewer,
  listSharedReplayCompanions,
  trophiesForVisibleFlights,
  listFlightNavigation,
} from "@/lib/flights/repo";
import { normalizeVisibility } from "@/lib/flights/visibility";
import { kudoSummaryForViewer } from "@/lib/social/kudos";
import { listInstructorNotesForViewer } from "@/lib/ratings/notes";
import { activeSignoffsFor } from "@/lib/ratings/signoffs";
import { RATING_CRITERIA } from "@/lib/ratings/criteria";
import { AppHeader } from "@/components/app-header";
import { FlightHeader } from "@/components/flight/flight-header";
import { flightStatistics } from "@/lib/flights/statistics";
import { KeyStatistics } from "@/components/flight/key-statistics";
import { FlightViz } from "@/components/flight/flight-viz";
import { ShareToggle } from "@/components/flight/share-toggle";
import { ReplayShareButton } from "@/components/flight/replay-share";
import { readReplayShare, replaySharePath } from "@/lib/flights/replay-share";
import { KudosButton } from "@/components/flight/kudos-button";
import { InstructorNoteCard } from "@/components/flight/instructor-note-card";
import { SignoffForm } from "@/components/flight/signoff-form";
import { Card, CardBody } from "@/components/ui/card";
import { isLogbookEntry } from "@/lib/flights/recording";
import { EntryDetail } from "@/components/logbook/entry-detail";

// SignoffForm is a Client Component — only kind: "instructor" rows may
// cross that boundary as props. RATING_CRITERIA's `auto` rows carry a
// getValue function, which React Server Components cannot serialize into a
// client prop (this broke at runtime before the filter was added here).
const SIGNABLE_CRITERIA = RATING_CRITERIA.filter((c) => c.kind === "instructor");

export default async function FlightPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const share = readReplayShare(await searchParams);
  const viewer = await getCurrentProfile();
  const viewerId = viewer?.id ?? null;
  const replayViewerId = share?.audience === "friends" ? viewerId ?? await getCurrentUserId() : viewerId;
  if (share?.audience === "friends" && !replayViewerId) {
    const next = replaySharePath(id, share.companionIds, share.options, share.audience);
    redirect(`/sign-in?${new URLSearchParams({ next })}`);
  }

  const flight = await getFlightForViewer(id, replayViewerId, share?.audience);
  if (!flight) notFound();
  const visibility = normalizeVisibility(flight.visibility);
  const logbookEntry = isLogbookEntry(flight);
  const canReplay = !logbookEntry && flight.status === "ready" && flight.takeoffAt !== null && flight.landingAt !== null;
  if (share && !canReplay) notFound();

  const isOwner = viewerId === flight.ownerId;
  const warnings = Array.isArray(flight.parseWarnings)
    ? (flight.parseWarnings as string[])
    : [];
  const isViewerCurrentInstructor = viewerId !== null && viewerId === flight.instructorId;
  // These reads all depend on the authorized flight, not on each other.
  const [trophiesByFlight, kudoSummary, owner, instructorNotes, signoffs, navigationFlights, sharedCompanions] = await Promise.all([
    trophiesForVisibleFlights([flight]),
    viewerId ? kudoSummaryForViewer(flight.id, viewerId) : null,
    isOwner && viewer ? viewer : prisma.profile.findUnique({
          where: { id: flight.ownerId },
          select: { id: true, handle: true, displayName: true, avatarUpdatedAt: true },
        }),
    viewerId ? listInstructorNotesForViewer(flight.id, viewerId) : [],
    isViewerCurrentInstructor && viewerId ? activeSignoffsFor(flight.ownerId, viewerId) : [],
    listFlightNavigation(flight.ownerId, viewerId),
    share ? listSharedReplayCompanions(flight, share.companionIds, share.audience, replayViewerId) : undefined,
  ]);
  const trophies = trophiesByFlight[flight.id] ?? [];
  const signedCriterionKeys = new Set(signoffs.map(signoff => signoff.criterionKey));
  const navigationIndex = navigationFlights.findIndex((row) => row.id === flight.id);
  // Logs are newest-first: left goes to the previous (older) log and right
  // goes to the next (newer) log.
  const previousFlightId =
    navigationIndex >= 0 ? navigationFlights[navigationIndex + 1]?.id ?? null : null;
  const nextFlightId =
    navigationIndex > 0 ? navigationFlights[navigationIndex - 1]?.id ?? null : null;

  const replayHeader = (
    /* Above replay controls (30), below the sticky app navigation (40). */
    <div data-testid="flight-header" className="relative z-35 left-1/2 w-[calc(100vw-16px)] sm:w-[92vw] lg:w-[80vw] -translate-x-1/2">
      <FlightHeader
        flight={flight}
        trophies={trophies}
        isOwner={isOwner}
        previousFlightId={previousFlightId}
        nextFlightId={nextFlightId}
        actions={
          <div className="flex shrink-0 items-center gap-3">
            <UnitToggle />
            {isOwner && (
              <ShareToggle
                flightId={flight.id}
                visibility={visibility}
              />
            )}
            {kudoSummary && (
              <KudosButton
                flightId={flight.id}
                initialCount={kudoSummary.count}
                initialKudoed={kudoSummary.hasKudoed}
                canToggle={!isOwner}
              />
            )}
            {isOwner && (
              <a
                href={`/api/flights/${flight.id}/igc`}
                download
                title="Download original IGC"
                aria-label="Download original IGC"
                className="inline-flex items-center text-gray-600 hover:text-ink"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
              </a>
            )}
            {canReplay && <ReplayShareButton />}
            {isOwner && (
              <Link
                href={`/flights/${flight.id}/edit`}
                title="Edit flight"
                aria-label="Edit flight"
                className="inline-flex items-center gap-1.5 text-gray-600 hover:text-ink"
              >
                <Pencil className="h-4 w-4" aria-hidden="true" />
              </Link>
            )}
          </div>
        }
      />
    </div>
  );

  return (
    <div className="flex flex-1 flex-col">
      <AppHeader profile={viewer} />

      <main className="mx-auto w-full max-w-5xl flex-1 px-2 pt-3 sm:px-6">
        {(flight.status === "failed" || logbookEntry) && replayHeader}
        {flight.status === "failed" ? (
          <Card className="mt-8">
            <CardBody className="flex flex-col gap-2">
              <p className="font-condensed text-xl font-bold text-ink">
                We couldn&apos;t read this flight
              </p>
              <p className="text-gray-600">
                {flight.failureReason ?? "The file didn't contain a usable track."}
              </p>
            </CardBody>
          </Card>
        ) : (
          logbookEntry ? <>
            <div className="relative z-30 left-1/2 mt-2 w-[calc(100vw-16px)] sm:w-[92vw] lg:w-[80vw] -translate-x-1/2">
              <KeyStatistics flight={flight} canCalculateXc={isOwner} />
            </div>
            <div className="mt-2"><EntryDetail flightId={flight.id} source={flight.source} locationSource={flight.takeoffLocationSource} lat={flight.takeoffLat} lon={flight.takeoffLon} siteLat={flight.takeoffSiteLat} siteLon={flight.takeoffSiteLon} siteName={flight.takeoffSiteName ?? flight.landingSiteName} notes={flight.notes} owner={isOwner} /></div>
          </> : (
          <FlightViz
            replayHeader={replayHeader}
            primaryVisibility={visibility}
            landingMs={flight.landingAt?.getTime()}
            sharedCompanions={sharedCompanions}
            sharedAudience={share?.audience}
            sharedOptions={share?.options}
            unavailableSharedFlights={(share?.companionIds.length ?? 0) - (sharedCompanions?.length ?? 0)}
            viewerId={viewerId}
            primaryStatistics={flightStatistics(flight)}
            primaryPilot={{ id: flight.ownerId, handle: owner?.handle ?? "", displayName: owner?.displayName || owner?.handle || "Pilot", avatarUpdatedAt: owner?.avatarUpdatedAt?.toISOString() ?? null }}
            xcScore={flight.xcScore}
            key={share ? `${flight.id}:${JSON.stringify(share)}` : flight.id}
            flightId={flight.id}
            canAddPhotos={isOwner}
            takeoffMs={flight.takeoffAt ? flight.takeoffAt.getTime() : 0}
            offsetMin={flight.localUtcOffsetMinutes ?? 0}
            notes={flight.notes}
          />
          )
        )}

        {(instructorNotes.length > 0 || isViewerCurrentInstructor) && (
          <div className="mt-8">
            <InstructorNoteCard
              flightId={flight.id}
              notes={instructorNotes}
              viewerId={viewerId}
              isViewerCurrentInstructor={isViewerCurrentInstructor}
            />
          </div>
        )}

        {isViewerCurrentInstructor && (
          <div className="mt-8">
            <SignoffForm
              flightId={flight.id}
              criteria={SIGNABLE_CRITERIA}
              signedCriterionKeys={signedCriterionKeys}
            />
          </div>
        )}

        {isOwner && warnings.length > 0 && (
          <Card className="mt-8 border-brand-blue/40 bg-brand-blue/5">
            <CardBody className="flex flex-col gap-1">
              <p className="font-condensed text-sm font-bold tracking-wide text-ink">
                A few notes about this file
              </p>
              <ul className="list-disc pl-5 text-sm text-gray-600">
                {warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </CardBody>
          </Card>
        )}
      </main>
    </div>
  );
}
