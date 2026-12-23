type PendingExit = {
  id: string;
  offboarding_details?: { collection_status?: string | null; pending_collection_fo_id?: string | null } | null;
};

/** HR asked this field officer to collect the person's items; the exit finishes only when the officer confirms. */
export function isExitWaitingFor(guard: PendingExit, officerId: string): boolean {
  return guard.offboarding_details?.collection_status === "pending"
    && guard.offboarding_details?.pending_collection_fo_id === officerId;
}

/**
 * Who the Collections page lists: guards holding stock, plus every exit waiting
 * for this officer even when nothing is held any more (already taken back, or a
 * first try saved the stock but not the exit) — otherwise that exit could never
 * be finished.
 */
export function collectionGuards<T extends PendingExit>(guards: T[], holds: (id: string) => boolean, officerId: string): T[] {
  return guards.filter((g) => holds(g.id) || isExitWaitingFor(g, officerId));
}
