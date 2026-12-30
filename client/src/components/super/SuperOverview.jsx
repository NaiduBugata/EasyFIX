// The whole business at a glance, for everything or for the places, people and days chosen above.
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Activity, AlertTriangle, BadgeCheck, Ban, Banknote, CalendarClock, CheckCircle2, CircleCheckBig, CircleX,
  ClipboardList, Clock, CreditCard, HandCoins, HardHat, Hourglass, IndianRupee, MapPin, MapPinned, Percent,
  Repeat, Scale, ShieldAlert, SlidersHorizontal, TrendingUp, Undo2, UserCheck, UserCog, UserPlus, Users, Wallet,
  Wifi, WifiOff,
} from "lucide-react";
import { DataTable, Dialog, Fields, PageHeader, Section, Status, inrPaise } from "../admin/ui";
import { figureLink } from "../admin/FigureList";
import { useLoaded } from "../admin/ServiceLocations";
import { Columns, FigureFilters, Figures, Ranking, Switch, adminRoute, useFigureFilters, useStamp } from "./parts";

const PURPLE = "#6941A5", LAVENDER = "#CCA3FF";
const TRENDS = {
  bookings: { label: "Booking trends", series: [["bookings", "Bookings received", LAVENDER], ["completed", "Of these, completed", PURPLE]] },
  commission: { label: "Commission trends", money: true, series: [["commission", "Commission earned", PURPLE]] },
  customers: { label: "Customer growth", series: [["customers", "New customers", PURPLE]] },
  cancelled: { label: "Cancellation trends", series: [["cancelled", "Cancelled bookings", PURPLE]] },
};

export function SuccessRateDialog({ b, open, onClose, fig }) {
  const { t } = useTranslation();
  if (!open || !b) return null;
  const completed = b.completed || 0;
  const cancelled = b.cancelled || 0;
  const unassigned = b.unassigned || 0;
  const ended = completed + cancelled + unassigned;
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      icon={TrendingUp}
      eyebrow="Calculation breakdown"
      title="Success rate"
      subtitle="Completed bookings out of those that ended"
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Close")}</button>
          <Link className="ef-btn ef-btn-primary" to={fig("Bookings", "bookings.completed")} onClick={onClose}>{t("View completed bookings")}</Link>
        </>
      }
    >
      <div className="ef-breakdown-formula">
        <strong>{t("Formula")}</strong>
        <code>{t("Success rate")} = {t("Completed")} ({completed}) ÷ ({t("Completed")} {completed} + {t("Cancelled")} {cancelled} + {t("Unassigned")} {unassigned}) × 100 = {b.successRate == null ? "—" : b.successRate + "%"}</code>
      </div>
      <Fields
        columns={2}
        items={[
          ["Completed bookings", completed],
          ["Cancelled bookings", cancelled],
          ["Unassigned bookings", unassigned],
          ["Ended bookings total", ended],
        ]}
      />
      <div className="ef-btn-row">
        {fig("Bookings", "bookings.completed") && <Link className="ef-btn ef-btn-secondary ef-btn-sm" to={fig("Bookings", "bookings.completed")} onClick={onClose}>{t("Completed")}: {completed}</Link>}
        {fig("Bookings", "bookings.cancelled") && <Link className="ef-btn ef-btn-secondary ef-btn-sm" to={fig("Bookings", "bookings.cancelled")} onClick={onClose}>{t("Cancelled")}: {cancelled}</Link>}
        {fig("Bookings", "bookings.unassigned") && <Link className="ef-btn ef-btn-secondary ef-btn-sm" to={fig("Bookings", "bookings.unassigned")} onClick={onClose}>{t("Unassigned")}: {unassigned}</Link>}
      </div>
    </Dialog>
  );
}

export function NetRevenueDialog({ m, open, onClose, fig, figureParams = {}, boss }) {
  const { t } = useTranslation();
  if (!open || !m) return null;
  const financeQuery = { ...figureParams };
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      icon={Wallet}
      eyebrow="Calculation breakdown"
      title="Net platform revenue"
      subtitle="Commission after adjustments and approved refunds"
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Close")}</button>
          {boss && <Link className="ef-btn ef-btn-primary" to={adminRoute("Finance", financeQuery)} onClick={onClose}>{t("Open financial overview")}</Link>}
        </>
      }
    >
      <div className="ef-breakdown-formula">
        <strong>{t("Formula")}</strong>
        <code>{t("Net platform revenue")} = {t("Commission earned")} ({inrPaise(m.commissionEarned)}) − {t("Adjustments")} ({inrPaise(m.adjustments)}) − {t("Refunded commissions")} = {inrPaise(m.netRevenue)}</code>
      </div>
      <Fields
        columns={2}
        items={[
          ["Commission earned", inrPaise(m.commissionEarned)],
          ["Adjustments", inrPaise(m.adjustments)],
          ["Refunds approved", inrPaise(m.refundsApproved)],
          ["Net platform revenue", inrPaise(m.netRevenue)],
        ]}
      />
      <div className="ef-btn-row">
        {fig("Commissions", "finance.commissionEarned") && <Link className="ef-btn ef-btn-secondary ef-btn-sm" to={fig("Commissions", "finance.commissionEarned")} onClick={onClose}>{t("Commissions")}</Link>}
        {fig("Settlements", "finance.netRevenue") && <Link className="ef-btn ef-btn-secondary ef-btn-sm" to={fig("Settlements", "finance.netRevenue")} onClick={onClose}>{t("Settlements")}</Link>}
        {fig("Disputes", "finance.refundsApproved", { tab: "refunds" }) && <Link className="ef-btn ef-btn-secondary ef-btn-sm" to={fig("Disputes", "finance.refundsApproved", { tab: "refunds" })} onClick={onClose}>{t("Refunds approved")}</Link>}
      </div>
    </Dialog>
  );
}

function ShortLocationsDialog({ x, open, onClose, geoQuery = {} }) {
  const { t } = useTranslation();
  if (!open || !x) return null;
  const rows = (x.places || []).filter((p) => x.locations.short.includes(p.name));
  return (
    <Dialog
      open
      onClose={onClose}
      size="md"
      icon={AlertTriangle}
      eyebrow="Service locations"
      title="Too few workers"
      subtitle={t("Fewer than {{n}} approved workers", { n: x.crew })}
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Close")}</button>
          <Link className="ef-btn ef-btn-primary" to={adminRoute("Coverage", geoQuery)} onClick={onClose}>{t("Service Locations")}</Link>
        </>
      }
    >
      {rows.length ? (
        <DataTable
          caption="Locations needing more workers"
          pageSize={8}
          rows={rows.map((p) => ({ ...p, _id: p.id }))}
          columns={[
            { key: "n", label: "Location", render: (p) => <Link className="ef-link" to={adminRoute("Workers", { show: "approved", area: p.name })} onClick={onClose}>{p.name}</Link> },
            { key: "w", label: "Approved workers", align: "right", render: (p) => p.workers },
            { key: "o", label: "Online", align: "right", render: (p) => p.online },
            { key: "b", label: "Bookings", align: "right", render: (p) => p.bookings },
          ]}
        />
      ) : (
        <p className="ef-muted">{t("Every active service location has enough approved workers.")}</p>
      )}
    </Dialog>
  );
}

export function MoneyFigures({ m, scope = {} }) {
  const [netOpen, setNetOpen] = useState(false);
  const { user, params = {} } = scope;
  const fig = (page, of, extra) => figureLink(user, page, of, params, extra);
  return (
    <>
      <Figures
        title="Finance"
        icon={Wallet}
        columns={4}
        items={[
          { label: "Service transaction value", value: inrPaise(m.completedValue), color: "teal", icon: IndianRupee, hint: "What customers paid for completed bookings", to: fig("Transactions", "finance.completedValue") },
          { label: "Commission earned", value: inrPaise(m.commissionEarned), color: "teal", icon: Percent, to: fig("Commissions", "finance.commissionEarned") },
          { label: "Commission collected", value: inrPaise(m.commissionCollected), color: "teal", icon: CheckCircle2, to: fig("Commissions", "finance.commissionCollected") },
          { label: "Commission outstanding", value: inrPaise(m.commissionOutstanding), color: "amber", icon: Clock, hint: "The share of cash payments that workers still have to hand over", to: fig("Settlements", "finance.commissionOutstanding") },
          { label: "Worker earnings", value: inrPaise(m.workerEarnings), color: "teal", icon: HandCoins, hint: "Recorded earnings, not a proof of payment", to: fig("Earnings", "finance.workerEarnings") },
          { label: "Online payments", value: inrPaise(m.online), color: "teal", icon: CreditCard, to: fig("Transactions", "finance.online") },
          { label: "Cash collections", value: inrPaise(m.cash), color: "teal", icon: Banknote, to: fig("Transactions", "finance.cash") },
          { label: "Pending payments", value: inrPaise(m.pendingPayments), color: "amber", icon: Hourglass, to: fig("Bookings", "finance.pendingPayments") },
          { label: "Pending settlements", value: m.pendingSettlements, color: "amber", icon: Scale, to: fig("Settlements", "finance.pendingSettlements") },
          { label: "Refunds approved", value: inrPaise(m.refundsApproved), color: "red", icon: Undo2, to: fig("Disputes", "finance.refundsApproved", { tab: "refunds" }) },
          { label: "Adjustments", value: inrPaise(m.adjustments), color: "amber", icon: SlidersHorizontal, to: fig("Settlements", "finance.adjustments") },
          { label: "Net platform revenue", value: inrPaise(m.netRevenue), color: "teal", icon: Wallet, hint: "Commission after adjustments and approved refunds", onClick: () => setNetOpen(true) },
        ]}
      />
      <NetRevenueDialog m={m} open={netOpen} onClose={() => setNetOpen(false)} fig={fig} figureParams={params} boss={user?.super} />
    </>
  );
}

export function BookingFigures({ b, scope = {} }) {
  const [rateOpen, setRateOpen] = useState(false);
  const { user, params = {} } = scope;
  const fig = (page, of) => figureLink(user, page, of, params);
  return (
    <>
      <Figures
        title="Bookings"
        icon={ClipboardList}
        columns={4}
        items={[
          { label: "Total bookings", value: b.total, color: "purple", icon: ClipboardList, to: fig("Bookings", "bookings.total") },
          { label: "Active", value: b.active, color: "blue", icon: Activity, to: fig("Bookings", "bookings.active") },
          { label: "Scheduled", value: b.scheduled, color: "amber", icon: CalendarClock, to: fig("Bookings", "bookings.scheduled") },
          { label: "Pending", value: b.pending, color: "amber", icon: Clock, to: fig("Bookings", "bookings.pending") },
          { label: "Completed", value: b.completed, color: "green", icon: CircleCheckBig, to: fig("Bookings", "bookings.completed") },
          { label: "Cancelled", value: b.cancelled, color: "red", icon: CircleX, to: fig("Bookings", "bookings.cancelled") },
          { label: "Success rate", value: b.successRate == null ? "—" : b.successRate + "%", color: "green", icon: TrendingUp, hint: "Completed bookings out of those that ended", onClick: () => setRateOpen(true) },
        ]}
      />
      <SuccessRateDialog b={b} open={rateOpen} onClose={() => setRateOpen(false)} fig={fig} />
    </>
  );
}

export default function SuperOverview({ d, catalog }) {
  const { t } = useTranslation();
  const [f, setF, params] = useFigureFilters();
  const { data: x, error } = useLoaded("/platform/overview", params, useStamp(d));
  const [trend, setTrend] = useState("bookings");
  const [side, setSide] = useState("services");
  const [shortOpen, setShortOpen] = useState(false);
  const chart = TRENDS[trend];
  const nav = useNavigate();
  const fig = (page, of) => figureLink(d.user, page, of, params);
  const geoQuery = { state: f.state, district: f.district };
  const scope = { user: d.user, params };
  return (
    <>
      <PageHeader title="Platform overview" description="Bookings, people, locations and money of the whole platform." />
      <FigureFilters d={d} catalog={catalog} f={f} setF={setF} />
      {!x ? (
        error ? <p className="ef-note" data-tone="danger" role="alert">{t(error)}</p> : <p className="ef-muted" role="status">{t("Loading…")}</p>
      ) : (
        <>
          <div className="fig-groups">
            <BookingFigures b={x.bookings} scope={scope} />
            <Figures
              title="Workforce"
              icon={HardHat}
              columns={4}
              items={[
                { label: "Administrators", value: x.workforce.admins, color: "purple", icon: UserCog, to: fig("Administrators", "workforce.admins") },
                { label: "Agents", value: x.workforce.agents, color: "purple", icon: Users, to: fig("Agents", "workforce.agents") },
                { label: "Workers", value: x.workforce.workers, color: "blue", icon: HardHat, to: fig("Workers", "workforce.workers") },
                { label: "Approved workers", value: x.workforce.approved, color: "green", icon: BadgeCheck, to: fig("Workers", "workforce.approved") },
                { label: "Active workers", value: x.workforce.online + x.workforce.busy, color: "blue", icon: Activity, to: fig("Workers", "workforce.working") },
                { label: "Online", value: x.workforce.online, color: "green", icon: Wifi, to: fig("Workers", "workforce.online") },
                { label: "Offline", value: x.workforce.offline, color: "neutral", icon: WifiOff, to: fig("Workers", "workforce.offline") },
                { label: "Pending verifications", value: x.workforce.pending, color: "amber", icon: ShieldAlert, to: fig("Workers", "workforce.pending") },
              ]}
            />
            <Figures
              title="Customers"
              icon={Users}
              columns={4}
              items={[
                { label: "Registered customers", value: x.customers.total, color: "purple", icon: Users, to: fig("Customers", "customers.total") },
                { label: "Active customers", value: x.customers.active, color: "blue", icon: UserCheck, hint: "Customers with a booking in the period, or in the last 30 days", to: fig("Customers", "customers.active") },
                { label: "New customers", value: x.customers.new, color: "teal", icon: UserPlus, hint: "Registered in the period, or in the last 30 days", to: fig("Customers", "customers.new") },
                { label: "Returning customers", value: x.customers.returning, color: "teal", icon: Repeat, to: fig("Customers", "customers.returning") },
              ]}
            />
            <Figures
              title="Service locations"
              icon={MapPinned}
              columns={4}
              items={[
                { label: "Total locations", value: x.locations.total, color: "purple", icon: MapPinned, to: fig("Coverage", "locations.total") },
                { label: "Active locations", value: x.locations.active, color: "green", icon: MapPin, to: fig("Coverage", "locations.active") },
                { label: "Inactive locations", value: x.locations.inactive, color: "neutral", icon: Ban, to: fig("Coverage", "locations.inactive") },
                { label: "Too few workers", value: x.locations.short.length, color: "red", icon: AlertTriangle, onClick: () => setShortOpen(true) },
              ]}
              note={x.locations.short.length ? t("Fewer than {{n}} approved workers", { n: x.crew }) + ": " + x.locations.short.slice(0, 6).join(", ") + (x.locations.short.length > 6 ? ", +" + (x.locations.short.length - 6) : "") : ""}
            />
            <MoneyFigures m={x.finance} scope={scope} />
          </div>
          <ShortLocationsDialog x={x} open={shortOpen} onClose={() => setShortOpen(false)} geoQuery={geoQuery} />
          <div className="fig-row">
            <Section title={chart.label} actions={<Switch label="Trend" value={trend} onChange={setTrend} options={[["bookings", "Bookings"], ["commission", "Commission"], ["customers", "Customers"], ["cancelled", "Cancellations"]]} />}>
              <Columns key={trend} rows={x.trend} series={chart.series} money={chart.money} label={chart.label} />
            </Section>
            <Section title={side === "services" ? "Popular services" : side === "revenue" ? "Customer payments by location" : "Worker availability"} actions={<Switch label="Comparison" value={side} onChange={setSide} options={[["services", "Services"], ["revenue", "Locations"], ["workers", "Workers"]]} />}>
              {side === "services" ? <Ranking label="Popular services" rows={x.popular.map((p) => ({ name: p.name, value: p.bookings, onClick: () => nav(figureLink(d.user, "Bookings", "bookings.total", params, { name: p.name })) }))} />
                : side === "revenue" ? <Ranking label="Customer payments by location" format={inrPaise} empty="No payment has been recorded for these filters." rows={[...x.places].sort((a, b) => b.customerPayments - a.customerPayments).slice(0, 8).map((p) => ({ name: p.name, value: p.customerPayments, onClick: () => nav(figureLink(d.user, "Transactions", "finance.payments", { start: params.start, end: params.end, category: params.category, location: p.id })) }))} />
                : <Ranking label="Worker availability" empty="No approved worker matches these filters." rows={[["Online", "online"], ["Busy", "busy"], ["Offline", "offline"]].map(([name, k]) => ({ name: t(name), value: x.workforce[k], onClick: () => nav(fig("Workers", "workforce." + k)) }))} />}
            </Section>
          </div>
          <Section title="Locations" description="Select a location to see only its figures.">
            <DataTable caption="Locations" pageSize={8} rows={x.places.map((p) => ({ ...p, _id: p.id }))} onRowClick={(p) => setF({ ...f, location: p.id })} rowLabel={(p) => t("Show") + " " + p.name} empty="No location matches these filters." columns={[
              { key: "n", label: "Location", sort: (p) => p.name, render: (p) => <b>{p.name}</b> },
              { key: "s", label: "Status", render: (p) => <Status value={p.active ? "Active" : "Inactive"} /> },
              { key: "b", label: "Bookings", align: "right", sort: (p) => p.bookings, render: (p) => p.bookings },
              { key: "c", label: "Completed", align: "right", sort: (p) => p.completed, render: (p) => p.completed },
              { key: "w", label: "Approved workers", align: "right", sort: (p) => p.workers, render: (p) => p.workers },
              { key: "p", label: "Customer payments", align: "right", sort: (p) => p.customerPayments, render: (p) => inrPaise(p.customerPayments) },
              { key: "e", label: "Commission earned", align: "right", sort: (p) => p.commissionEarned, render: (p) => inrPaise(p.commissionEarned) },
            ]} />
          </Section>
          <div className="ef-split">
            <Section title="Administrator performance">
              <DataTable caption="Administrator performance" pageSize={6} rows={(x.admins || []).map((a) => ({ ...a, _id: a.id }))} onRowClick={(a) => nav(adminRoute("Administrators") + "#admin-" + encodeURIComponent(a.id))} rowLabel={(a) => t("Open") + " " + a.name} empty="No administrator has a location yet." columns={[
                { key: "n", label: "Name", sort: (a) => a.name, render: (a) => a.name },
                { key: "l", label: "Locations", align: "right", render: (a) => a.locations },
                { key: "b", label: "Bookings", align: "right", sort: (a) => a.bookings, render: (a) => a.bookings },
                { key: "c", label: "Completed", align: "right", render: (a) => a.completed },
                { key: "m", label: "Commission earned", align: "right", render: (a) => inrPaise(a.commissionEarned) },
              ]} />
            </Section>
            <Section title="Agent performance">
              <DataTable caption="Agent performance" pageSize={6} rows={x.agents.map((a) => ({ ...a, _id: a.id }))} onRowClick={(a) => nav(adminRoute("Agents") + "#agent-" + encodeURIComponent(a.id))} rowLabel={(a) => t("Open") + " " + a.name} empty="No application has been given to an agent yet." columns={[
                { key: "n", label: "Name", sort: (a) => a.name, render: (a) => a.name },
                { key: "a", label: "Approved", align: "right", sort: (a) => a.approved, render: (a) => a.approved },
                { key: "r", label: "Rejected", align: "right", render: (a) => a.rejected },
                { key: "p", label: "Pending", align: "right", render: (a) => a.pending },
              ]} />
            </Section>
          </div>
        </>
      )}
    </>
  );
}
