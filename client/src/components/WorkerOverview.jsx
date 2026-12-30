// The Worker's day: four figures, what to do now, and the coming visits. Everything comes from the bookings the server sent.
import { useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BriefcaseBusiness, CalendarCheck, CalendarClock, ChevronRight, CircleCheck, ClipboardCheck, Hourglass, Inbox, IndianRupee, ListChecks, MapPin, Navigation, Phone, Wallet, Wrench } from "lucide-react";
import { DIRECT_STEPS, JobStages, ManageBooking, STEP_LABELS, isActive, isUpcoming, nextStep } from "./PortalViews";
import { OfferCards, useOffers } from "./worker/Offers";
import { dayOf } from "./WorkerEarnings";
import { jobTitle } from "./catalogPrice";
import { useMinute } from "./admin/AgentTasks";
import { callName } from "./admin/callName";
import { InformationTile, KpiGrid, Section, Status, inr, when } from "./admin/ui";
import "./admin/agent-portal.css";
import "./worker/worker.css";

// What each stage of a job asks of the Worker, and how soon it matters.
const TODO = {
  Assigned: ["New booking assigned to you", "visits", 2],
  Confirmed: ["Time to travel to the customer", "visits", 2],
  "On the way": ["Mark your arrival", "visits", 3],
  Arrived: ["Start the inspection", "visits", 3],
  Inspection: ["Prepare quotation", "visits", 3],
  "Quotation approved": ["Enter customer OTP", "visits", 3],
  "OTP verified": ["Start the work", "visits", 3],
  "In progress": ["Finish work", "visits", 3],
  "Awaiting payment": ["Collect payment", "decisions", 2],
  Paid: ["Finish booking", "decisions", 2],
  "Cash received": ["Waiting for the customer to confirm the payment", "wait", 4],
  "Quotation pending": ["Waiting for the customer's decision", "wait", 4],
  "Supplement pending": ["Waiting for the customer's decision", "wait", 4],
};
const ICON = { confirm: CalendarCheck, visits: ClipboardCheck, decisions: Wallet, wait: Hourglass };
const place = (j) => [j.area, j.city].filter(Boolean).join(", ");

// The job the Worker is doing: the one that has come furthest before its payment, or else the first that waits for a step.
const ORDER = ["In progress", "Supplement pending", "OTP verified", "Quotation approved", "Quotation pending", "Inspection", "Arrived", "On the way", "Awaiting payment", "Cash received", "Paid", "Assigned", "Confirmed"];
const currentJob = (jobs) => jobs.filter((j) => isActive(j) && ORDER.includes(j.status)).sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))[0];

function attention(d) {
  const rows = [];
  for (const j of d.jobs || []) {
    if (j.status === "Confirmed" && j.availability?.state === "requested") rows.push({ id: j._id, title: "Confirm your availability", kind: "confirm", rank: 1, j });
    else if (TODO[j.status] && (!isUpcoming(j) || j.scheduled <= d.time + 3600)) rows.push({ id: j._id, title: TODO[j.status][0], kind: TODO[j.status][1], rank: TODO[j.status][2], j });
  }
  return rows.sort((a, b) => a.rank - b.rank || (a.j.scheduled || a.j.created || 0) - (b.j.scheduled || b.j.created || 0));
}

function Cards({ d, offers }) {
  const jobs = d.jobs || [];
  const today = dayOf(d.time);
  return (
    <KpiGrid
      columns={4}
      items={[
        { key: "incoming", label: "Incoming Requests", value: offers, color: "purple", icon: Inbox, to: "/worker/Jobs?tab=incoming" },
        { key: "active", label: "Active Jobs", value: jobs.filter(isActive).length, color: "blue", icon: BriefcaseBusiness, to: "/worker/Jobs?tab=active" },
        { key: "completed", label: "Completed Today", value: (d.payoutSummary?.history || []).filter((x) => dayOf(x.at) === today).length, color: "green", icon: CircleCheck, to: "/worker/Jobs?tab=history&day=today" },
        { key: "earnings", label: "Today's Earnings", value: inr((d.payoutSummary?.todayPaise || 0) / 100), color: "teal", icon: IndianRupee, to: "/worker/Earnings?day=today" },
      ]}
    />
  );
}

function Row({ kind, icon: Icon, title, text, time, onClick }) {
  return (
    <li>
      <button type="button" className="task-row" data-kind={kind} onClick={onClick}>
        <span className="wk-icon"><Icon size={17} aria-hidden="true" /></span>
        <span className="task-text"><b>{title}</b><small>{text}</small></span>
        {time > 0 && <span className="task-time"><CalendarClock size={14} aria-hidden="true" /><small>{when(time)}</small></span>}
        <ChevronRight size={17} aria-hidden="true" />
      </button>
    </li>
  );
}

/** The job under way: where, for whom, and the one button for its next step. */
function CurrentJob({ j, send, onOpen, onManage }) {
  const { t } = useTranslation();
  const next = nextStep(j, "worker");
  const direct = DIRECT_STEPS.includes(next);
  return (
    <Section title="Current Job" icon={Wrench} actions={<Status value={j.status} label={j.status === "In progress" ? t("Work in Progress") : undefined} />}>
      <div className="wk-now-body">
        <div><h3>{jobTitle(j)}</h3><p>{t(TODO[j.status]?.[0] || j.status)}</p></div>
        <JobStages j={j} />
        <dl className="ef-fields" data-columns="3">
          <InformationTile label="Customer" value={j.customerName || j.contact?.name} />
          <InformationTile label="Address" value={j.address || place(j)} />
          {j.scheduled > 0 && <InformationTile label="Visit time" value={when(j.scheduled)} />}
        </dl>
        <div className="ef-btn-row">
          {next && <button type="button" className="ef-btn ef-btn-primary" onClick={() => (direct ? send("job/" + j._id, { action: next }) : onManage(j._id))}>{t(direct ? next : STEP_LABELS[next] || next)}</button>}
          {j.location?.coordinates && <button type="button" className="ef-btn ef-btn-secondary" onClick={() => onOpen(j._id)}><Navigation size={16} aria-hidden="true" /> {t("Directions")}</button>}
          {j.contact?.phone && <a className="ef-btn ef-btn-secondary" href={"tel:" + j.contact.phone}><Phone size={16} aria-hidden="true" /> {t("Call customer")}</a>}
          <button type="button" className="ef-btn ef-btn-ghost" onClick={() => onManage(j._id)}>{t("Manage booking")}</button>
        </div>
      </div>
    </Section>
  );
}

/** `onOpen` shows a booking's own window at its map; the actions of a job open in the window the Bookings page uses. */
export default function WorkerOverview({ d, Job, send, onOpen }) {
  const { t } = useTranslation();
  const { live, left } = useOffers(d.offers || [], d.time);
  const [managed, setManaged] = useState(null);
  useMinute();
  const now = currentJob(d.jobs || []);
  const todo = attention(d).filter((x) => x.id !== now?._id);
  const visits = (d.jobs || []).filter((j) => isUpcoming(j) && j._id !== now?._id && !todo.some((x) => x.id === j._id)).sort((a, b) => (a.scheduled || 0) - (b.scheduled || 0));
  const some = 5;
  const more = (all, to) => all.length > some && <Link className="ef-link" to={"/worker/" + to}>{t("View all {{n}}", { n: all.length })}</Link>;
  return (
    <div className="wk-day">
      <Cards d={d} offers={live.length} />
      {live.length > 0 && <OfferCards offers={live} left={left} onAccepted={onOpen} />}
      {now && <CurrentJob j={now} send={send} onOpen={onOpen} onManage={setManaged} />}
      <div className="wk-columns">
        <Section title="What Needs Your Attention" icon={ListChecks} actions={more(todo, "Jobs?tab=active")}>
          {todo.length ? (
            <ul className="task-list" aria-label={t("What Needs Your Attention")}>
              {todo.slice(0, some).map((x) => <Row key={x.id} kind={x.kind} icon={ICON[x.kind]} title={t(x.title)} text={[jobTitle(x.j), place(x.j)].filter(Boolean).join(", ")} time={x.kind === "confirm" ? x.j.scheduled : 0} onClick={() => setManaged(x.j._id)} />)}
            </ul>
          ) : (
            <p className="wk-done" role="status"><CircleCheck size={20} aria-hidden="true" /> {t(now || live.length ? "Nothing else is waiting" : "You're all caught up")}</p>
          )}
        </Section>
        <Section title="Upcoming Visits" icon={CalendarClock} actions={more(visits, "Jobs?tab=scheduled")}>
          {visits.length ? (
            <ul className="task-list" aria-label={t("Upcoming Visits")}>
              {visits.slice(0, some).map((j) => <Row key={j._id} kind="visits" icon={MapPin} title={jobTitle(j)} text={place(j)} time={j.scheduled} onClick={() => onOpen(j._id)} />)}
            </ul>
          ) : (
            <p className="ef-muted">{t("No upcoming visits")}</p>
          )}
        </Section>
      </div>
      <ManageBooking j={managed && d.jobs.find((j) => j._id === managed)} role="worker" Job={Job} onClose={() => setManaged(null)} />
    </div>
  );
}
/** The Worker's whole name, or the part used in greetings when it is long. */
export const greetName = (name) => (String(name || "").trim().length <= 22 ? String(name || "").trim() : callName(name));
