// The groups the statistics count and the lists show. Both use these tests, so a number always equals the list it opens.
export const FINISHED = ["Completed", "Cancelled"];
export const UPCOMING = (j) => j.status === "Scheduled" || (j.kind === "scheduled" && ["Awaiting Worker", "Confirmed", "Finding Replacement"].includes(j.status));
/** Where a booking stands: each booking is at exactly one of these. */
export const stageOf = (j) => (FINISHED.includes(j.status) ? j.status : UPCOMING(j) ? "Scheduled" : j.worker ? "In Progress" : "Pending");

const among = (...list) => (j) => list.includes(j.status);
export const BOOKING_GROUPS = {
  Active: (j) => !FINISHED.includes(j.status) && !UPCOMING(j),
  "Pending requests": among("Requested", "Scheduled", "Searching", "Acknowledgement required", "Unassigned", "Awaiting Worker", "Finding Replacement"),
  Assigned: among("Assigned", "Confirmed"),
  Ongoing: among("On the way", "Arrived", "Inspection", "Quotation pending", "Quotation approved", "OTP verified", "In progress", "Supplement pending", "Awaiting payment", "Cash received", "Paid"),
  "Pending quotations": among("Quotation pending", "Supplement pending"),
  "Pending payments": among("Awaiting payment", "Cash received"),
  "Upcoming visits": (j) => j.scheduled > Date.now() / 1000 && !FINISHED.includes(j.status),
};
export const STAGES = ["Pending", "Scheduled", "In Progress", ...FINISHED, ...Object.keys(BOOKING_GROUPS)];
export const inStage = (j, stage) => (Object.hasOwn(BOOKING_GROUPS, stage) ? BOOKING_GROUPS[stage](j) : stageOf(j) === stage);

/** Applications, as the allocation figures of the server count them (modules/workspace.py). */
export const APPLICATION_GROUPS = {
  allocated: ["Allocated", (a) => Boolean(a.agent)],
  open: ["Open verifications", (a) => !a.closed],
  documents: ["Pending documents", (a) => !a.closed && a.documentStatus === "Pending"],
  physical: ["Pending physical", (a) => !a.closed && a.physicalStatus !== "Verified"],
  late: ["Verifications over 3 days old", (a) => !a.closed && a.submittedAt < Date.now() / 1000 - 3 * 86400],
  closed: ["Completed verifications", (a) => Boolean(a.closed)],
  correction: ["Correction required", (a) => a.status === "Correction Required"],
  approved: ["Approved", (a) => a.status === "Approved"],
  rejected: ["Rejected", (a) => ["Rejected", "Cancelled"].includes(a.status)],
};
export const inApplicationGroup = (a, group) => !group || Boolean(a && APPLICATION_GROUPS[group]?.[1](a));
export const APPLICATION_OPTIONS = Object.entries(APPLICATION_GROUPS).map(([id, [label]]) => [id, label]);

/** Where the money of a completed booking stands. Records that do not add up are never called pending. */
export const settlementState = (j, settled) => (settled ? "Settled" : j.legacyFinance || !j.ledger?.balanced ? "Reconciliation required" : j.settlementStatus || "Pending");

/** An active district that no active administrator looks after. */
export const unattended = (x) => x.active && !(x.admins || []).some((a) => a.active);
