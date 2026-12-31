// Standardized cross-portal views (Agent, Worker, Customer) reusing Admin ui.jsx and admin.css design system.
import { apiUrl } from "../services/server";
import { jobTitle } from "./catalogPrice";
import i18n from "i18next";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  CalendarClock,
  ClipboardCheck,
  Download,
  FileText,
  HardHat,
  History,
  LayoutGrid,
  MapPin,
  Navigation,
  Paperclip,
  Send,
  Star,
  UserRound,
  Users,
  Wallet,
  Wrench,
} from "lucide-react";
import { RatingLabel, Stars } from "./Rating";
import { CustomerBooking, CustomerJobCards } from "./CustomerBookings";
import { api } from "../services/api";
import MapView from "./MapView";
import { MARKER } from "./maps/mapConfig";
import { bookingRoute } from "./maps/useRoute";
import { Attachments } from "./admin/AdminBookings";
import LocalizedBookingText, { pickLocalizedText } from "./LocalizedBookingText";
import {
  DataTable,
  DetailHeader,
  Dialog,
  Empty,
  Fields,
  Timeline,
  RecordCards,
  Ref,
  Section,
  Stages,
  Status,
  Tabs,
  inr,
  matches,
  shortRef,
  when,
} from "./admin/ui";

const FINISHED = ["Completed", "Cancelled"];
export const isUpcoming = (j) =>
  j.status === "Scheduled" ||
  (j.kind === "scheduled" && ["Awaiting Worker", "Confirmed", "Finding Replacement"].includes(j.status));
/** Under way now: neither finished nor still to come. */
export const isActive = (j) => !FINISHED.includes(j.status) && !isUpcoming(j);
const bookingType = (j) => j.bookingType || (j.scheduled ? "Scheduled" : "Immediate");

// ---------------- Shared Booking Detail Dialog (matches AdminBookings BookingDetails) ----------------
export function PortalBookingDialog(props) {
  if (!props.j) return null;
  return props.role === "customer" ? <CustomerBooking {...props} /> : <WorkBooking {...props} />;
}

function WorkBooking({ j, d, role, onClose, initialTab = "overview" }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState(initialTab);
  const [navigate, setNavigate] = useState(0);
  const s = j.status;
  const quotes = (d.quotes || []).filter((q) => q.job === j._id);
  const timeline = (d.timeline || []).filter((tItem) => tItem.job === j._id);
  const review = (d.reviews || []).find((r) => r._id === j._id);
  const selfWorker = role === "worker" ? d.workers?.[0] : null;
  const journey = bookingRoute(j, role, selfWorker);
  const workerLivePos = journey.position;
  const points = [
    j.location?.coordinates && { id: "booking", location: j.location.coordinates, color: MARKER.booking, shape: "pin", title: "Service location" },
    workerLivePos && {
      id: "worker",
      self: role === "worker",
      location: workerLivePos,
      color: MARKER.travelling,
      title: role === "worker" ? "Your location" : "Professional",
      subtitle: role === "worker" ? "" : j.contact?.name || "",
    },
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
                ["Booking type", bookingType(j)],
                ["Booked date and time", when(j.created)],
                j.scheduled ? ["Scheduled for", when(j.scheduled)] : null,
                ["Locality", [j.area, j.city].filter(Boolean).join(", ")],
                ["Reported problem", [j.subcategory, j.problem].filter(Boolean).join(", ")],
                ["Description", <LocalizedBookingText key="desc" j={j} field="text" />],
                j.instructions ? ["Customer instructions", <LocalizedBookingText key="inst" j={j} field="instructions" />] : null,
              ]}
            />
          </Section>
          <Section title="Dispatch and assignment" icon={Send}>
            <Fields
              columns={3}
              items={[
                ["Assigned professional", j.workerName || (role === "worker" ? d.workers?.[0]?.name : j.contact?.name) || (j.worker ? "Assigned" : "Unassigned")],
                j.kind === "scheduled" && j.availability?.state ? ["Availability confirmation", j.availability.state] : null,
                role === "agent" ? ["Dispatch attempts", j.dispatchAttempts ?? 0] : null,
                j.otp && s === "Quotation approved" ? ["Service OTP", <b key="otp">{j.otp}</b>] : null,
              ]}
            />
          </Section>
        </>
      ),
    },
    {
      id: "people",
      label: role === "customer" ? "Professional" : "Customer and Worker",
      render: () => (
        <div className="ef-split">
          {role !== "customer" && (
            <Section title="Customer information" icon={UserRound}>
              {j.contact || j.customerName ? (
                <Fields
                  columns={1}
                  items={[
                    ["Name", j.customerName || j.contact?.name || "—"],
                    ["Mobile", (j.customerPhone || (role === "worker" && j.contact?.phone)) ? <a className="ef-link" href={"tel:" + (j.customerPhone || j.contact?.phone)}>{j.customerPhone || j.contact?.phone}</a> : "—"],
                    ["Address", [j.houseNo, j.street, j.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "Shared after assignment"],
                    j.landmark ? ["Landmark", j.landmark] : null,
                    j.pinCode ? ["PIN code", j.pinCode] : null,
                  ]}
                />
              ) : (
                <p className="ef-muted">{t("Customer details are shared only after assignment.")}</p>
              )}
            </Section>
          )}
          <Section title="Worker information" icon={HardHat}>
            {j.worker || j.contact ? (
              <Fields
                columns={1}
                items={[
                  ["Name", j.workerName || (role === "worker" ? d.workers?.[0]?.name : j.contact?.name) || "—"],
                  ["Mobile", j.contact?.phone ? <a className="ef-link" href={"tel:" + j.contact.phone}>{j.contact.phone}</a> : "—"],
                  j.contact?.profession ? ["Profession", j.contact.profession] : null,
                  role !== "worker" && j.contact ? ["Rating", <RatingLabel value={j.contact.rating} count={j.contact.ratingCount} />] : null,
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
            actions={
              journey.props.routeOwn && (
                <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setNavigate((n) => n + 1)}>
                  <Navigation size={14} /> {t("Get Directions")}
                </button>
              )
            }
          >
            <Fields
              items={[
                j.addressLabel || j.addressSnapshot?.label ? ["Address label", t(j.addressLabel || j.addressSnapshot?.label)] : null,
                ["Address", [j.houseNo, j.street, j.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ")],
                j.houseNo ? ["Door / House Number", j.houseNo] : null,
                j.street ? ["Street Name", j.street] : null,
                j.landmark ? ["Landmark", j.landmark] : null,
                j.pinCode ? ["PIN code", j.pinCode] : null,
                ["Locality", [j.area, j.city, j.district, j.state].filter(Boolean).join(", ")],
                ["Coordinates", j.location?.coordinates ? j.location.coordinates.slice().reverse().map((n) => Number(n).toFixed(5)).join(", ") : "Manual address"],
              ]}
            />
          </Section>
          {points.length ? (
            <MapView
              height={journey.props.route ? 440 : 360}
              center={j.location?.coordinates}
              centerLabel="Service"
              points={workerLivePos ? [points[points.length - 1]] : []}
              {...journey.props}
              navigate={navigate}
              label="Booking location map"
            />
          ) : (
            <Empty title="No map location">{t("This booking uses a manual address only.")}</Empty>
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
            <Timeline items={timeline.map((item) => ({ key: item._id, title: item.status, time: when(item.at), note: [item.actor && i18n.t("By") + " " + item.actor, item.note].filter(Boolean).join(". ") }))} />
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
              s === "Completed" && role !== "agent" && (
                <a className="ef-btn ef-btn-secondary ef-btn-sm" href={apiUrl("/invoice/") + j._id}>
                  <Download size={14} /> {t("Download invoice")}
                </a>
              )
            }
          >
            <p className="ef-muted">
              {s === "Completed" ? t("The invoice is available for this completed booking.") : t("An invoice is generated when the booking is completed.")}
            </p>
          </Section>
          <Section title="Customer review" icon={Star}>
            {j.review ? (
              <Fields items={[["Rating", <Stars value={j.review} />], ["Feedback", review?.text]]} />
            ) : (
              <p className="ef-muted">{t("No review yet.")}</p>
            )}
          </Section>
        </>
      ),
    },
  ];

  const icons = { overview: LayoutGrid, people: Users, location: MapPin, timeline: History, money: Wallet, files: Paperclip, review: Star };
  tabs.forEach((x) => (x.icon = icons[x.id]));
  return (
    <Dialog
      open
      onClose={onClose}
      size="xl"
      label={i18n.t("Booking") + " " + shortRef(j._id)}
      header={
        <DetailHeader
          icon={CalendarClock}
          eyebrow={<Ref id={j._id} named />}
          title={jobTitle(j) + (j.problem ? ": " + j.problem : "")}
          status={
            <>
              <Status value={s} label={s === "In progress" ? t("Work in Progress") : undefined} />
              <Status value={j.paymentStatus || "Not paid"} tone={j.paymentStatus === "Paid" ? "success" : "neutral"} />
            </>
          }
          meta={[bookingType(j), j.scheduled ? i18n.t("For") + " " + when(j.scheduled) : i18n.t("Booked") + " " + when(j.created), [j.area, j.city].filter(Boolean).join(", ")]}
          stats={[
            role !== "worker" && { label: "Professional", value: j.workerName || j.contact?.name || "Not assigned" },
            { label: "Amount", value: j.total != null ? inr(j.total) : "Not quoted" },
          ]}
        />
      }
      footer={
        <button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>
          {t("Done")}
        </button>
      }
    >
      {role === "worker" && <JobStages j={j} />}
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Booking sections" />
    </Dialog>
  );
}

// ---------------- The course of a job, in five stages ----------------
const JOB_STAGES = ["Accepted", "Travel", "Inspection", "Work", "Payment"];
const STAGE_OF = {
  Assigned: 0, Confirmed: 0, "On the way": 1, Arrived: 2, Inspection: 2, "Quotation pending": 2,
  "Quotation approved": 3, "OTP verified": 3, "In progress": 3, "Supplement pending": 3,
  "Awaiting payment": 4, "Cash received": 4, Paid: 4, Completed: 5,
};
export const JobStages = ({ j }) => (STAGE_OF[j.status] == null ? null : <Stages label="Job stages" steps={JOB_STAGES} at={STAGE_OF[j.status]} />);

// ---------------- Shared booking cards (Worker and Customer) ----------------
const WORKER_STEPS = {
  Confirmed: "On the way",
  Assigned: "On the way",
  "On the way": "Arrived",
  Arrived: "Inspection",
  "Quotation approved": "OTP verified",
  "OTP verified": "In progress",
  Inspection: "Quotation pending",
  "In progress": "Awaiting payment",
  "Awaiting payment": "Cash received",
  Paid: "Completed",
};
// The status this role can move the booking to next, if any.
export const nextStep = (j, role) =>
  role === "worker"
    ? WORKER_STEPS[j.status]
    : role === "customer"
      ? { "Quotation pending": "Quotation approved", "Cash received": "Paid", Completed: j.review ? null : "Review" }[j.status]
      : null;
// Steps that need no input run straight from the card; the rest open the booking's action window.
export const DIRECT_STEPS = ["On the way", "Arrived", "Inspection", "In progress"];
export const STEP_LABELS = {
  "Quotation pending": "Prepare quotation",
  "OTP verified": "Enter customer OTP",
  "Awaiting payment": "Finish work",
  "Cash received": "Collect payment",
  Completed: "Finish booking",
  "Quotation approved": "Review quotation",
  Paid: "Confirm payment",
  Review: "Rate service",
};

export function JobCards(props) {
  return props.role === "customer" ? <CustomerJobCards rows={props.rows} d={props.d} /> : <WorkJobCards {...props} />;
}

function WorkJobCards({ rows, d, role, send, Job }) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState(null);
  const [part, setPart] = useState("overview");
  const [manageId, setManageId] = useState(null);
  const find = (id) => id && (d.jobs || []).find((j) => j._id === id);
  const open = find(openId);
  const managed = find(manageId);
  return (
    <>
      <RecordCards
        caption="Bookings"
        icon={Wrench}
        rows={rows}
        empty="No services in this view"
        onOpen={(j) => (setPart("overview"), setOpenId(j._id))}
        rowLabel={(j) => i18n.t("Open booking") + " " + shortRef(j._id)}
        columns={[
          { key: "service", label: "Service", slot: "title", render: (j) => jobTitle(j) },
          { key: "ref", label: "Booking ID", slot: "subtitle", render: (j) => <Ref id={j._id} /> },
          { key: "status", label: "Status", slot: "tag", render: (j) => <Status value={j.status} label={j.status === "In progress" ? t("Work in Progress") : undefined} /> },
          { key: "type", label: "Type", slot: "tag", render: (j) => <Status value={bookingType(j)} tone={j.scheduled ? "info" : "neutral"} /> },
          { key: "disputed", slot: "tag", render: (j) => j.disputed && <Status value="Disputed" tone="danger" label={t("Disputed")} /> },
          { key: "stage", slot: "bar", render: (j) => role === "worker" && <JobStages j={j} /> },
          { key: "problem", label: "Problem", slot: "text", render: (j) => pickLocalizedText(j, i18n.language, "text") || [j.subcategory, j.problem].filter(Boolean).join(", ") || "No description" },
          { key: "area", label: "Locality", render: (j) => [j.area, j.city].filter(Boolean).join(", ") },
          { key: "time", label: "Date", render: (j) => when(j.scheduled || j.created) },
          { key: "who", label: role === "worker" ? "Customer" : "Professional", render: (j) => (role === "worker" ? j.customerName || j.contact?.name || "—" : j.workerName || j.contact?.name || "Not assigned") },
          { key: "amount", label: "Amount", render: (j) => (j.total != null ? inr(j.total) : i18n.t("Visit") + " " + inr(j.fee)) },
          {
            key: "act",
            slot: "foot",
            render: (j) => {
              const next = nextStep(j, role);
              const direct = role === "worker" && DIRECT_STEPS.includes(next);
              return (
                <div className="ef-btn-row">
                  {direct && (
                    <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => send("job/" + j._id, { action: next })}>
                      {t(next)}
                    </button>
                  )}
                  {next && !direct && (
                    <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => setManageId(j._id)}>
                      {t(STEP_LABELS[next] || next)}
                    </button>
                  )}
                  {(direct || !next) && j.status !== "Cancelled" && (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setManageId(j._id)}>
                      {t("Manage booking")}
                    </button>
                  )}
                  {role === "worker" && j.location?.coordinates && !FINISHED.includes(j.status) && (
                    <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => (setPart("location"), setOpenId(j._id))}>{t("Directions")}</button>
                  )}
                  {j.contact?.phone && !FINISHED.includes(j.status) && (
                    <a className="ef-btn ef-btn-ghost ef-btn-sm" href={"tel:" + j.contact.phone}>
                      {role === "customer" ? t("Call Worker") : t("Call customer")}
                    </a>
                  )}
                  {j.status === "Completed" && (
                    <a className="ef-btn ef-btn-ghost ef-btn-sm" href={apiUrl("/invoice/") + j._id}>
                      {t("Invoice")}
                    </a>
                  )}
                </div>
              );
            },
          },
        ]}
      />
      {open && <PortalBookingDialog j={open} d={d} role={role} initialTab={part} onClose={() => setOpenId(null)} />}
      <ManageBooking j={managed} role={role} Job={Job} onClose={() => setManageId(null)} />
    </>
  );
}

/** The window with the actions of a job. */
export function ManageBooking({ j, role, Job, onClose }) {
  const { t } = useTranslation();
  if (!j) return null;
  return (
    <Dialog
      open
      onClose={onClose}
      icon={ClipboardCheck}
      eyebrow="Booking actions"
      title={i18n.t("Manage booking") + " " + shortRef(j._id)}
      footer={<button type="button" className="ef-btn ef-btn-primary" onClick={onClose}>{t("Done")}</button>}
    >
      <Job j={j} role={role} />
    </Dialog>
  );
}
