import { AssignedDistricts } from "./Regions";
import i18n from "i18next";
import { jobTitle } from "../catalogPrice";
import { Suspense, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity, BadgeCheck, Ban, BarChart3, Bell, Briefcase, CalendarClock, CircleCheck, CircleX,
  ClipboardCheck, ClipboardList, Clock, FileText, Handshake, HardHat, Hourglass, IndianRupee,
  Percent, Scale, ShieldAlert, ShieldCheck, UserCheck, Users, UserX, Wallet, Wifi, WifiOff, Wrench,
} from "lucide-react";
import { Dialog, KpiGrid, Status, cardOpen } from "./ui";
import { adminBase, may } from "../../services/portal";
import "./admin.css";
import "../site/account.css";
import "../portal.css";
import { lazyPage } from "../../services/lazyPage";

const Bars = lazyPage(() => import("./Bars"), true);

// ----- Dashboard -----

const inr = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", minimumFractionDigits: 2 }).format(n) : "—";
};
const num = (v) => (v == null || (typeof v === "number" && !Number.isFinite(v)) ? "—" : typeof v === "number" ? v.toLocaleString("en-IN") : v);

// The 24 existing Admin metrics, grouped. Labels match the existing stats in main.jsx exactly; values are not recalculated here.
const CATEGORIES = [
  { title: "Bookings and Requests", tone: "ef-grad-lavender", items: ["Total requests", "Active bookings", "Scheduled bookings", "Completed bookings", "Cancelled bookings", "Pending requests", "Assigned", "Ongoing", "Cancelled"] },
  { title: "Workforce and Verification", tone: "ef-grad-steel", items: ["Agents", "All Workers", "Pending verification", "Approved workers", "Rejected workers", "Active workers", "online", "busy", "offline"] },
  { title: "Financial Overview", tone: "ef-grad-sage", items: ["Revenue (INR)", "Commission (INR)", "Pending quotations", "Pending payments", "Pending settlements"] },
  { title: "Customer and Administration", tone: "ef-grad-lavender", items: ["Customers", "Notifications", "Open disputes"] },
];
const LABELS = { online: "Online", offline: "Offline", busy: "Busy" };
const CURRENCY = new Set(["Revenue (INR)", "Commission (INR)"]);
const METRIC_META = {
  "Total requests": ["purple", ClipboardList, "Bookings", "bookings"],
  "Active bookings": ["blue", Activity, "Bookings?stage=Active", "bookings"],
  "Scheduled bookings": ["amber", CalendarClock, "Bookings?stage=Scheduled", "bookings"],
  "Completed bookings": ["green", CircleCheck, "Bookings?stage=Completed", "bookings"],
  "Cancelled bookings": ["red", CircleX, "Bookings?stage=Cancelled", "bookings"],
  "Pending requests": ["amber", Clock, "Bookings?stage=Pending%20requests", "bookings"],
  Assigned: ["blue", UserCheck, "Bookings?stage=Assigned", "bookings"],
  Ongoing: ["blue", Wrench, "Bookings?stage=Ongoing", "bookings"],
  Cancelled: ["red", Ban, "Bookings?stage=Cancelled", "bookings"],
  Agents: ["purple", Users, "Agents", "agents"],
  "All Workers": ["purple", HardHat, "Workers", "workers"],
  "Pending verification": ["amber", ShieldCheck, "Verification", "workers"],
  "Approved workers": ["green", BadgeCheck, "Workers?show=approved", "workers"],
  "Rejected workers": ["red", CircleX, "Workers?show=rejected", "workers"],
  "Active workers": ["blue", Activity, "Workers?show=active", "workers"],
  online: ["green", Wifi, "Workers?availability=Online", "workers"],
  busy: ["blue", Briefcase, "Workers?availability=Busy", "workers"],
  offline: ["neutral", WifiOff, "Workers?availability=Offline", "workers"],
  "Revenue (INR)": ["teal", IndianRupee, "Transactions", "finance"],
  "Commission (INR)": ["teal", Percent, "Commissions", "finance"],
  "Pending quotations": ["amber", FileText, "Bookings?stage=Pending%20quotations", "bookings"],
  "Pending payments": ["amber", Hourglass, "Bookings?stage=Pending%20payments", "bookings"],
  "Pending settlements": ["amber", Scale, "Settlements?status=Pending", "finance"],
  Customers: ["purple", Users, "Customers", "customers"],
  Notifications: ["blue", Bell, null, null],
  "Open disputes": ["red", ShieldAlert, "Disputes?tab=disputes&status=Open", "disputes"],
};

const STAT_ICONS = [ClipboardList, HardHat, Wallet, Users];
function AllStatsModal({ stats, user, onClose }) {
  const { t } = useTranslation();
  return (
    <Dialog open onClose={onClose} size="xl" icon={BarChart3} title={t("All Statistics")} subtitle={t("Complete operational and financial overview.")}>
      {CATEGORIES.map((c, i) => {
        const GroupIcon = STAT_ICONS[i];
        const items = c.items.map((label) => {
          const [color, Icon, route, perm] = METRIC_META[label] || ["purple", ClipboardList, null, null];
          const val = label in stats ? (CURRENCY.has(label) ? inr(stats[label]) : num(stats[label])) : "—";
          const allowed = route && (!perm || may(user, perm));
          return {
            key: label,
            label: LABELS[label] || label,
            value: val,
            color,
            icon: Icon,
            ...(allowed
              ? { to: adminBase() + "/" + route, onClick: onClose }
              : label === "Notifications"
                ? { onClick: () => { onClose(); setTimeout(() => document.querySelector(".top-bell")?.click(), 0); } }
                : { onClick: onClose }),
          };
        });
        return (
          <KpiGrid key={c.title} title={c.title} icon={GroupIcon} columns={items.length === 5 ? 5 : 3} items={items} />
        );
      })}
    </Dialog>
  );
}

function ServicePerformance({ d }) {
  const { t } = useTranslation();
  const [span, setSpan] = useState(7);
  // The chosen days (India time): bookings created per day, and bookings that reached "Completed" that day (status history).
  const data = useMemo(() => {
    const day = (s) => new Date(s * 1000).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    const days = [...Array(span)].map((_, i) => {
      const dt = new Date(Date.now() - (span - 1 - i) * 86400000);
      return { key: dt.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }), name: dt.toLocaleDateString("en-IN", { ...(span === 7 ? { weekday: "short" } : { day: "numeric", month: "short" }), timeZone: "Asia/Kolkata" }), requests: 0, completed: 0 };
    });
    const index = Object.fromEntries(days.map((x) => [x.key, x]));
    for (const j of d.jobs || []) if (j.created && index[day(j.created)]) index[day(j.created)].requests++;
    const done = new Set();
    for (const h of d.timeline || []) {
      if (h.status === "Completed" && !done.has(h.job) && index[day(h.at)]) { done.add(h.job); index[day(h.at)].completed++; }
    }
    return days;
  }, [d.jobs, d.timeline, span]);
  const any = data.some((x) => x.requests || x.completed);
  return (
    <article className="ef-card">
      <div className="ef-panel-head">
        <div>
          <h2>{t("Service Performance")}</h2>
          <p>{t("Bookings received and jobs completed each day")}</p>
        </div>
        <div className="chart-tools">
          <div className="ef-legend">
            <span><i style={{ background: "#CCA3FF" }} />{t("Service requests")} <b>{data.reduce((n, x) => n + x.requests, 0)}</b></span>
            <span><i style={{ background: "#6941A5" }} />{t("Completed jobs")} <b>{data.reduce((n, x) => n + x.completed, 0)}</b></span>
          </div>
          <select aria-label={t("Period")} value={span} onChange={(e) => setSpan(Number(e.target.value))}>
            {[7, 14, 30].map((n) => <option key={n} value={n}>{t("Last {{n}} days", { n })}</option>)}
          </select>
        </div>
      </div>
      {any ? (
        <div className="chart-box" role="img" aria-label={t("Service Performance") + ": " + data.map((x) => `${x.name} ${x.requests}/${x.completed}`).join(", ")}>
          <Suspense fallback={null}>
            <Bars
              data={data}
              bars={[["requests", t("Service requests"), "#CCA3FF"], ["completed", t("Completed jobs"), "#6941A5"]]}
              chart={{ barGap: 4, barCategoryGap: "28%", margin: { top: 6, right: 4, left: -18, bottom: 0 } }}
              size={26}
              tooltip={{ cursor: { fill: "rgba(235,218,255,0.45)" }, contentStyle: { borderRadius: 8, border: "1px solid rgba(105,65,165,0.2)", fontSize: 12 } }}
            />
          </Suspense>
        </div>
      ) : (
        <div className="ef-empty">{t("No bookings in this period.")}</div>
      )}
    </article>
  );
}

function RecentRequests({ jobs }) {
  const nav = useNavigate();
  const { t } = useTranslation();
  const rows = [...(jobs || [])].sort((a, b) => (b.created || 0) - (a.created || 0)).slice(0, 4);
  return (
    <article className="ef-card">
      <div className="ef-panel-head">
        <div>
          <h2>{t("Recent Requests")}</h2>
          <p>{t("Latest service requests")}</p>
        </div>
        <Link to={adminBase() + "/Bookings"} className="ef-link">{t("View all requests")}</Link>
      </div>
      {rows.length ? (
        <ul className="ef-recent">
          {rows.map((j) => (
            <li key={j._id} className="ef-row-click" {...cardOpen(() => nav(adminBase() + "/Bookings#booking-" + encodeURIComponent(j._id)), i18n.t("Open booking") + " " + j._id.slice(-6).toUpperCase())}>
              <span className="ef-stat-icon" aria-hidden><ClipboardList size={16} /></span>
              <div className="ef-recent-text">
                <b>{jobTitle(j)}</b>
                <small><span>{t("Booking ID")}: {j._id.slice(-6).toUpperCase()}</span> <span>{j.area}</span></small>
              </div>
              <Status value={j.status} />
            </li>
          ))}
        </ul>
      ) : (
        <div className="ef-empty">{t("No service requests yet.")}</div>
      )}
    </article>
  );
}

export function AdminDashboard({ stats: statList, d }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const trigger = useRef(null);
  const stats = Object.fromEntries(statList);
  const close = () => {
    setOpen(false);
    setTimeout(() => trigger.current?.focus(), 0);
  };
  const canBookings = may(d.user, "bookings");
  const topCards = [
    { key: "Total requests", label: "Total Requests", value: num(stats["Total requests"]), color: "purple", icon: ClipboardCheck, hint: "All service requests", ...(canBookings ? { to: adminBase() + "/Bookings" } : { onClick: () => setOpen(true) }) },
    { key: "Active bookings", label: "Active Bookings", value: num(stats["Active bookings"]), color: "blue", icon: Activity, hint: "Open and in progress, excluding scheduled", ...(canBookings ? { to: adminBase() + "/Bookings?stage=Active" } : { onClick: () => setOpen(true) }) },
    { key: "Completed bookings", label: "Completed Jobs", value: num(stats["Completed bookings"]), color: "green", icon: CircleCheck, hint: "Services completed", ...(canBookings ? { to: adminBase() + "/Bookings?stage=Completed" } : { onClick: () => setOpen(true) }) },
    { key: "Pending requests", label: "Pending Requests", value: num(stats["Pending requests"]), color: "amber", icon: Clock, hint: "Awaiting assignment", ...(canBookings ? { to: adminBase() + "/Bookings?stage=Pending%20requests" } : { onClick: () => setOpen(true) }) },
  ];
  const attendItems = [
    { label: "Pending verification", value: num(stats["Pending verification"]), color: "amber", icon: ShieldCheck, to: adminBase() + "/Verification", perm: "workers" },
    { label: "Unassigned bookings", value: num((d.jobs || []).filter((j) => j.status === "Unassigned").length), color: "red", icon: UserX, to: adminBase() + "/Bookings?status=Unassigned", perm: "bookings" },
    { label: "Skill requests", value: num((d.skills || []).filter((x) => x.status === "Pending").length), color: "amber", icon: Briefcase, to: adminBase() + "/Skills", perm: "workers" },
    { label: "Open disputes", value: num(stats["Open disputes"]), color: "red", icon: ShieldAlert, to: adminBase() + "/Disputes?tab=disputes&status=Open", perm: "disputes" },
    { label: "Pending settlements", value: num(stats["Pending settlements"]), color: "amber", icon: Handshake, to: adminBase() + "/Settlements?status=Pending", perm: "finance" },
  ].filter((x) => may(d.user, x.perm));
  const allocItems = d.allocationStats ? [
    { label: "Applications", value: num(d.allocationStats.totalApplications), color: "purple", icon: FileText, to: adminBase() + "/Worker Allocations?tab=applications" },
    { label: "Allocated", value: num(d.allocationStats.allocatedApplications), color: "blue", icon: UserCheck, to: adminBase() + "/Worker Allocations?tab=applications&group=allocated" },
    { label: "Unassigned", value: num(d.allocationStats.unassignedApplications), color: "amber", icon: UserX, to: adminBase() + "/Worker Allocations?tab=unassigned" },
    { label: "Pending", value: num(d.allocationStats.pendingVerifications), color: "amber", icon: Clock, to: adminBase() + "/Worker Allocations?tab=applications&group=open" },
    { label: "Available agents", value: num(d.allocationStats.availableAgents), color: "green", icon: Users, to: adminBase() + (may(d.user, "agents") ? "/Agents?workload=Available" : "/Worker Allocations") },
    { label: "Occupied agents", value: num(d.allocationStats.occupiedAgents), color: "blue", icon: Briefcase, to: adminBase() + (may(d.user, "agents") ? "/Agents?workload=Occupied" : "/Worker Allocations") },
  ] : [];
  return (
    <>
      <div className="ef-page-head">
        <div>
          <h1>{t("Dashboard overview")}</h1>
          <p>{t("Monitor your workforce and service operations.")}</p>
        </div>
        <div className="ef-actions">
          <button ref={trigger} type="button" className="ef-btn ef-btn-outline" aria-haspopup="dialog" onClick={() => setOpen(true)}>
            <BarChart3 size={16} aria-hidden />
            {t("All Statistics")}
          </button>
          <button type="button" className="ef-btn ef-btn-solid" onClick={() => nav(adminBase() + "/Bookings")}>
            {t("View Requests")}
          </button>
        </div>
      </div>
      <KpiGrid columns={4} items={topCards} />
      <div className="ef-row">
        <ServicePerformance d={d} />
        <RecentRequests jobs={d.jobs} />
      </div>
      <div className="dash-foot">
        {attendItems.length > 0 && (
          <KpiGrid title="Needs your attention" icon={ShieldAlert} columns={attendItems.length} items={attendItems} />
        )}
        {d.allocationStats && (
          <KpiGrid
            title="Worker allocations"
            icon={Users}
            columns={3}
            actions={<Link className="ef-link" to={adminBase() + "/Worker Allocations"}>{t("View all")}</Link>}
            items={allocItems}
          />
        )}
      </div>
      <AssignedDistricts d={d} />
      {open && <AllStatsModal stats={stats} user={d.user} onClose={close} />}
    </>
  );
}
