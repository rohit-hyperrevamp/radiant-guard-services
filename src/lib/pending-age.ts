/** "Over 3 days" for anything waiting on someone: the Pending tracker and the Morning brief share it. */
export const PENDING_LATE_HOURS = 72;

export const pendingHours = (since: string, now = Date.now()) =>
  (now - new Date(since).getTime()) / 3_600_000;

export const isPendingLate = (since: string, now = Date.now()) =>
  pendingHours(since, now) > PENDING_LATE_HOURS;
