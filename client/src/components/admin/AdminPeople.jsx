// Admin Customers directory, Verification queue and Skill approvals.
import { apiUrl } from "../../services/server";
import { RatingLabel } from "../Rating";
import { listed } from "../../locales";
import i18n from "i18next";
import { useTranslation } from "react-i18next";
import { jobTitle } from "../catalogPrice";
import { useMemo, useState } from "react";
import { BadgeCheck, CalendarCheck, FileText, IdCard, LayoutGrid, MapPin, Receipt, Scale, Star, UserRound, Wallet } from "lucide-react";
import { AccountSecurity, LocationWindow, Stars } from "./DetailParts";
import { BookingDetails } from "./AdminBookings";
import { WorkerDetails, agentLabel, appFor, verificationOf } from "./AdminWorkers";
import { isLocked } from "./Verification";
import { FigureNote, useFigureList } from "./FigureList";
import { APPLICATION_OPTIONS, inApplicationGroup } from "./groups";
import { adminBase } from "../../services/portal";
import { useHashRecord, useRouteFilters, useRouteValue } from "./route";
import {
  Confirm,
  DataTable,
  DetailHeader,
  Dialog,
  Empty,
  MiniStats,
  Fields,
  Metrics,
  PageHeader,
  RecordCards,
  Ref,
  SearchBox,
  Section,
  Select,
  Status,
  Tabs,
  Toolbar,
  call,
  day,
  inr,
  matches,
  uniq,
  when,
} from "./ui";

// ---------------- Customers ----------------
function CustomerDetails({ c, d, send, onClose }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("overview");
  const [only, setOnly] = useState("");
  const booked = (kind) => (setOnly(kind), setTab("bookings"));
  const pick = (kind) => ({ on: only === kind, onClick: () => setOnly(only === kind ? "" : kind) });
  const [confirm, setConfirm] = useState(false);
  const [jobId, setJobId] = useState(null);
  const [mapOf, setMapOf] = useState(null);
  const jobs = (d.jobs || []).filter((j) => j.customer === c._id);
  const ids = new Set(jobs.map((j) => j._id));
  const reviews = (d.reviews || []).filter((r) => ids.has(r._id));
  const disputes = (d.disputes || []).filter((x) => ids.has(x.job));
  const refunds = (d.refunds || []).filter((x) => ids.has(x.job));
  const paid = jobs.filter((j) => j.paymentStatus === "Paid" || j.status === "Completed");
  const completed = jobs.filter((j) => j.status === "Completed").length;
  const addresses = [...new Map(jobs.filter((j) => j.address).map((j) => [j.address, j])).values()];
  const latest = [...jobs].sort((a, b) => (b.created || 0) - (a.created || 0))[0];
  const paidTotal = paid.filter((j) => j.paymentStatus === "Paid").reduce((v, j) => v + (Number(j.total) || 0), 0);
  const unpaid = jobs.filter((j) => j.total != null && j.paymentStatus !== "Paid" && j.status !== "Cancelled");
  const status = c.active ? "Active" : "Suspended";
  const jobCols = [
    { key: "ref", label: "Booking ID", render: (j) => <Ref id={j._id} /> },
    { key: "service", label: "Service", sort: (j) => jobTitle(j), render: (j) => jobTitle(j) },
    { key: "area", label: "Locality", render: (j) => j.area },
    { key: "created", label: "Booked", sort: (j) => j.created, render: (j) => when(j.created) },
    { key: "status", label: "Status", sort: (j) => j.status, render: (j) => <Status value={j.status} /> },
  ];
  const tabs = [
    {
      id: "overview",
      label: "Overview",
      icon: LayoutGrid,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Total bookings", value: jobs.length, tone: "lavender", onClick: () => booked("") },
              { label: "Completed bookings", value: completed, tone: "sage", onClick: () => booked("Completed") },
              { label: "Service addresses", value: addresses.length, tone: "steel", onClick: () => setTab("addresses") },
              { label: "Account status", value: <Status value={status} /> },
            ]}
          />
          <div className="ef-split">
            <Section title="Personal information" icon={UserRound}>
              <Fields
                items={[
                  ["Full name", c.name],
                  ["Username", c.username],
                  ["Mobile number", c.phone ? <a className="ef-link" href={"tel:" + c.phone}>{c.phone}</a> : null],
                  ["Email address", c.email],
                  ["Registration date", c.created ? when(c.created) : "Not recorded"],
                ]}
              />
            </Section>
            <Section title="Account information" icon={IdCard}>
              <Fields
                items={[
                  ["Account status", <Status value={status} />],
                  c.phoneVerified != null && ["Mobile verification", <Status value={c.phoneVerified ? "Mobile verified" : "Mobile not verified"} />],
                  ["Most recent locality", latest ? [latest.area, latest.city].filter(Boolean).join(", ") : null],
                  ["Last booking", latest ? when(latest.created) : "No bookings yet"],
                ]}
                missing="Not available"
              />
            </Section>
          </div>
          <AccountSecurity target={c._id} name={c.name} />
        </>
      ),
    },
    {
      id: "addresses",
      label: "Addresses",
      icon: MapPin,
      badge: addresses.length,
      render: () => (
        <>
          <p className="ef-note" data-tone="info">
            {t("A customer's saved address book stays private to them. These are the service addresses used on their bookings.")}
          </p>
          {addresses.length ? (
            <div className="ef-addr-grid">
              {addresses.map((j) => (
                <article key={j._id} className="ef-addr">
                  <div className="ef-addr-head">
                    <b>
                      <MapPin size={14} aria-hidden="true" /> {j.area || "Service address"}
                    </b>
                    <Status value={j.location?.coordinates ? "Pinned" : "Manual address"} tone={j.location?.coordinates ? "info" : "neutral"} />
                  </div>
                  <p>{[j.houseNo, j.street, j.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ")}</p>
                  <small>{[j.landmark && i18n.t("Near") + " " + j.landmark, j.city, j.pinCode].filter(Boolean).join(", ") || "No landmark recorded"}</small>
                  <div className="ef-addr-foot">
                    <small>{t("Last used")}{" "}{day(j.created)}</small>
                    <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => setMapOf(j)}>
                      {t("View location")}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <Empty title="No service addresses yet">{t("Addresses appear here once the customer books a service.")}</Empty>
          )}
        </>
      ),
    },
    { id: "bookings", label: "Bookings", icon: CalendarCheck, badge: jobs.length, render: () => <DataTable caption="Bookings" rows={only ? jobs.filter((j) => j.status === only) : jobs} columns={jobCols} onRowClick={(j) => setJobId(j._id)} rowLabel={(j) => "Open booking"} initialSort={{ key: "created", dir: "desc" }} empty="No bookings yet." /> },
    {
      id: "payments",
      label: "Payments and Invoices",
      icon: Wallet,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Paid to date", value: inr(paidTotal), tone: "sage", ...pick("Paid") },
              { label: "Paid bookings", value: jobs.filter((j) => j.paymentStatus === "Paid").length, ...pick("Paid") },
              { label: "Awaiting payment", value: unpaid.length, tone: unpaid.length ? "lavender" : undefined, ...pick("Unpaid") },
              { label: "Invoices available", value: jobs.filter((j) => j.status === "Completed").length, tone: "steel", ...pick("Invoice") },
            ]}
          />
          <Section title="Payment history" icon={Receipt}>
            <DataTable
              caption="Payments"
              empty={only ? undefined : "No payments yet."}
              rows={only === "Unpaid" ? unpaid : only ? paid.filter((j) => (only === "Paid" ? j.paymentStatus === "Paid" : j.status === "Completed")) : paid}
              onRowClick={(j) => setJobId(j._id)}
              rowLabel={() => i18n.t("Open booking")}
              columns={[
                { key: "ref", label: "Booking ID", render: (j) => <Ref id={j._id} /> },
                { key: "service", label: "Service", render: (j) => jobTitle(j) },
                { key: "date", label: "Booked", render: (j) => day(j.created) },
                { key: "total", label: "Amount", align: "right", render: (j) => inr(j.total) },
                { key: "pay", label: "Payment", render: (j) => <Status value={j.paymentStatus || "Unpaid"} /> },
                {
                  key: "inv",
                  label: "Invoice",
                  render: (j) =>
                    j.status === "Completed" ? (
                      <a className="ef-link" href={apiUrl("/invoice/") + j._id}>
                        {t("Download")}
                      </a>
                    ) : (
                      <span className="ef-muted">{t("Not issued")}</span>
                    ),
                },
              ]}
            />
          </Section>
        </>
      ),
    },
    {
      id: "reviews",
      label: "Reviews",
      icon: Star,
      badge: reviews.length,
      render: () =>
        reviews.length ? (
          <Section title="Ratings and reviews" icon={Star}>
            {reviews.map((r) => {
              const j = jobs.find((x) => x._id === r._id);
              return (
                <div key={r._id} className="ef-review">
                  <div className="ef-review-head">
                    <b>
                      {jobTitle(j) || "Service"}{" "}{t("by")}{" "}{j?.workerName || "professional"}
                    </b>
                    <Stars value={r.rating ?? j?.review} />
                  </div>
                  <p>{r.text || <span className="ef-muted">{t("No written feedback")}</span>}</p>
                  <small className="ef-muted">
                    <Ref id={r._id} named /> {r.at ? when(r.at) : j ? day(j.created) : ""}
                  </small>
                </div>
              );
            })}
          </Section>
        ) : (
          <Empty title="No reviews yet" />
        ),
    },
    {
      id: "disputes",
      label: "Disputes",
      icon: Scale,
      badge: disputes.length + refunds.length,
      render: () =>
        disputes.length + refunds.length ? (
          <Section title="Disputes and refund requests" icon={Scale}>
            <DataTable
              caption="Disputes and refunds"
              empty="No disputes or refund requests."
              rows={[...disputes.map((x) => ({ ...x, type: "Dispute" })), ...refunds.map((x) => ({ ...x, type: "Refund" }))]}
              columns={[
                { key: "type", label: "Type", render: (x) => x.type },
                { key: "job", label: "Booking ID", render: (x) => <Ref id={x.job} /> },
                { key: "reason", label: "Description", nowrap: false, render: (x) => x.reason },
                { key: "amount", label: "Amount", align: "right", render: (x) => (x.amount != null ? inr(x.amount) : "—") },
                { key: "status", label: "Status", render: (x) => <Status value={x.status} /> },
              ]}
            />
            <p className="ef-muted mt-3">{t("Resolve disputes and refunds from the Disputes page.")}</p>
          </Section>
        ) : (
          <Empty title="No disputes or refund requests" />
        ),
    },
  ];
  const job = jobId && jobs.find((j) => j._id === jobId);
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        label={i18n.t("Customer profile:") + " " + c.name}
        header={
          <DetailHeader
            avatar={c.name}
            eyebrow="Customer"
            title={c.name}
            status={<Status value={status} />}
            meta={[c.phone, latest?.area]}
            stats={[
              { label: "Paid to date", value: inr(paidTotal) },
              { label: "Member since", value: c.created ? day(c.created) : "—" },
            ]}
          />
        }
        footer={
          <>
            <div className="ef-foot-sep">
              <button type="button" className={c.active ? "ef-btn ef-btn-danger-outline" : "ef-btn ef-btn-secondary"} onClick={() => setConfirm(true)}>
                {c.active ? t("Suspend account") : t("Reactivate account")}
              </button>
            </div>
            <button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>
              {t("Done")}
            </button>
          </>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={(id) => (setTab(id), setOnly(""))} label="Customer profile sections" />
      </Dialog>
      <Confirm
        open={confirm}
        onClose={() => setConfirm(false)}
        title={c.active ? "Suspend this customer?" : "Reactivate this customer?"}
        message={c.active ? "The customer is signed out and cannot book until reactivated." : "The customer can sign in and book again."}
        tone={c.active ? "danger" : "primary"}
        confirmLabel={c.active ? "Suspend" : "Reactivate"}
        onConfirm={() => call(send, "action/" + c._id, { action: c.active ? "Suspend" : "Reactivate" })}
      />
      <LocationWindow
        open={!!mapOf}
        onClose={() => setMapOf(null)}
        title={mapOf?.area || "Service address"}
        address={mapOf && [mapOf.houseNo, mapOf.street, mapOf.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ")}
        locality={mapOf && [mapOf.area, mapOf.city].filter(Boolean).join(", ")}
        coordinates={mapOf?.location?.coordinates}
      />
      {job && <BookingDetails j={job} d={d} send={send} onClose={() => setJobId(null)} />}
    </>
  );
}

export function AdminCustomers({ d, send }) {
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters({ status: "", area: "" });
  const [openId, setOpen] = useHashRecord("customer");
  const list = useFigureList(d.accounts);
  const customers = (d.accounts || []).filter((a) => a.role === "customer");
  const jobsBy = useMemo(() => {
    const m = {};
    for (const j of d.jobs || []) (m[j.customer] ||= []).push(j);
    return m;
  }, [d.jobs]);
  const rows = customers
    .map((c) => ({ ...c, jobs: jobsBy[c._id] || [], area: (jobsBy[c._id] || [])[0]?.area || "" }))
    .filter((c) => list.has(c._id) && (!f.status || (c.active ? "Active" : "Suspended") === f.status) && (!f.area || c.area === f.area) && matches(q, c.name, c.phone, c.email, c.username));
  const open = openId && customers.find((c) => c._id === openId);
  return (
    <>
      <PageHeader title="Customers" count={customers.length} description="Customer accounts, their bookings and account status." />
      <Toolbar onReset={() => (setQ(""), setF({ status: "", area: "" }))} resetDisabled={!q && !f.status && !f.area}>
        <SearchBox value={q} onChange={setQ} label="Search customers" placeholder="Search name, phone or email" />
        <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq((d.jobs || []).map((j) => j.area))} />
        <Select label="Account status" all="All accounts" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={["Active", "Suspended"]} />
      </Toolbar>
      <FigureNote list={list} />
      <RecordCards
        caption="Customers"
        avatar={(c) => c.name}
        rows={rows}
        onOpen={(c) => setOpen(c._id)}
        rowLabel={(c) => i18n.t("Open") + " " + c.name}
        initialSort={{ key: "created", dir: "desc" }}
        columns={[
          {
            key: "name",
            label: "Customer",
            slot: "title",
            sort: (c) => c.name,
            render: (c) => c.name,
          },
          {
            key: "contact",
            label: "Mobile",
            render: (c) => c.phone || "—",
          },
          { key: "email", more: true, label: "Email", render: (c) => c.email || "—" },
          { key: "area", label: "Locality", slot: "subtitle", sort: (c) => c.area, render: (c) => c.area || "No bookings yet" },
          { key: "created", more: true, label: "Registered", sort: (c) => c.created || 0, render: (c) => (c.created ? day(c.created) : "—") },
          { key: "jobs", label: "Bookings", sort: (c) => c.jobs.length, render: (c) => c.jobs.length },
          { key: "status", label: "Status", slot: "tag", sort: (c) => (c.active ? 1 : 0), render: (c) => <Status value={c.active ? "Active" : "Suspended"} /> },
        ]}
      />
      {open && <CustomerDetails c={open} d={d} send={send} onClose={() => setOpen(null)} />}
    </>
  );
}

// ---------------- Verification queue ----------------
export function AdminVerification({ d, send }) {
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters({ status: "Waiting", area: "", group: "" });
  const [openId, setOpen] = useHashRecord("worker");
  const workers = d.workers || [];
  const rows = workers
    .map((w) => {
      const app = appFor(d, w);
      return { ...w, app, ver: verificationOf(w, app), docStatus: (app?.documentStatus || w.documentStatus || "Pending").replace(/^Pending$/, "Pending Review"), visit: isLocked(w, app) ? "Completed" : w.visit ? "Scheduled" : "Pending" };
    })
    .filter((w) => inApplicationGroup(w.app, f.group) && (f.group || !f.status || (f.status === "Waiting" ? !["Approved", "Rejected"].includes(w.ver) : w.ver === f.status)) && (!f.area || w.area === f.area) && matches(q, w.name, w.phone, w.area, w.requested));
  const open = openId && workers.find((w) => w._id === openId);
  const here = (group) => adminBase() + "/Verification?group=" + group;
  const openApps = (d.applications || []).filter((a) => !a.closed);
  return (
    <>
      <PageHeader title="Pending Verification" description="Worker applications waiting for document and physical verification." />
      <Metrics
        items={[
          { label: "Pending documents", value: openApps.filter((a) => a.documentStatus === "Pending").length, tone: "lavender", to: here("documents") },
          { label: "Pending physical", value: openApps.filter((a) => a.physicalStatus !== "Verified").length, tone: "steel", to: here("physical") },
          { label: "Correction required", value: (d.applications || []).filter((a) => a.status === "Correction Required").length, to: here("correction") },
          { label: "Approved", value: (d.applications || []).filter((a) => a.status === "Approved").length, tone: "sage", to: here("approved") },
          { label: "Rejected", value: (d.applications || []).filter((a) => ["Rejected", "Cancelled"].includes(a.status)).length, to: here("rejected") },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setF({ status: "Waiting", area: "", group: "" }))} resetDisabled={!q && f.status === "Waiting" && !f.area && !f.group}>
        <SearchBox value={q} onChange={setQ} label="Search applications" placeholder="Search worker, phone or profession" />
        <Select label="Verification status" all="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v, group: "" })} options={[["Waiting", "Waiting for verification"], ...uniq(workers.map((w) => verificationOf(w, appFor(d, w))))]} />
        <Select label="Progress" all="All applications" value={f.group} onChange={(v) => setF({ ...f, group: v })} options={APPLICATION_OPTIONS} />
        <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq(workers.map((w) => w.area))} />
      </Toolbar>
      <RecordCards
        caption="Verification queue"
        avatar={(w) => w.name}
        rows={rows}
        onOpen={(w) => setOpen(w._id)}
        rowLabel={(w) => i18n.t("Review") + " " + w.name}
        initialSort={{ key: "submitted", dir: "asc" }}
        columns={[
          { key: "name", label: "Worker", slot: "title", sort: (w) => w.name, render: (w) => w.name },
          { key: "prof", label: "Profession", slot: "subtitle", sort: (w) => w.requested || "", render: (w) => (w.requested && listed([w.requested])) || listed(w.skills) },
          { key: "area", more: true, label: "Locality", sort: (w) => w.area, render: (w) => w.area },
          { key: "agent", more: true, label: "Agent", render: (w) => agentLabel(d, w.agent || w.app?.agent, w.agentName || w.app?.agentName) },
          { key: "docs", label: "Documents", render: (w) => <Status value={w.docStatus} /> },
          { key: "phys", label: "Site visit", render: (w) => <Status value={w.visit} /> },
          { key: "status", label: "Status", slot: "tag", sort: (w) => w.ver, render: (w) => <Status value={w.ver} /> },
          { key: "submitted", more: true, label: "Submitted", sort: (w) => w.submittedAt || w.app?.submittedAt || 0, render: (w) => day(w.submittedAt || w.app?.submittedAt) },
        ]}
      />
      {open && <WorkerDetails w={open} d={d} send={send} onClose={() => setOpen(null)} initialTab="verification" />}
    </>
  );
}

// ---------------- Skills ----------------
export function AdminSkills({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const [status, setStatus] = useRouteValue("status", "Pending");
  const [review, setReview] = useState(null);
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const name = (id, s) => (d.workers || []).find((w) => w._id === id)?.name || s?.name || "Worker record not found";
  const rows = (d.skills || []).filter((s) => (!status || s.status === status) && matches(q, name(s.worker, s), s.service, s.evidence));
  const r = review && (d.skills || []).find((s) => s._id === review);
  const w = r && (d.workers || []).find((x) => x._id === r.worker);
  const decide = async (action) => {
    setBusy(true);
    setErr("");
    try {
      await call(send, "action/" + r._id, action === "Reject" ? { action, text: reason } : { action });
      setReview(null);
      setReason("");
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <PageHeader title="Skill Requests" description="Requests from verified workers to add a profession." />
      <Toolbar onReset={() => (setQ(""), setStatus("Pending"))} resetDisabled={!q && status === "Pending"}>
        <SearchBox value={q} onChange={setQ} label="Search skill requests" placeholder="Search worker or profession" />
        <Select label="Status" all="All statuses" value={status} onChange={setStatus} options={uniq(["Pending", "Approved", "Rejected", ...(d.skills || []).map((s) => s.status)])} />
      </Toolbar>
      <RecordCards
        caption="Skill requests"
        avatar={(s) => name(s.worker, s)}
        rows={rows}
        onOpen={(s) => setReview(s._id)}
        rowLabel={(s) => i18n.t("Review") + " " + s.service}
        empty={status === "Pending" ? "No skill requests are waiting for review." : undefined}
        columns={[
          { key: "worker", label: "Worker", slot: "title", sort: (s) => name(s.worker, s), render: (s) => name(s.worker, s) },
          { key: "skill", label: "Requested profession", slot: "subtitle", sort: (s) => s.service, render: (s) => s.service },
          { key: "evidence", more: true, label: "Evidence", slot: "text", render: (s) => s.evidence || "No evidence provided" },
          { key: "at", label: "Submitted", sort: (s) => s.at || 0, render: (s) => (s.at ? day(s.at) : "—") },
          { key: "status", label: "Status", slot: "tag", sort: (s) => s.status, render: (s) => <Status value={s.status} /> },
        ]}
      />
      <Dialog
        open={!!r}
        onClose={() => (setReview(null), setReason(""), setErr(""))}
        size="md"
        icon={BadgeCheck}
        eyebrow="Skill request"
        title={r ? i18n.t("{{service}} for {{name}}", { service: i18n.t(r.service), name: name(r.worker, r) }) : "Review skill request"}
        subtitle={r ? (r.at ? i18n.t("Submitted") + " " + day(r.at) : "Submission date not recorded") : ""}
        footer={
          r?.status === "Pending" ? (
            <>
              <button type="button" className="ef-btn ef-btn-danger-outline" disabled={busy || reason.trim().length < 2} title={reason ? "" : t("Enter a rejection reason")} onClick={() => decide("Reject")}>
                {t("Reject")}
              </button>
              <button type="button" className="ef-btn ef-btn-primary" disabled={busy} onClick={() => decide("Approve")}>
                {t("Approve profession")}
              </button>
            </>
          ) : (
            <button type="button" className="ef-btn ef-btn-primary" onClick={() => setReview(null)}>
              {t("Done")}
            </button>
          )
        }
      >
        {r && (
          <>
            {err && (
              <p className="ef-note" data-tone="danger" role="alert">
                {err}
              </p>
            )}
            <Section title="Worker details" icon={UserRound}>
              <Fields
                columns={2}
                items={[
                  ["Name", name(r.worker, r)],
                  ["Locality", w?.area],
                  ["Approved professions", listed(w?.skills)],
                  ["Verification", w ? <Status value={verificationOf(w, appFor(d, w))} /> : "—"],
                  ["Rating", <RatingLabel value={w?.rating} count={w?.ratingCount} />],
                  ["Status", <Status value={r.status} />],
                ]}
              />
            </Section>
            <Section title="Supporting evidence" icon={FileText}>
              <p style={{ whiteSpace: "pre-wrap" }}>{r.evidence || "No evidence provided."}</p>
            </Section>
            {r.status === "Pending" ? (
              <Section title="Decision" icon={BadgeCheck}>
                <label className="ef-label">
                  {t("Rejection reason")}{" "}<span className="ef-muted">{t("(required to reject)")}</span>
                  <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
                </label>
              </Section>
            ) : (
              r.remarks && (
                <Section title="Decision" icon={BadgeCheck}>
                  <Fields columns={1} items={[["Remarks", r.remarks]]} />
                </Section>
              )
            )}
          </>
        )}
      </Dialog>
    </>
  );
}
