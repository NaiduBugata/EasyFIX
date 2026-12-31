// Admin bookings: one table with filters, and a tabbed booking details window.
import { apiUrl } from "../../services/server";
import { jobTitle, qualifies } from "../catalogPrice";
import i18n from "i18next";
import { useTranslation } from "react-i18next";
import { useMemo, useState } from "react";
import { CalendarCheck, Download, FileText, History, LayoutGrid, MapPin, Paperclip, Receipt, Scale, Send, Star, UserPlus, UserRound, Users, Wallet, Wrench } from "lucide-react";
import { RatingLabel, Stars } from "../Rating";
import { StoredFiles } from "./Documents";
import LocalizedBookingText, { pickLocalizedText } from "../LocalizedBookingText";
import { api } from "../../services/api";
import { adminBase } from "../../services/portal";
import OpsMap, { MARKER } from "../maps/OpsMap";
import { bookingRoute } from "../maps/useRoute";
import {
  ActionMenu, Confirm, DataTable, DetailHeader, Dialog, Empty, Fields, Timeline, Metrics, PageHeader, RecordCards, Ref, SearchBox, Section, Select, Status, Tabs, Toolbar,
  call, inr, inrPaise, matches, shortRef, uniq, when,
} from "./ui";

import { FINISHED, STAGES, UPCOMING, inStage, stageOf } from "./groups";
import { FigureNote, useFigureList } from "./FigureList";
import { useHashRecord, useRouteFilters } from "./route";

export { FINISHED, UPCOMING, stageOf };
const CANCELLABLE = ["Requested", "Scheduled", "Unassigned", "Searching", "Acknowledgement required", "Assigned", "Awaiting Worker", "Confirmed", "Finding Replacement"];
const OFFERABLE = ["Unassigned", "Searching", "Acknowledgement required"];
export const bookingType = (j) => j.bookingType || (j.scheduled ? "Scheduled" : "Immediate");

// Attachments of a booking or dispute (problem photos, completion photos, evidence).
export const Attachments = StoredFiles;

function DispatchInfo({ j }) {
  const { t } = useTranslation();
  const sc = j.sched || {};
  const av = j.availability || {};
  return (
    <Section title="Dispatch information" icon={Send}>
      <Fields
        columns={3}
        items={[
          ["Assigned worker", j.workerName || "Unassigned"],
          ["Dispatch attempts", j.kind === "scheduled" ? `${j.dispatchAttempts ?? sc.rounds ?? 0} of 5` : j.dispatchAttempts ?? 0],
          j.kind === "scheduled" && ["Replacement rounds", j.replacementAttempts ?? sc.replacementRounds ?? 0],
          j.kind === "scheduled" && ["Next retry", sc.open ? i18n.t("Round open until") + " " + when(sc.roundEndsAt) : sc.nextAt && j.due ? when(sc.nextAt) : "—"],
          j.kind === "scheduled" && ["Availability confirmation", av.state ? av.state[0].toUpperCase() + av.state.slice(1) + (av.confirmedAt ? ", " + when(av.confirmedAt) : "") : "—"],
          ["Offered to", (j.offeredWorkers || []).map((w) => w.name).join(", ") || "—"],
          ["Rejected by", (j.declinedWorkers || []).map((w) => w.name).join(", ") || "—"],
          j.failureReason && ["Failure or cancellation reason", j.failureReason],
          j.lastCancellation && ["Professional's cancellation reason", j.lastCancellation.reason],
        ]}
      />
      {!!(j.assignmentHistory || []).length && (
        <>
          <h3 className="mt-4 mb-2">{t("Assignment history")}</h3>
          <ol className="ef-timeline">
            {j.assignmentHistory.map((h, i) => (
              <li key={i}>
                <b>
                  {h.workerName || "Professional"}: {h.event[0].toUpperCase() + h.event.slice(1)}
                </b>
                <span>
                  {when(h.at)}
                  {h.reason ? ". " + h.reason : ""}
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </Section>
  );
}

export function BookingDetails({ j, d, send, onClose, initialTab = "overview" }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState(initialTab);
  const [confirm, setConfirm] = useState(null);
  const [offerTo, setOfferTo] = useState("");
  if (!j) return null;
  const s = j.status;
  const act = (action, data = {}) => call(send, "job/" + j._id, { ...data, action });
  const pro = d.workers.find((w) => w._id === j.worker);
  const quotes = (d.quotes || []).filter((q) => q.job === j._id);
  const timeline = (d.timeline || []).filter((t) => t.job === j._id);
  const review = (d.reviews || []).find((r) => r._id === j._id);
  const disputes = (d.disputes || []).filter((x) => x.job === j._id);
  const refunds = (d.refunds || []).filter((x) => x.job === j._id);
  const settlement = (d.settlements || []).find((x) => x._id === j._id);
  const offerable = OFFERABLE.includes(s)
    ? d.workers.filter((w) => w.state === "online" && !j.excluded?.includes(w._id) && (w.areas || [w.area]).includes(j.area) && qualifies(w, j))
    : [];
  const noShow = ["Confirmed", "On the way"].includes(s) && j.kind === "scheduled" && j.scheduled < Date.now() / 1000;
  const points = [
    j.location?.coordinates && { id: "booking", location: j.location.coordinates, color: MARKER.booking, shape: "pin", title: "Service location" },
    j.tracking?.coordinates && { id: "worker", location: j.tracking.coordinates, color: MARKER.travelling, title: "Professional (live)" },
  ].filter(Boolean);
  const tabs = [
    {
      id: "overview",
      label: "Overview",
      render: () => (
        <>
          <Section title="Service information" icon={Wrench}>
            <Fields
              columns={3}
              items={[
                ["Service category", j.service],
                ["Reported problem", [j.subcategory, j.problem].filter(Boolean).join(", ")],
                ["Booking type", bookingType(j)],
                ["Booked date and time", when(j.created)],
                j.scheduled ? ["Scheduled for", when(j.scheduled)] : null,
                ["Locality", [j.area, j.city].filter(Boolean).join(", ")],
                ["Description", <LocalizedBookingText key="desc" j={j} field="text" />],
                j.instructions ? ["Customer instructions", <LocalizedBookingText key="inst" j={j} field="instructions" />] : null,
              ]}
            />
          </Section>
          <DispatchInfo j={j} />
          {(offerable.length > 0 || OFFERABLE.includes(s)) && (
            <Section title="Send a direct offer" icon={UserPlus} description="Offer this request to one eligible online professional.">
              <form
                className="ef-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  act("Manual offer", { text: offerTo }).then(() => setOfferTo(""), () => {});
                }}
              >
                <label className="ef-label">
                  {t("Professional")}
                  <select required value={offerTo} onChange={(e) => setOfferTo(e.target.value)}>
                    <option value="">{t("Select available professional")}</option>
                    {offerable.map((w) => (
                      <option key={w._id} value={w._id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="ef-btn ef-btn-primary">{t("Send direct offer")}</button>
              </form>
              {!offerable.length && <p className="ef-muted">{t("No eligible professional is online for this locality and service.")}</p>}
            </Section>
          )}
        </>
      ),
    },
    {
      id: "people",
      label: "Customer and Worker",
      render: () => (
        <div className="ef-split">
          <Section title="Customer information" icon={UserRound}>
            <Fields columns={1} items={[["Name", j.customerName || "—"], ["Mobile", j.customerPhone ? <a className="ef-link" href={"tel:" + j.customerPhone}>{j.customerPhone}</a> : "—"], ["Address", j.address]]} />
          </Section>
          <Section title="Worker information" icon={Wrench}>
            {j.worker ? (
              <Fields
                columns={1}
                items={[
                  ["Name", j.workerName || j.contact?.name],
                  ["Mobile", (j.contact?.phone || pro?.phone) ? <a className="ef-link" href={"tel:" + (j.contact?.phone || pro?.phone)}>{j.contact?.phone || pro?.phone}</a> : "—"],
                  ["Availability", pro ? <Status value={pro.state} /> : "—"],
                  ["Rating", <RatingLabel value={pro?.rating} count={pro?.ratingCount} />],
                  ["Primary locality", pro?.area],
                ]}
              />
            ) : (
              <p className="ef-muted">{t("No professional assigned yet.")}</p>
            )}
          </Section>
        </div>
      ),
    },
    {
      id: "location",
      label: "Location",
      render: () => (
        <>
          <Section
            title="Service location"
            icon={MapPin}
          >
            <Fields
              items={[
                ["Address", [j.houseNo, j.street, j.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ")],
                ["Landmark", j.landmark],
                ["PIN code", j.pinCode],
                ["Locality", [j.area, j.city].filter(Boolean).join(", ")],
                ["Coordinates", j.location?.coordinates ? j.location.coordinates.slice().reverse().map((n) => Number(n).toFixed(5)).join(", ") : "Not pinned (manual address)"],
                ["Professional's live location", j.tracking ? "Shown on the map" : "Not shared"],
              ]}
            />
          </Section>
          {points.length ? (
            <OpsMap
              height={420}
              points={points}
              {...(j.tracking ? bookingRoute(j, "admin").props : {})}
              legend={[{ label: "Service location", color: MARKER.booking, shape: "pin" }, ...(j.tracking ? [{ label: "Professional", color: MARKER.travelling }] : [])]}
              label="Booking location map"
            />
          ) : (
            <Empty title="No map location">{t("This booking was placed with a manual address only.")}</Empty>
          )}
        </>
      ),
    },
    {
      id: "timeline",
      label: "Timeline",
      badge: timeline.length,
      render: () =>
        timeline.length ? (
          <Section title="Service timeline" icon={History}>
            <Timeline items={timeline.map((t) => ({ key: t._id, title: t.status, time: when(t.at), note: [t.actor && i18n.t("By") + " " + t.actor, t.note].filter(Boolean).join(". ") }))} />
          </Section>
        ) : (
          <Empty title="No status changes recorded" />
        ),
    },
    {
      id: "money",
      label: "Quotations and Payments",
      render: () => (
        <>
          <Section title="Payments" icon={Wallet}>
            <Fields
              columns={3}
              items={[
                ["Visit fee", inr(j.fee)],
                ...Object.entries(j.items || {}).map(([k, v]) => [k[0].toUpperCase() + k.slice(1), inr(v)]),
                ["Total", j.total != null ? <b>{inr(j.total)}</b> : "Not quoted"],
                ["Payment status", j.paymentStatus || "Unpaid"],
                ["Payment method", j.paymentMethod || (j.paymentStatus === "Paid" ? "Cash" : "—")],
                ["Settlement", settlement ? "Settled, reference " + settlement.reference : j.settlementStatus || "—"],
              ]}
            />
            {!!j.materialItems?.length && (
              <DataTable
                caption="Materials"
                columns={[
                  { key: "name", label: "Material" },
                  { key: "qty", label: "Quantity", align: "right" },
                  { key: "unitPrice", label: "Unit price", align: "right", render: (m) => inr(m.unitPrice) },
                  { key: "lineTotal", label: "Line total", align: "right", render: (m) => inr(m.lineTotal) },
                ]}
                rows={j.materialItems.map((m, i) => ({ ...m, _id: String(i) }))}
              />
            )}
            {j.inspectionNotes && <p><b>{t("Inspection notes:")}</b> {j.inspectionNotes}</p>}
          </Section>
          <Section title="Quotations" icon={FileText}>
            {quotes.length ? (
              <DataTable
                columns={[
                  { key: "v", label: "Version", render: (q) => i18n.t("Version") + " " + (q.version || quotes.indexOf(q) + 1) },
                  { key: "at", label: "Sent", render: (q) => when(q.at) },
                  { key: "total", label: "Total", align: "right", render: (q) => inr(q.total) },
                  { key: "decision", label: "Decision", render: (q) => <Status value={q.decision || "Pending"} /> },
                  { key: "notes", label: "Notes", nowrap: false, render: (q) => q.reason || q.notes || "—" },
                ]}
                rows={quotes}
              />
            ) : (
              <p className="ef-muted">{t("No quotation has been sent.")}</p>
            )}
          </Section>
          {j.ledger && (
            <Section title="Ledger" icon={Receipt}>
              <Fields
                columns={3}
                items={[
                  ["Customer payment", inrPaise(j.ledger.grossPaise)],
                  ["Platform commission", inrPaise(j.ledger.commissionPaise)],
                  ["Worker earnings", inrPaise(j.ledger.netPaise)],
                  ["Held by worker", inrPaise(j.ledger.workerHeldPaise)],
                  ["Transfer", j.ledger.direction],
                  ["Amount due", inrPaise(j.ledger.duePaise)],
                ]}
              />
            </Section>
          )}
        </>
      ),
    },
    {
      id: "files",
      label: "Attachments",
      render: () => (
        <>
          <Attachments kind="problem" id={j._id} title="Problem photos" />
          <Attachments kind="completion" id={j._id} title="Completion photos" />
        </>
      ),
    },
    {
      id: "review",
      label: "Review and Invoice",
      render: () => (
        <>
          <Section
            title="Invoice"
            icon={Download}
            actions={
              s === "Completed" && (
                <a className="ef-btn ef-btn-secondary ef-btn-sm" href={apiUrl("/invoice/") + j._id}>
                  <Download size={14} />{" "}{t("Download invoice")}
                </a>
              )
            }
          >
            <p className="ef-muted">{s === "Completed" ? t("The invoice is available for this completed booking.") : t("An invoice is generated when the booking is completed.")}</p>
          </Section>
          <Section title="Customer review" icon={Star}>
            {j.review ? (
              <Fields items={[["Rating", <Stars value={j.review} />], ["Feedback", review?.text]]} />
            ) : (
              <p className="ef-muted">{t("No review yet.")}</p>
            )}
          </Section>
          {(disputes.length > 0 || refunds.length > 0) && (
            <Section title="Disputes and refunds" icon={Scale}>
              <Fields
                columns={1}
                items={[
                  ...disputes.map((x, i) => [i18n.t("Dispute") + " " + (i + 1), <>{x.reason} <Status value={x.status} /> {x.resolution ? i18n.t("Resolution:") + " " + x.resolution : ""}</>]),
                  ...refunds.map((x, i) => [i18n.t("Refund") + " " + (i + 1), <>{inr(x.amount)}, {x.reason} <Status value={x.status} /></>]),
                ]}
              />
            </Section>
          )}
        </>
      ),
    },
  ];
  const icons = { overview: LayoutGrid, people: Users, location: MapPin, timeline: History, money: Wallet, files: Paperclip, review: Star };
  tabs.forEach((t) => (t.icon = icons[t.id]));
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="xl"
        label={i18n.t("Booking") + " " + shortRef(j._id)}
        header={
          <DetailHeader
            icon={CalendarCheck}
            eyebrow={<Ref id={j._id} named />}
            title={jobTitle(j) + (j.problem ? ": " + j.problem : "")}
            status={
              <>
                <Status value={s} />
                <Status value={j.paymentStatus || "Not paid"} tone={j.paymentStatus === "Paid" ? "success" : "neutral"} />
              </>
            }
            meta={[bookingType(j), j.scheduled ? i18n.t("For") + " " + when(j.scheduled) : i18n.t("Booked") + " " + when(j.created), [j.area, j.city].filter(Boolean).join(", ")]}
            stats={[
              { label: "Worker", value: j.workerName || "Unassigned" },
              { label: "Amount", value: j.total != null ? inr(j.total) : "Not quoted" },
            ]}
          />
        }
        footer={
          <>
            <div className="ef-foot-sep">
            {noShow && (
              <button type="button" className="ef-btn ef-btn-danger-outline" onClick={() => setConfirm("noshow")}>
                {t("Confirm no-show")}
              </button>
            )}
            {CANCELLABLE.includes(s) && (
              <button type="button" className="ef-btn ef-btn-danger-outline" onClick={() => setConfirm("cancel")}>
                {t("Cancel booking")}
              </button>
            )}
            </div>
            {s === "Unassigned" && (
              <button type="button" className="ef-btn ef-btn-secondary" onClick={() => call(send, "action/" + j._id, { action: "Retry" }).catch(() => {})}>
                {t("Retry search")}
              </button>
            )}
            {s === "Assigned" && (
              <button type="button" className="ef-btn ef-btn-secondary" onClick={() => setConfirm("reassign")}>
                {t("Reassign")}
              </button>
            )}
            <button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>
              {t("Done")}
            </button>
          </>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={setTab} label="Booking sections" />
      </Dialog>
      <Confirm
        open={confirm === "cancel"}
        onClose={() => setConfirm(null)}
        title="Cancel this booking?"
        message="The customer and any assigned professional are notified. This cannot be undone."
        reason
        reasonLabel="Cancellation reason"
        confirmLabel="Cancel booking"
        onConfirm={(text) => act("Cancelled", { text })}
      />
      <Confirm
        open={confirm === "noshow"}
        onClose={() => setConfirm(null)}
        title="Confirm a no-show?"
        message="The customer is told to reschedule, and the no-show is recorded for the professional."
        reason
        reasonLabel="No-show details"
        confirmLabel="Confirm no-show"
        onConfirm={(text) => act("No-show", { text })}
      />
      <Confirm
        open={confirm === "reassign"}
        onClose={() => setConfirm(null)}
        title="Reassign this booking?"
        message="The current professional is released and the request is dispatched again."
        tone="primary"
        confirmLabel="Reassign"
        onConfirm={() => call(send, "action/" + j._id, { action: "Reassign" })}
      />
    </>
  );
}

export default function AdminBookings({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const blank = { stage: "", status: "", service: "", area: "", type: "", name: "" };
  const [f, setF] = useRouteFilters(blank);
  const [openId, setOpenId] = useHashRecord("booking");
  const [firstTab, setFirstTab] = useState("overview");
  const list = useFigureList(d.jobs);
  const jobs = d.jobs || [];
  const rows = useMemo(
    () =>
      jobs.filter(
        (j) =>
          list.has(j._id) &&
          (!f.name || (j.serviceName || j.service) === f.name) &&
          (!f.stage || inStage(j, f.stage)) &&
          (!f.status || j.status === f.status) &&
          (!f.service || j.service === f.service) &&
          (!f.area || j.area === f.area) &&
          (!f.type || bookingType(j) === f.type) &&
          matches(q, j._id, j.customerName, j.service, j.serviceName, j.area, j.city, j.workerName, j.text, j.problem, j.status),
      ),
    [jobs, f, q, list.of, list.ids],
  );
  const selected = openId && jobs.find((j) => j._id === openId);
  const close = () => (setFirstTab("overview"), setOpenId(null));
  const here = adminBase() + "/Bookings";
  return (
    <>
      <PageHeader title="Bookings" count={jobs.length} description="All customer bookings, with dispatch, payment and invoice details." />
      <Metrics
        items={[
          { label: "Total bookings", value: jobs.length, tone: "lavender", to: here },
          { label: "Active", value: jobs.filter((j) => inStage(j, "Active")).length, tone: "steel", to: here + "?stage=Active" },
          { label: "Scheduled", value: jobs.filter(UPCOMING).length, to: here + "?stage=Scheduled" },
          { label: "Completed", value: jobs.filter((j) => j.status === "Completed").length, tone: "sage", to: here + "?stage=Completed" },
          { label: "Cancelled", value: jobs.filter((j) => j.status === "Cancelled").length, to: here + "?stage=Cancelled" },
        ]}
      />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search bookings" placeholder="Search reference, customer, service, worker" />
        <Select label="Progress" all="All progress" value={f.stage} onChange={(v) => setF({ ...f, stage: v })} options={STAGES} />
        <Select label="Status" all="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={uniq([...jobs.map((j) => j.status), f.status])} />
        <Select label="Service category" all="All categories" value={f.service} onChange={(v) => setF({ ...f, service: v })} options={uniq(jobs.map((j) => j.service))} />
        <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq(jobs.map((j) => j.area))} />
        <Select label="Booking type" all="All types" value={f.type} onChange={(v) => setF({ ...f, type: v })} options={["Immediate", "Scheduled"]} />
      </Toolbar>
      <FigureNote list={list} />
      <RecordCards
        caption="Bookings"
        icon={CalendarCheck}
        rows={rows.map((j) => ({ ...j, _rowId: "booking-" + j._id }))}
        onOpen={(j) => (setFirstTab("overview"), setOpenId(j._id))}
        rowLabel={(j) => i18n.t("Open booking") + " " + shortRef(j._id)}
        initialSort={{ key: "created", dir: "desc" }}
        columns={[
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
          { key: "customer", label: "Customer", sort: (j) => j.customerName || "", render: (j) => j.customerName || "—" },
          {
            key: "service",
            label: "Service",
            slot: "title",
            sort: (j) => jobTitle(j),
            render: (j) => jobTitle(j),
          },
          { key: "problem", more: true, label: "Problem", slot: "text", render: (j) => pickLocalizedText(j, i18n.language, "text") || j.problem || "No description" },
          { key: "area", more: true, label: "Locality", sort: (j) => j.area, render: (j) => j.area },
          { key: "created", label: "Booked", sort: (j) => j.created, render: (j) => when(j.created) },
          { key: "worker", more: true, label: "Assigned worker", sort: (j) => j.workerName || "", render: (j) => j.workerName || <span className="ef-muted">{t("Unassigned")}</span> },
          { key: "type", more: true, label: "Type", slot: "tag", sort: bookingType, render: (j) => <Status value={bookingType(j)} tone={j.scheduled ? "info" : "neutral"} /> },
          { key: "status", label: "Status", slot: "tag", sort: (j) => j.status, render: (j) => <Status value={j.status + (j.disputed ? "" : "")} /> },
          {
            key: "actions",
            label: "Actions",
            slot: "menu",
            render: (j) => (
                <ActionMenu
                  label={i18n.t("More actions for") + " " + shortRef(j._id)}
                  items={[
                    j.status === "Unassigned" && { label: "Retry search", onClick: () => call(send, "action/" + j._id, { action: "Retry" }).catch(() => {}) },
                    j.location?.coordinates && { label: "Show on map", onClick: () => (setFirstTab("location"), setOpenId(j._id)) },
                    { label: "Copy full reference", onClick: () => navigator.clipboard?.writeText(j._id) },
                  ]}
                />
            ),
          },
        ]}
      />
      {selected && <BookingDetails key={selected._id} j={selected} d={d} send={send} onClose={close} initialTab={firstTab} />}
    </>
  );
}
