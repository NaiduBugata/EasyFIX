// The Customer's bookings: filters, equal cards, and one window with three parts that shows only what matters at the booking's stage.
import { apiUrl } from "../services/server";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { said } from "../locales";
import { CalendarDays, Check, ChevronDown, CircleCheck, ClipboardCheck, ClipboardList, Download, FileCheck, MapPin, Navigation, Phone, ReceiptText, RotateCw, Route, SearchCheck, Star, UserRound, UserRoundCheck, Wallet, Wrench } from "lucide-react";
import CatalogImage from "./CatalogImage";
import MapView from "./MapView";
import { MARKER } from "./maps/mapConfig";
import { bookingRoute } from "./maps/useRoute";
import { StoredFiles } from "./admin/Documents";
import { Confirm, DataTable, Dialog, Fields, SearchBox, Status, Tabs, cardOpen, matches, call, inr, shortRef, when } from "./admin/ui";
import { plainTitle } from "./catalogPrice";
import { RateDialog, RatingLabel, Stars } from "./Rating";
import { client, send } from "../services/app";
import { api } from "../services/api";
import { titled } from "./site/parts";

const DONE = ["Completed", "Cancelled"];
const STATUS = {
  Requested: ["Finding a professional", "warning"],
  Searching: ["Finding a professional", "warning"],
  Unassigned: ["Finding a professional", "warning"],
  "Acknowledgement required": ["Finding a professional", "warning"],
  "Awaiting Worker": ["Finding a professional", "warning"],
  "Finding Replacement": ["Finding another professional", "warning"],
  Scheduled: ["Visit scheduled", "info"],
  Assigned: ["Professional assigned", "info"],
  Confirmed: ["Professional assigned", "info"],
  "On the way": ["On the way", "info"],
  Arrived: ["Professional has arrived", "info"],
  Inspection: ["Inspection in progress", "info"],
  "Quotation pending": ["Quotation ready to approve", "warning"],
  "Quotation approved": ["Quotation approved", "info"],
  "OTP verified": ["Repair is starting", "info"],
  "In progress": ["Repair in progress", "info"],
  "Supplement pending": ["Extra work needs your approval", "warning"],
  "Awaiting payment": ["Payment due", "warning"],
  "Cash received": ["Confirm your payment", "warning"],
  Paid: ["Payment received", "success"],
  Completed: ["Completed", "success"],
  Cancelled: ["Cancelled", "neutral"],
};
const failed = (j) => j.status === "Unassigned" && j.sched?.failed;
/** An immediate request nobody took; it goes on only when the Customer searches again. */
const isStopped = (j) => j.status === "Unassigned" && !j.scheduled;
export const customerStatus = (j) => (failed(j) || isStopped(j) ? ["No professional found", "danger"] : STATUS[j.status] || [j.status || "Status not available", "neutral"]);

const STEPS = [
  ["Booking received", ClipboardCheck], ["Professional assigned", UserRoundCheck], ["On the way", Navigation], ["Inspection", SearchCheck],
  ["Quotation approved", FileCheck], ["Repair", Wrench], ["Payment", Wallet], ["Completed", CircleCheck],
];
const REACHED = {
  Assigned: 1, Confirmed: 1, "On the way": 2, Arrived: 2, Inspection: 3, "Quotation pending": 3, "Quotation approved": 4,
  "OTP verified": 5, "In progress": 5, "Supplement pending": 5, "Awaiting payment": 6, "Cash received": 6, Paid: 6, Completed: 7,
};
const MONEY = ["Quotation pending", "Quotation approved", "Supplement pending", "Awaiting payment", "Cash received", "Paid", "Completed"];
const startTab = (j) => (MONEY.includes(j.status) && j.status !== "Quotation approved" ? "payment" : j.status === "Cancelled" ? "details" : "tracking");
const TAB = { overview: null, details: "details", people: "details", files: "details", location: "tracking", timeline: "tracking", tracking: "tracking", money: "payment", review: "payment", payment: "payment" };
const imageOf = (j) => (client.getQueryData(["catalog"])?.items || []).find((x) => x._id === j.serviceId)?.image;
const useTitle = () => {
  useTranslation(); // drawn again in the chosen language
  return (j) => said({ name: plainTitle(j), te: (client.getQueryData(["catalog"])?.items || []).find((x) => x._id === j.serviceId)?.te });
};
const person = (j) => j.contact?.name || j.workerName;

const upcoming = (j) => !DONE.includes(j.status) && (j.status === "Scheduled" || (Boolean(j.scheduled) && ["Awaiting Worker", "Confirmed", "Finding Replacement", "Unassigned"].includes(j.status)));
const FILTERS = [
  ["all", "All", () => true],
  ["active", "Active", (j) => !DONE.includes(j.status) && !upcoming(j)],
  ["scheduled", "Scheduled", upcoming],
  ["completed", "Completed", (j) => j.status === "Completed"],
  ["cancelled", "Cancelled", (j) => j.status === "Cancelled"],
];
const NONE = { all: "You have no bookings yet.", active: "You have no active bookings.", scheduled: "You have no scheduled visits.", completed: "You have no completed bookings.", cancelled: "You have no cancelled bookings." };

/** All bookings in one place. The former page Scheduled opens its filter; History shows them all. */
export default function CustomerBookings({ d, page }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const title = useTitle();
  const [params] = useSearchParams();
  const [query, setQuery] = useState("");
  const asked = page === "Scheduled" ? "scheduled" : params.get("show");
  const [id, , fits] = FILTERS.find((x) => x[0] === asked) || FILTERS[0];
  const all = d.jobs || [];
  const rows = all.filter((j) => fits(j) && matches(query, title(j), j.service, j.area, j._id, person(j), t(customerStatus(j)[0])));
  return (
    <div className="ef-page">
      <div className="ef-bookings-head">
        <h1>{t("My Bookings")}</h1>
        {all.length > 0 && <SearchBox value={query} onChange={(v) => setQuery(String(v || ""))} label={t("Search bookings")} placeholder={t("Search bookings")} />}
      </div>
      <div className="ef-show" role="group" aria-label={t("Show bookings")}>
        {FILTERS.map(([key, label, fit]) => (
          <button key={key} type="button" aria-pressed={key === id} onClick={() => nav("/customer/Bookings" + (key === "all" ? "" : "?show=" + key), { replace: true })}>
            {t(label)} <span>{all.filter(fit).length}</span>
          </button>
        ))}
      </div>
      <CustomerJobCards rows={rows} d={d} />
      {!rows.length && (
        <div className="ef-bookings-none">
          <ClipboardList size={26} aria-hidden="true" />
          <p>{t(query ? "No bookings match your search." : NONE[id])}</p>
          {!query && !["cancelled", "completed"].includes(id) && <button type="button" className="ef-btn ef-btn-primary" onClick={() => nav("/services")}>{t("Book a Service")}</button>}
        </div>
      )}
    </div>
  );
}

export function CustomerJobCards({ rows, d }) {
  const { t } = useTranslation();
  const title = useTitle();
  const [openId, setOpenId] = useState(null);
  const open = openId && (d.jobs || []).find((j) => j._id === openId);
  const newest = [...rows].sort((a, b) => (b.created || 0) - (a.created || 0));
  return (
    <>
      {newest.length > 0 && (
        <div className="ef-bookings" role="list" aria-label={t("My Bookings")}>
          {newest.map((j) => {
            const [label, tone] = customerStatus(j);
            return (
              <article key={j._id} role="listitem" className="ef-booking ef-row-click" data-tone={tone} {...cardOpen(() => setOpenId(j._id), t("Open booking") + " " + shortRef(j._id))}>
                <CatalogImage id={imageOf(j)} />
                <div className="ef-booking-main">
                  <h3>{title(j)}</h3>
                  <Status value={label} label={t(label)} tone={tone} />
                  <p><CalendarDays size={14} aria-hidden="true" /> <span>{when(j.scheduled || j.created)}</span></p>
                  <p><MapPin size={14} aria-hidden="true" /> <span>{titled(j.area || "")}</span></p>
                  <p data-who={person(j) ? "" : undefined}><UserRound size={14} aria-hidden="true" /> <span>{person(j) || t("Not assigned yet")}</span></p>
                </div>
                <div className="ef-booking-end">
                  <b>{inr(j.total ?? j.fee)}</b>
                  <small>{t("Booking ID")}: {shortRef(j._id)}</small>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {open && <CustomerBooking j={open} d={d} onClose={() => setOpenId(null)} />}
    </>
  );
}

function Fold({ title, children }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <details className="ef-fold" onToggle={(e) => e.target === e.currentTarget && setOpen(e.currentTarget.open)}>
      <summary><ChevronDown size={15} aria-hidden="true" /> {t(title)}</summary>
      {open && <div>{children}</div>}
    </details>
  );
}

function Photo({ id }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!id) return;
    let url = "";
    let live = true;
    api.get("/attachment/" + id, { responseType: "blob" }).then((blob) => live && setSrc((url = URL.createObjectURL(blob))), () => {});
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [id]);
  return src ? <img src={src} alt="" /> : <UserRound size={22} aria-hidden="true" />;
}

function Professional({ j }) {
  const { t } = useTranslation();
  if (!person(j)) return null;
  return (
    <div className="ef-pro">
      <span className="ef-pro-photo"><Photo id={j.contact?.photoDocId} /></span>
      <div className="ef-cell-main">
        <b>{person(j)}</b>
        {j.contact?.profession && <span>{j.contact.profession}</span>}
        {j.contact && <RatingLabel value={j.contact.rating} count={j.contact.ratingCount} />}
      </div>
      {j.contact?.phone && !DONE.includes(j.status) && (
        <a className="ef-btn ef-btn-secondary ef-btn-sm" href={"tel:" + j.contact.phone}><Phone size={14} aria-hidden="true" /> {t("Call")}</a>
      )}
    </div>
  );
}

function Progress({ j, d }) {
  const { t } = useTranslation();
  const at = REACHED[j.status] ?? 0;
  const cancelled = j.status === "Cancelled";
  const times = {};
  for (const x of (d.timeline || []).filter((x) => x.job === j._id)) if (REACHED[x.status] != null) times[REACHED[x.status]] ??= x.at;
  times[0] = j.created;
  if (cancelled)
    return <p className="ef-note" data-tone="danger">{t("This booking was cancelled.")} {j.cancelReason}</p>;
  return (
    <ol className="ef-track">
      {STEPS.map(([step, Icon], i) => {
        const state = i < at || j.status === "Completed" ? "done" : i === at ? "now" : "next";
        return (
          <li key={step} data-state={state} aria-current={state === "now" ? "step" : undefined}>
            <i aria-hidden="true">{state === "done" ? <Check size={15} strokeWidth={3} /> : <Icon size={15} />}</i>
            <span>
              <b>{t(state === "now" && i > 0 ? customerStatus(j)[0] : step)}</b>
              {i <= at && times[i] > 0 && <small>{when(times[i])}</small>}
              {state === "now" && i === 0 && <small>{t(customerStatus(j)[0])}</small>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

const CANCELLABLE = ["Requested", "Scheduled", "Assigned", "Searching", "Unassigned", "Acknowledgement required", "Awaiting Worker", "Confirmed", "Finding Replacement"];
const movable = (j) => j.status === "Scheduled" || (j.kind === "scheduled" && (["Awaiting Worker", "Confirmed", "Finding Replacement"].includes(j.status) || failed(j)));
const HELP = {
  "Awaiting Worker": "We are looking for a professional for your visit and will tell you as soon as one is confirmed.",
  "Finding Replacement": "Your professional cannot come. We are arranging another one for the same visit.",
  Assigned: "Your professional will start the journey soon.",
  Confirmed: "Your professional is confirmed for the visit.",
  Inspection: "Your professional is checking the problem and will send a quotation.",
  "Quotation pending": "Check the quotation under Payment. The repair starts only after you approve it.",
  "Awaiting payment": "The repair is finished. Pay the professional in cash.",
  "Cash received": "Confirm under Payment that you have paid.",
};

export function CustomerBooking({ j, d, onClose, initialTab }) {
  const { t } = useTranslation();
  const nav = useNavigate();
  const title = useTitle();
  const [tab, setTab] = useState(TAB[initialTab] || startTab(j));
  const [asking, ask] = useState("");
  const s = j.status;
  // When the booking moves on while the window is open, the part that matters now comes forward.
  const seen = useRef(s);
  useEffect(() => {
    if (seen.current === s) return;
    seen.current = s;
    setTab(startTab(j));
  }, [s]);
  const act = (action, data = {}) => send("job/" + j._id, { ...data, action });
  const quotes = (d.quotes || []).filter((q) => q.job === j._id);
  const review = (d.reviews || []).find((r) => r._id === j._id);
  const journey = bookingRoute(j, "customer", null);
  const [label, tone] = customerStatus(j);
  const rejected = s === "Inspection" && quotes.at(-1)?.decision === "Rejected";
  const expired = j.otpUntil <= d.time || j.attempts >= 5;
  const stopped = isStopped(j);
  const searching = !j.worker && !DONE.includes(s);
  const map = (journey.position || (person(j) && !DONE.includes(s))) && j.location?.coordinates;
  const prices = Object.entries(j.items || {}).filter(([, v]) => Number(v) > 0);
  const tabs = [
    {
      id: "details",
      label: "Details",
      icon: ClipboardList,
      render: () => (
        <>
          <Fields
            items={[
              ["Reported problem", [...new Set([j.subcategory, j.problem].filter((x) => x && x !== plainTitle(j))), j.text].filter(Boolean).join(". ")],
              ["Type of visit", t(j.scheduled ? "Scheduled" : "Immediate")],
              [j.scheduled ? "Visit time" : "Booked on", when(j.scheduled || j.created)],
              ["Address", [j.houseNo, j.street, j.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ")],
              j.landmark && ["Landmark", j.landmark],
              j.instructions && ["Your instructions", j.instructions],
            ]}
          />
          <Professional j={j} />
          {DONE.includes(s) ? <StoredFiles kind="problem" id={j._id} title="Problem photos" hideEmpty /> : <Fold title="Photos of the problem"><StoredFiles kind="problem" id={j._id} title="Problem photos" write /></Fold>}
          {MONEY.includes(s) && <StoredFiles kind="completion" id={j._id} title="Completion photos" hideEmpty />}
        </>
      ),
    },
    {
      id: "tracking",
      label: "Tracking",
      icon: Route,
      render: () => (
        <>
          {stopped && <p className="ef-note" data-tone="danger" role="status">{t("Nobody could take this request yet. You can search again or cancel it.")}</p>}
          {(rejected || failed(j) || HELP[s]) && (
            <p className="ef-note" data-tone={failed(j) ? "danger" : "info"} role="status">
              {t(rejected ? "You did not approve the last quotation. A new one can be sent." : failed(j) ? "We are sorry. No professional was available for this visit. Choose another time below." : HELP[s])}
            </p>
          )}
          {j.otp && s === "Quotation approved" &&
            (expired ? (
              <button type="button" className="ef-btn ef-btn-secondary" onClick={() => act("Renew OTP")}>{t("Get a new code")}</button>
            ) : (
              <div className="ef-otp"><span>{t("Give this code to your professional to start the repair")}</span><b>{j.otp}</b></div>
            ))}
          <Progress j={j} d={d} />
          {!searching && <Professional j={j} />}
          {map && (
            <MapView
              height={260}
              center={j.location.coordinates}
              centerLabel="Service"
              points={journey.position ? [{ id: "worker", location: journey.position, color: MARKER.travelling, title: "Professional", subtitle: person(j) || "" }] : []}
              {...(journey.position || s === "On the way" ? journey.props : {})}
              label="Booking tracking and route map"
            />
          )}
          <Fold title="Need help with this booking?">
            <form
              className="ef-inline-form"
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                send("action/" + j._id, { action: "Dispute", text: form.elements.detail.value }, () => form.reset());
              }}
            >
              <input name="detail" required maxLength={500} aria-label={t("Describe the issue")} placeholder={t("Describe the issue")} />
              <button className="ef-btn ef-btn-secondary">{t("Report an issue")}</button>
            </form>
            <button type="button" className="ef-link mt-2" onClick={() => (onClose(), nav("/customer/Disputes"))}>{t("See my reported issues and refunds")}</button>
          </Fold>
        </>
      ),
    },
    {
      id: "payment",
      label: "Payment",
      icon: Wallet,
      render: () => (
        <>
          {j.supplement && s === "Supplement pending" && (
            <div className="ef-ask-box">
              <b>{t("Your professional found extra work")}</b>
              <p>{j.supplement.reason}</p>
              <p>{t("Extra cost")}: <b>{inr(j.supplement.amount)}</b>. {t("New total")}: <b>{inr(j.total + j.supplement.amount)}</b></p>
              <div className="ef-btn-row">
                <button type="button" className="ef-btn ef-btn-primary" onClick={() => act("Approve supplement")}>{t("Approve extra work")}</button>
                <button type="button" className="ef-btn ef-btn-danger-outline" onClick={() => act("Reject supplement")}>{t("Do not approve")}</button>
              </div>
            </div>
          )}
          <dl className="ef-bill">
            <div><dt>{t("Inspection fee")}</dt><dd>{inr(j.fee)}</dd></div>
            {prices.map(([k, v]) => <div key={k}><dt>{t(k[0].toUpperCase() + k.slice(1))}</dt><dd>{inr(v)}</dd></div>)}
            {j.total != null && <div data-total><dt>{t("Total")}</dt><dd>{inr(j.total)}</dd></div>}
          </dl>
          {j.total == null && s !== "Cancelled" && <p className="ef-muted">{t("The inspection fee covers the visit only. The professional then sends a quotation, and the repair starts after you approve it.")}</p>}
          {j.inspectionNotes && <p><b>{t("Inspection notes")}:</b> {j.inspectionNotes}</p>}
          {!!j.materialItems?.length && (
            <Fold title="Materials used">
              <DataTable
                caption="Materials"
                rows={j.materialItems.map((m, i) => ({ ...m, _id: String(i) }))}
                columns={[
                  { key: "name", label: "Material" },
                  { key: "qty", label: "Quantity", align: "right" },
                  { key: "lineTotal", label: "Line total", align: "right", render: (m) => inr(m.lineTotal) },
                ]}
              />
            </Fold>
          )}
          {s === "Quotation pending" && (
            <div className="ef-btn-row">
              <button type="button" className="ef-btn ef-btn-primary" onClick={() => act("Quotation approved")}>{t("Approve quotation")}</button>
              <button type="button" className="ef-btn ef-btn-danger-outline" onClick={() => act("Inspection")}>{t("Reject quotation")}</button>
            </div>
          )}
          {["Awaiting payment", "Cash received", "Paid", "Completed"].includes(s) && (
            <div className="ef-pay">
              <ReceiptText size={18} aria-hidden="true" />
              <span>{t(j.paymentStatus === "Paid" ? "Paid in cash" : s === "Cash received" ? "The professional has received your cash. Please confirm that you paid." : "Pay the professional in cash.")}</span>
              {s === "Cash received" && <button type="button" className="ef-btn ef-btn-primary" onClick={() => act("Paid")}>{t("Confirm payment")}</button>}
              {s === "Completed" && <a className="ef-btn ef-btn-secondary" href={apiUrl("/invoice/") + j._id}><Download size={15} aria-hidden="true" /> {t("Download invoice")}</a>}
            </div>
          )}
          {s === "Completed" &&
            (j.review ? (
              <div className="ef-my-review">
                <b>{t("Your rating")}</b> <Stars value={j.review} size={18} />
                {review?.text && <p>{review.text}</p>}
              </div>
            ) : (
              <button type="button" className="ef-btn ef-btn-primary ef-rate-open" onClick={() => ask("rate")}><Star size={16} aria-hidden="true" /> {t("Rate Your Professional")}</button>
            ))}
          {quotes.length > 1 && (
            <Fold title="Earlier quotations">
              <ul className="ef-list">
                {quotes.map((q, i) => (
                  <li key={q._id} className="ef-list-item">
                    <div className="ef-cell-main"><b>{inr(q.total)}</b><span>{when(q.at)}</span></div>
                    <Status value={q.decision || "Pending"} />
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </>
      ),
    },
  ];
  const cancels = CANCELLABLE.includes(s);
  const moves = movable(j);
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="booking"
        footer={
          (cancels || moves || stopped) && (
            <>
              {cancels && <button type="button" className="ef-btn ef-btn-danger-outline ef-booking-cancel" onClick={() => ask("cancel")}>{t("Cancel booking")}</button>}
              {moves && <button type="button" className="ef-btn ef-btn-primary" onClick={() => ask("move")}>{t("Change visit time")}</button>}
              {stopped && <button type="button" className="ef-btn ef-btn-primary" onClick={() => send("action/" + j._id, { action: "Retry" })}><RotateCw size={15} aria-hidden="true" /> {t("Search again")}</button>}
            </>
          )
        }
        label={t("Booking") + " " + shortRef(j._id)}
        header={
          <div className="ef-booking-head">
            {imageOf(j) ? <CatalogImage id={imageOf(j)} /> : <span className="ef-detail-icon" aria-hidden="true"><Wrench size={20} /></span>}
            <div className="min-w-0">
              <h2>{title(j)}</h2>
              <p><Status value={label} label={t(label)} tone={tone} /> <span>{t("Booking ID")}: {shortRef(j._id)}</span> <span><MapPin size={13} aria-hidden="true" /> {titled(j.area || "")}</span></p>
            </div>
          </div>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={setTab} label={t("Booking sections")} />
      </Dialog>
      <Confirm
        open={asking === "cancel"}
        onClose={() => ask("")}
        title={t("Cancel this booking?")}
        message={t("The visit will not take place. You can book again at any time.")}
        confirmLabel={t("Yes, cancel booking")}
        onConfirm={() => call(send, "job/" + j._id, { action: "Cancelled" })}
      />
      {asking === "move" && (
        <Dialog open onClose={() => ask("")} size="sm" title={t("Change visit time")}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const at = Date.parse(e.currentTarget.elements.when.value + "+05:30") / 1000;
              if (await act("Reschedule", { scheduled: Math.floor(at) })) ask("");
            }}
          >
            <label className="ef-label">
              {t("Preferred date and time (IST)")}
              <input type="datetime-local" name="when" required min={new Date((d.time + 6.5 * 3600) * 1000).toISOString().slice(0, 16)} />
            </label>
            <button className="ef-btn ef-btn-primary">{t("Save new time")}</button>
          </form>
        </Dialog>
      )}
      {asking === "rate" && <RateDialog j={j} onClose={() => ask("")} />}
    </>
  );
}
