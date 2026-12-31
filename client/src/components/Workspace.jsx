import { apiUrl } from "../services/server";
import { RatingLabel, RatingSummary, Stars } from "./Rating";
import { listed } from "../locales";
import i18n from "i18next";
import { jobTitle } from "./catalogPrice";
import { pickLocalizedText } from "./LocalizedBookingText";
import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Paperclip, Receipt, Scale, Star, Wrench } from "lucide-react";
import CustomerAddresses from "./addresses/CustomerAddresses";
import WorkerAllocations from "./WorkerAllocations";
import PasswordInput from "./PasswordInput";
import { api } from "../services/api";
import { Button as B } from "./ui/button";
import { StoredFiles } from "./admin/Documents";
import { JobCards, PortalBookingDialog } from "./PortalViews";
import {
  DataTable,
  Empty,
  Metrics,
  PageHeader,
  RecordCards,
  Ref,
  SearchBox,
  Section,
  Select,
  Status,
  Toolbar,
  inr,
  matches,
  shortRef,
  toList,
  uniq,
  when,
} from "./admin/ui";


export function PasswordForm({ target }) {
  const { t } = useTranslation();
  const [message, set] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        try {
          await api.post(target ? "/reset/" + target : "/password", Object.fromEntries(new FormData(form)));
          form.reset();
          if (!target) location.replace("/");
          else set("Temporary password saved. The user must change it at sign-in.");
        } catch (err) {
          const detail = err?.response?.data?.detail;
          if (typeof detail === "string" && detail !== "Action unavailable") set(detail);
          else if (Array.isArray(detail)) set(detail.map((x) => x.loc.at(-1) + ": " + x.msg).join(". "));
          else set("Unable to change password. Check your current password and try again.");
        }
      }}
    >
      <PasswordInput name="current" required placeholder={t("Your current password")} autoComplete="off" />
      <PasswordInput name="password" required minLength={12} maxLength={128} placeholder={t(target ? "Temporary password" : "New password")} autoComplete="new-password" />
      <B>{t(target ? "Reset password" : "Change password")}</B>
      {message && <span role="status">{t(message)}</span>}
    </form>
  );
}

/** `inner` is set where a page of its own stands around the section and names it. */
export default function Workspace({ page: p, d, catalog: c, send, Job, inner = false }) {
  const { t, i18n } = useTranslation();
  const telugu = i18n.language === "te";
  const { role } = d.user;
  const w = d.workers?.[0];
  const admin = role === "admin";
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [openJobId, setOpenJobId] = useState(null);

  const action = (key, op, text = "") => send("action/" + encodeURIComponent(key), { action: op, text });
  const button = (key, op, text = "", label = op, cls = "ef-btn ef-btn-secondary ef-btn-sm") => (
    <button type="button" className={cls} onClick={() => action(key, op, text)}>
      {label}
    </button>
  );
  const note = (id, op, label) => (
    <form
      className="ef-inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        action(id, op, e.currentTarget.elements.detail.value);
      }}
    >
      <input name="detail" required placeholder={label} />
      <B>{op}</B>
    </form>
  );
  const submit = (path) => (e) => {
    e.preventDefault();
    const form = e.currentTarget;
    send(path, Object.fromEntries(new FormData(form)), () => form.reset());
  };
  const options = (rows) => rows.map((x) => <option key={x}>{x}</option>);
  const jobs = d.jobs || [];
  const paid = jobs.filter((x) => x.paymentStatus === "Paid");
  const cards = (rows) =>
    rows.length ? <JobCards rows={rows} d={d} role={role} send={send} Job={Job} /> : <Empty title="No services in this view">{t("Nothing to show right now.")}</Empty>;
  const openJob = openJobId && jobs.find((j) => j._id === openJobId);

  const wrap = (node) => (
    <div className="ef-page">
      {node}
      {openJob && <PortalBookingDialog j={openJob} d={d} role={role} onClose={() => setOpenJobId(null)} />}
    </div>
  );

  switch (p) {
    case "Bookings": {
      if (!["admin", "agent"].includes(role)) return null;
      const filtered = jobs.filter(
        (j) =>
          (!statusFilter || j.status === statusFilter) &&
          (!areaFilter || j.area === areaFilter) &&
          matches(q, j._id, j.customerName, j.service, j.serviceName, j.area, j.workerName, j.text, j.problem, j.status),
      );
      return wrap(
        <>
          <PageHeader
            title={admin ? "All Customer Bookings" : "Locality Bookings Monitor"}
            count={jobs.length}
            description="Monitor service requests, assignments, and live progress in your localities."
          />
          <Metrics
            items={[
              { label: "Total bookings", value: jobs.length, tone: "lavender" },
              { label: "Active", value: jobs.filter((j) => !["Completed", "Cancelled"].includes(j.status)).length, tone: "steel" },
              { label: "Completed", value: jobs.filter((j) => j.status === "Completed").length, tone: "sage" },
              { label: "Unassigned", value: jobs.filter((j) => !j.worker && !["Completed", "Cancelled"].includes(j.status)).length },
            ]}
          />
          <Toolbar onReset={() => (setQ(""), setStatusFilter(""), setAreaFilter(""))} resetDisabled={!q && !statusFilter && !areaFilter}>
            <SearchBox value={q} onChange={setQ} label="Search bookings" placeholder="Search booking, customer, worker, problem" />
            <Select label="Status" all="All statuses" value={statusFilter} onChange={setStatusFilter} options={uniq(jobs.map((j) => j.status))} />
            <Select label="Locality" all="All localities" value={areaFilter} onChange={setAreaFilter} options={uniq(jobs.map((j) => j.area))} />
          </Toolbar>
          <RecordCards
            caption={admin ? "Customer bookings" : "Locality bookings"}
            icon={Wrench}
            rows={filtered.map((j) => ({ ...j, _rowId: "booking-" + j._id }))}
            onOpen={(j) => setOpenJobId(j._id)}
            rowLabel={(j) => i18n.t("Open booking") + " " + shortRef(j._id)}
            initialSort={{ key: "created", dir: "desc" }}
            empty="No bookings in scope."
            columns={[
              { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
              { key: "customer", label: "Customer", sort: (j) => j.customerName || "", render: (j) => j.customerName || j.customer || "—" },
              { key: "service", label: "Service", slot: "title", sort: (j) => jobTitle(j), render: (j) => jobTitle(j) },
              { key: "problem", label: "Problem", slot: "text", render: (j) => [j.problem, pickLocalizedText(j, i18n.language, "text")].filter(Boolean).join(", ") || "No description" },
              { key: "area", label: "Locality", sort: (j) => j.area, render: (j) => [j.area, j.city].filter(Boolean).join(", ") },
              { key: "created", label: "Booked at", sort: (j) => j.created, render: (j) => when(j.created) },
              { key: "worker", label: "Assigned worker", render: (j) => j.workerName || j.contact?.name || <span className="ef-muted">{t("Unassigned")}</span> },
              { key: "attempts", label: "Attempts", render: (j) => `${j.dispatchAttempts ?? 0}${j.replacementAttempts ? ` (+${j.replacementAttempts})` : ""}` },
              { key: "status", label: "Status", slot: "tag", sort: (j) => j.status, render: (j) => <Status value={j.status} /> },
            ]}
          />
        </>,
      );
    }

    case "Worker Allocations":
      return admin ? <WorkerAllocations d={d} send={send} /> : null;

    case "Scheduled": {
      const schedJobs = jobs.filter((x) => x.status === "Scheduled" || (x.scheduled > 0 && !["Completed", "Cancelled"].includes(x.status)));
      return wrap(
        <>
          <PageHeader title="Scheduled" count={schedJobs.length} description="Your upcoming scheduled service visits." />
          {schedJobs.length ? cards(schedJobs) : <Empty title={t("No upcoming scheduled bookings")} />}
        </>,
      );
    }

    case "Addresses": {
      return wrap(
        <>
          <PageHeader title="My Addresses" count={(d.addresses || []).length} description="Manage your saved service locations for quick booking." />
          <CustomerAddresses d={d} catalog={c} />
        </>,
      );
    }

    case "Favourites": {
      const favs = d.favourites || [];
      const addable = jobs.filter((j) => j.status === "Completed" && !favs.some((x) => x._id === j.worker));
      return wrap(
        <>
          <PageHeader title="Favourites" count={favs.length} description="Professionals you have saved from completed services." />
          <RecordCards
            caption="Favourite workers"
            avatar={(x) => x.name}
            rowLabel={(x) => i18n.t("Open professional") + " " + x.name}
            detail={{ eyebrow: "Favourite professional", icon: Star }}
            rows={favs}
            empty="No favourite professionals saved yet."
            columns={[
              { key: "name", label: "Name", slot: "title", render: (x) => x.name },
              { key: "skills", label: "Skills", slot: "subtitle", render: (x) => listed(x.skills) },
              { key: "rating", label: "Rating", render: (x) => <RatingLabel value={x.rating} count={x.ratingCount} /> },
              { key: "act", slot: "foot", render: (x) => button(x._id, "Remove", "", i18n.t("Remove"), "ef-btn ef-btn-danger-outline ef-btn-sm") },
            ]}
          />
          {!!addable.length && (
            <Section title="Add from completed bookings">
              <ul className="ef-list">
                {addable.map((j) => (
                  <li key={j._id} className="ef-list-item">
                    <div className="ef-cell-main">
                      <b>
                        {jobTitle(j)}, {j.area}
                      </b>
                      <span>{j.contact?.name || j.workerName || "Assigned professional"}</span>
                    </div>
                    {button(j._id, "Favourite", "", "Favourite", "ef-btn ef-btn-secondary ef-btn-sm")}
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>,
      );
    }

    case "Payments":
      return wrap(
        <>
          <PageHeader title="Payments" count={paid.length} description="Completed payments and downloadable invoices." />
          <Metrics
            items={[
              { label: "Paid bookings", value: paid.length, tone: "lavender", onClick: toList },
              { label: "Total spent", value: inr(paid.reduce((t, x) => t + (Number(x.total) || 0), 0)), tone: "sage", onClick: toList },
            ]}
          />
          <RecordCards
            caption="Payments"
            icon={Receipt}
            rowLabel={(x) => i18n.t("Open payment for booking") + " " + shortRef(x._id)}
            rows={paid}
            onOpen={(x) => setOpenJobId(x._id)}
            empty="No paid bookings yet."
            columns={[
              { key: "ref", label: "Booking ID", slot: "subtitle", render: (x) => <Ref id={x._id} /> },
              { key: "service", label: "Service", slot: "title", render: (x) => jobTitle(x) },
              { key: "status", label: "Payment", slot: "tag", render: (x) => <Status value={x.paymentStatus} /> },
              { key: "area", label: "Locality", render: (x) => x.area },
              { key: "method", label: "Method", render: (x) => x.paymentMethod || "Cash" },
              { key: "total", label: "Total", render: (x) => inr(x.total) },
              {
                key: "act",
                slot: "foot",
                render: (x) =>
                  x.status === "Completed" && (
                    <a className="ef-btn ef-btn-secondary ef-btn-sm" href={apiUrl("/invoice/") + x._id}>
                      {t("Invoice")}
                    </a>
                  ),
              },
            ]}
          />
        </>,
      );

    case "Transactions":
      return wrap(
        <>
          <PageHeader title="Transactions" count={paid.length} />
          <DataTable
            caption="Transactions"
            rows={paid}
            columns={[
              { key: "ref", label: "Booking ID", render: (x) => <Ref id={x._id} /> },
              { key: "service", label: "Service", render: (x) => jobTitle(x) },
              { key: "method", label: "Payment", render: (x) => x.paymentMethod || "Cash" },
              { key: "total", label: "Total", render: (x) => inr(x.total) },
            ]}
          />
        </>,
      );

    case "Disputes": {
      const disputes = d.disputes || [];
      const refunds = d.refunds || [];
      return wrap(
        <>
          {!inner && <PageHeader title="Disputes" count={disputes.length + refunds.length} description="Report issues on bookings, upload evidence, and track resolutions." />}
          {!admin && !!jobs.length && <ReportIssue jobs={jobs} refundable={(j) => role === "customer" && paid.includes(j) && !refunds.some((x) => x.job === j._id)} action={action} refunds={role === "customer"} />}
          {!admin && !jobs.length && <p className="ef-note" data-tone="info">{t("You can report a problem once you have a booking.")}</p>}
          {!!refunds.length && (
            <Section title="Refund requests">
              <RecordCards
                caption="Refunds"
                icon={Scale}
                rowLabel={(x) => i18n.t("Open refund request for booking") + " " + shortRef(x.job)}
                detail={{ eyebrow: "Refund request", icon: Scale }}
                rows={refunds}
                columns={[
                  { key: "service", label: "Service", slot: "title", render: (x) => jobTitle(jobs.find((j) => j._id === x.job)) || i18n.t("Booking") },
                  { key: "job", label: "Booking ID", slot: "subtitle", render: (x) => <Ref id={x.job} /> },
                  { key: "amount", label: "Amount", render: (x) => inr(x.amount) },
                  { key: "reason", label: "Reason", slot: "text", render: (x) => x.reason },
                  { key: "status", label: "Status", slot: "tag", render: (x) => <Status value={x.status} /> },
                  { key: "decision", label: "Decision", render: (x) => x.decision || "Pending" },
                ]}
              />
            </Section>
          )}
          <Section title="Disputes">
            <RecordCards
              caption="Disputes"
              icon={Scale}
              rowLabel={(x) => i18n.t("Open dispute for booking") + " " + shortRef(x.job)}
              detail={{
                eyebrow: "Dispute",
                icon: Scale,
                render: (x) => (
                  <StoredFiles kind="dispute" id={x._id} title="Evidence" icon={Paperclip} write={!admin && x.status === "Open"} />
                ),
              }}
              rows={disputes}
              empty="No disputes raised."
              columns={[
                { key: "service", label: "Service", slot: "title", render: (x) => jobTitle(jobs.find((j) => j._id === x.job)) || i18n.t("Booking") },
                  { key: "job", label: "Booking ID", slot: "subtitle", render: (x) => <Ref id={x.job} /> },
                { key: "reason", label: "Reason", slot: "text", render: (x) => x.reason },
                { key: "status", label: "State", slot: "tag", render: (x) => <Status value={x.status} /> },
                { key: "res", label: "Resolution", render: (x) => x.resolution || "Pending" },
              ]}
            />
          </Section>
        </>,
      );
    }

    case "Reviews":
    case "Performance":
      return wrap(
        <>
          {!inner && <PageHeader title={p} description={t("Reviews and ratings submitted for your completed services.")} />}
          {role === "worker" && (
            <Section title={t("Customer ratings")} icon={Star}>
              <RatingSummary reviews={d.reviews} />
            </Section>
          )}
          <Section title={role === "customer" ? "Your reviews" : "Customer reviews"}>
            <RecordCards
              caption="Reviews"
              icon={Star}
              onOpen={(x) => (jobs.some((j) => j._id === x._id) ? setOpenJobId(x._id) : false)}
              rowLabel={(x) => i18n.t("Open review for booking") + " " + shortRef(x._id)}
              detail={{ eyebrow: "Review", icon: Star }}
              rows={d.reviews || []}
              empty="No reviews yet."
              columns={[
                { key: "service", label: "Service", slot: "title", render: (x) => jobTitle(jobs.find((j) => j._id === x._id)) || i18n.t("Service") },
                { key: "id", label: "Booking ID", slot: "subtitle", render: (x) => <Ref id={x._id} /> },
                { key: "rating", label: "Rating", render: (x) => <Stars value={x.rating} /> },
                { key: "at", label: "Date", render: (x) => (x.at ? when(x.at) : "—") },
                { key: "text", label: "Feedback", slot: "text", render: (x) => x.text || "No written feedback" },
              ]}
            />
          </Section>
          {role === "worker" && d.offerStats && (
            <Section title={t("Work record")} description={t("These figures are separate from your Customer rating.")}>
              <Metrics
                items={[
                  { label: "Offers received", value: d.offerStats.received },
                  { label: "Accepted / Declined", value: `${d.offerStats.accepted} / ${d.offerStats.declined}` },
                  { label: "Withdrawn / Expired (no penalty)", value: d.offerStats.withdrawnOrExpired },
                  { label: "Acceptance rate", value: d.offerStats.acceptanceRate != null ? d.offerStats.acceptanceRate + "%" : "N/A", tone: "sage" },
                  { label: "Completed / Worker cancelled", value: `${d.offerStats.completed} / ${d.offerStats.cancelledByWorker}`, to: "/worker/Jobs?tab=history" },
                  { label: "Cancellation rate", value: `${d.offerStats.cancellationRate}%`, to: "/worker/Jobs?tab=history" },
                  { label: "Avg response time", value: d.offerStats.avgResponseSec != null ? d.offerStats.avgResponseSec + "s" : "N/A" },
                  { label: "On-time arrival", value: d.offerStats.onTimeRate != null ? d.offerStats.onTimeRate + "%" : "N/A", tone: "steel", to: "/worker/Jobs?tab=history" },
                ]}
              />
            </Section>
          )}
        </>,
      );

    default:
      return null;
  }
}

/** One form for every booking, instead of one closed form for each. */
function ReportIssue({ jobs, refundable, action, refunds }) {
  const { t } = useTranslation();
  const [id, setId] = useState("");
  const [kind, setKind] = useState("Dispute");
  const [text, setText] = useState("");
  const job = jobs.find((j) => j._id === id);
  // "Report a Problem" in the Help Centre leads straight to this form.
  const { hash } = useLocation();
  const first = useRef(null);
  useEffect(() => {
    if (hash === "#report") first.current?.focus();
  }, [hash]);
  const refund = Boolean(job && refundable(job));
  const what = refund ? kind : "Dispute";
  return (
    <Section title="Report an issue" description="Choose the booking and tell us what went wrong.">
      <form className="ef-form-grid" onSubmit={(e) => (e.preventDefault(), action(id, what, text.trim()), setText(""), setId(""))}>
        <label className="ef-label">
          {t("Booking")}
          <select ref={first} required value={id} onChange={(e) => (setId(e.target.value), setKind("Dispute"))}>
            <option value="">{t("Choose a booking")}</option>
            {jobs.map((j) => <option key={j._id} value={j._id}>{jobTitle(j) + ", " + t("Booking ID") + ": " + shortRef(j._id)}</option>)}
          </select>
        </label>
        {refunds && <label className="ef-label">
          {t("Request")}
          <select value={what} disabled={!refund} onChange={(e) => setKind(e.target.value)}>
            <option value="Dispute">{t("Report an issue")}</option>
            {refund && <option value="Refund">{t("Ask for a full refund")}</option>}
          </select>
        </label>}
        <label className="ef-label ef-span">{t("Describe the issue")}<textarea required rows={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></label>
        <div className="ef-form-actions ef-span"><button type="submit" className="ef-btn ef-btn-primary" disabled={!id || !text.trim()}>{t("Send")}</button></div>
      </form>
    </Section>
  );
}

export function Timeline({ j, d, send }) {
  const { t } = useTranslation();
  const role = d.user.role;
  return (
    <>
      {role === "customer" && !["Completed", "Cancelled"].includes(j.status) && (
        <progress max={5} value={["Requested", "Assigned", "On the way", "In progress", "Awaiting payment"].indexOf(j.status) + 1} />
      )}
      {j.status === "Completed" && !j.review && role === "customer" && (
        <div className="ef-muted">{t("Rate your service above to complete feedback.")}</div>
      )}
      <details>
        <summary>{t("Status timeline")}</summary>
        <ol className="ef-timeline mt-2">
          {d.timeline
            .filter((x) => x.job === j._id)
            .map((x) => (
              <li key={x._id}>
                <b>{x.status}</b>
                <span>
                  {when(x.at)}
                  {x.note ? ". " + x.note : ""}
                </span>
              </li>
            ))}
        </ol>
      </details>
    </>
  );
}
