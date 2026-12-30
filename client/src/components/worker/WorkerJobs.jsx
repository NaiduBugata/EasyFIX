// All of the Worker's bookings on one page: requests to answer, jobs under way, coming visits and what is finished.
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BriefcaseBusiness, CalendarClock, History, Inbox } from "lucide-react";
import WorkerSchedule from "../WorkerSchedule";
import { JobCards, isUpcoming } from "../PortalViews";
import { jobTitle } from "../catalogPrice";
import { Empty, PageHeader, SearchBox, Toolbar, shortRef } from "../admin/ui";
import { AvailabilityCall, OfferCards, availabilityCalls, useOffers } from "./Offers";
import { useTab } from "./PageTabs";
import { dayOf } from "../WorkerEarnings";
import PageTransition from "../PageTransition";
import "./worker.css";

const finished = (j) => ["Completed", "Cancelled"].includes(j.status);
const KINDS = [
  ["incoming", "Incoming", Inbox],
  ["active", "Active", BriefcaseBusiness],
  ["scheduled", "Scheduled", CalendarClock],
  ["history", "History", History],
];
/** Every booking is in exactly one place. */
export const tabOf = (j) => (finished(j) ? "history" : isUpcoming(j) ? "scheduled" : "active");
const NONE = { active: "No active bookings", scheduled: "No upcoming visits", history: "No finished bookings yet" };

export default function WorkerJobs({ d, send, Job, onAccepted }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const { live, left } = useOffers(d.offers || [], d.time);
  const calls = availabilityCalls(d);
  const all = d.jobs || [];
  const count = { incoming: live.length + calls.length };
  for (const id of ["active", "scheduled", "history"]) count[id] = all.filter((j) => tabOf(j) === id).length;
  // Without a choice the page opens where there is something to do, and stays there.
  const [first] = useState(() => ["incoming", "active", "scheduled"].find((id) => count[id]) || "incoming");
  const tab = useTab(KINDS.map(([id]) => id), first);
  const w = d.workers?.[0];
  const q = query.trim().toLowerCase();
  // "Completed Today" on the Overview counts the services paid today.
  const [params] = useSearchParams();
  const paidToday = tab === "history" && params.get("day") === "today" && new Set((d.payoutSummary?.history || []).filter((x) => dayOf(x.at) === dayOf(d.time)).map((x) => x.job));
  const rows = all.filter((j) => tabOf(j) === tab && (!paidToday || paidToday.has(j._id)) && [jobTitle(j), j.service, j.area, j.status, t(j.status), j.customerName, j.contact?.name, shortRef(j._id)].filter(Boolean).join(" ").toLowerCase().includes(q));
  if (tab === "scheduled") rows.sort((a, b) => (a.scheduled || 0) - (b.scheduled || 0));
  return (
    <div className="ef-page">
      <PageHeader title="Jobs" />
      <nav className="wk-kinds" aria-label={t("Jobs")}>
        {KINDS.map(([id, label, Icon]) => (
          <Link key={id} to={"/worker/Jobs?tab=" + id} data-kind={id} aria-current={id === tab ? "page" : undefined}>
            <Icon size={18} aria-hidden="true" /> <span>{t(label)}</span> <b>{count[id]}</b>
          </Link>
        ))}
      </nav>
      {/* A visit that must be confirmed now is shown whichever section is open. */}
      {calls.map((j) => <AvailabilityCall key={j._id} j={j} />)}
      <PageTransition className="wk-results" key={tab} id={tab}>
        {tab === "incoming" ? (
          <>
            {live.length > 0 && <OfferCards offers={live} left={left} onAccepted={onAccepted} />}
            {!count.incoming && (
              <Empty title="No pending requests">
                {t(w?.state === "online" ? "New requests appear here and on every page as soon as they arrive." : w?.state === "busy" ? "You receive new requests after your current job." : "Go online to receive requests.")}
              </Empty>
            )}
          </>
        ) : (
          <>
            <Toolbar onReset={() => setQuery("")} resetDisabled={!query}>
              <SearchBox value={query} onChange={(x) => setQuery(String(x || ""))} label="Search bookings" placeholder="Search bookings" />
            </Toolbar>
            {paidToday && <p className="ef-note fig-note" data-tone="info" role="status"><span><b>{t("Completed Today")}</b> {paidToday.size}</span> <Link className="ef-btn ef-btn-secondary ef-btn-sm" to="/worker/Jobs?tab=history" replace>{t("Show all")}</Link></p>}
            {rows.length ? <JobCards rows={rows} d={d} role="worker" send={send} Job={Job} /> : <Empty title={q ? "No matching bookings" : NONE[tab]} />}
            {tab === "scheduled" && <WorkerSchedule w={w} time={d.time} />}
          </>
        )}
      </PageTransition>
    </div>
  );
}
