// A list opened from a figure of the overview shows exactly the records the server counted for it (GET /platform/records).
import React from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import { adminBase, may } from "../../services/portal";
import { useLoaded } from "./ServiceLocations";
import { useRouteFilters } from "./route";
import { inrPaise } from "./ui";

const NEEDS = { Bookings: "bookings", Workers: "workers", Agents: "agents", Customers: "customers", Transactions: "finance", Settlements: "finance", Disputes: "disputes" };
const LABELS = {
  "bookings.total": "Total bookings", "bookings.active": "Active bookings", "bookings.scheduled": "Scheduled bookings", "bookings.pending": "Pending requests", "bookings.completed": "Completed bookings",
  "bookings.cancelled": "Cancelled bookings", "bookings.ended": "Ended bookings total", "bookings.unassigned": "Unassigned bookings",
  "workforce.admins": "Administrators", "workforce.agents": "Agents", "workforce.workers": "Workers", "workforce.approved": "Approved workers", "workforce.working": "Active workers", "workforce.online": "Online",
  "workforce.busy": "Busy", "workforce.offline": "Offline", "workforce.pending": "Pending verifications",
  "customers.total": "Registered customers", "customers.active": "Active customers", "customers.new": "New customers", "customers.returning": "Returning customers",
  "locations.total": "Total locations", "locations.active": "Active locations", "locations.inactive": "Inactive locations", "locations.short": "Too few workers",
  "finance.payments": "Payments", "finance.customerPayments": "Customer payments", "finance.completedValue": "Service transaction value", "finance.commissionEarned": "Commission earned",
  "finance.commissionCollected": "Commission collected", "finance.commissionOutstanding": "Commission outstanding", "finance.workerEarnings": "Worker earnings", "finance.online": "Online payments", "finance.cash": "Cash collections",
  "finance.pendingPayments": "Pending payments", "finance.pendingSettlements": "Pending settlements", "finance.refundsRequested": "Refunds requested", "finance.refundsApproved": "Refunds approved",
  "finance.adjustments": "Adjustments", "finance.netRevenue": "Net platform revenue", "finance.settledToWorkers": "Paid to workers", "finance.settledFromWorkers": "Received from workers",
  "finance.dueFromWorkers": "To receive from workers", "finance.payableToWorkers": "To pay to workers",
};

/** The address of the list behind a figure, with the places, category and dates the figure was counted for. Nothing when the person may not open that page. */
export function figureLink(user, page, of, params = {}, extra = {}) {
  if (!may(user, NEEDS[page])) return undefined;
  const by = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
  return adminBase() + "/" + page + "?" + new URLSearchParams({ ...extra, of, ...(by && { by }) });
}

export function useFigureList(stamp) {
  const [f, set] = useRouteFilters({ of: "", by: "" });
  const asked = f.of + "?" + f.by;
  const { data, error, again } = useLoaded(f.of ? "/platform/records" : null, { ...Object.fromEntries(new URLSearchParams(f.by)), of: f.of }, stamp, (x) => ({ ...x, asked }));
  const found = data?.asked === asked ? data : null;
  const ids = React.useMemo(() => found && new Set(found.rows.map((x) => x._id)), [found]);
  return { on: Boolean(f.of), of: f.of, by: f.by, ids, found, error, again, clear: () => set({ of: "", by: "" }), has: (id) => !f.of || Boolean(ids?.has(id)) };
}

export function FigureNote({ list }) {
  const { t } = useTranslation();
  if (!list.on) return null;
  return (
    <div className="ef-note fig-note" data-tone={list.error && !list.found ? "danger" : "info"} role="status">
      <span>
        <b>{t(LABELS[list.of] || "Records")}</b>{" "}
        {list.found ? <>{list.found.rows.length}{list.found.total != null && <span className="fig-sum">{t("Total")}: {inrPaise(list.found.total)}</span>}</> : t(list.error || "Loading…")}
      </span>
      {list.error && !list.found && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={list.again}>{t("Try again")}</button>}
      <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={list.clear}><X size={14} aria-hidden="true" /> {t("Show all")}</button>
    </div>
  );
}
