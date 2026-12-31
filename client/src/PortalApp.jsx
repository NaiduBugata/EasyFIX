import { apiUrl } from "./services/server";
import Availability from "./components/Availability";
import i18n from "i18next";
import WorkerOverview, { greetName } from "./components/WorkerOverview";
import OfferPopup from "./components/OfferPopup";
import { RatePrompt } from "./components/Rating";
import { PasswordForm } from "./components/Workspace";
import { StoredFiles as Files, WorkerDocuments, workerDocuments } from "./components/admin/Documents";
import { ActivityTimeline, workerActivity } from "./components/admin/AdminWorkers";
import { inStage, settlementState } from "./components/admin/groups";
import Workspace, { Timeline } from "./components/Workspace";
import PasswordInput from "./components/PasswordInput";
import EditApplication from "./components/EditApplication";
import { jobTitle, qualifies } from "./components/catalogPrice";
import MapView from "./components/MapView";
import { MARKER } from "./components/maps/mapConfig";
import { JOURNEY, bookingRoute } from "./components/maps/useRoute";
import Alerts from "./components/Alerts";
import Boundary, { Problem } from "./components/Boundary";
import { AppLoading, PageLoading } from "./components/Loading";
import WorkerEarnings from "./components/WorkerEarnings";
import WorkerJobs from "./components/worker/WorkerJobs";
import WorkerProfile from "./components/worker/WorkerProfile";
import WorkerHelp from "./components/worker/WorkerHelp";
import { AvailabilityCall, availabilityCalls } from "./components/worker/Offers";
import { nameOf } from "./components/navigation/pages";
import { NotificationCenter } from "./components/Notifications";
import { alertsOn } from "./components/NotificationSettings";
import { AdminDashboard } from "./components/admin/AdminShell";
import { AdminSidebar, PortalSidebar, useAdminSidebar } from "./components/navigation/Sidebar";
import { AdminHeader, PortalHeader } from "./components/navigation/PortalHeader";
import { JobStages, PortalBookingDialog, nextStep, STEP_LABELS } from "./components/PortalViews";
import { DataTable, Empty, Fields, PageHeader, Ref, Section, Status, Tabs, when } from "./components/admin/ui";
import { Map, Shield } from "lucide-react";
import React, { Suspense, useEffect, useRef, useState } from "react";
import { lazyPage } from "./services/lazyPage";
import { Navigate, Routes, Route, useNavigate, useParams, useLocation, useNavigationType } from "react-router-dom";
import { isLocked, simpleStatus } from "./components/admin/Verification";
import { countWorkers } from "./components/admin/WorkerFilters";
import { AgentOverview, AgentProfile, AgentWorkers } from "./components/admin/AgentPortal";
import AgentApplications from "./components/admin/AgentApplications";
import { agentTasks } from "./components/admin/AgentTasks";
import { useQuery } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { Settings, History } from "lucide-react";
import { pagesOf } from "./portals/admin/navigation";
import { readState, slugOf } from "./services/portal";
import worker from "./portals/worker";
import customer from "./portals/customer";
import agent from "./portals/agent";
import { Button as B } from "./components/ui/button";
import { api, setAuthFailureHandler } from "./services/api";
import { brand, client, fail, homePath, icon, loginPath, refresh, returnPath, send, update } from "./services/app";
import AuthPage, { AuthFrame, AuthHead } from "./components/auth/AuthPage";
import WorkerRegister from "./components/auth/WorkerRegister";
import { SESSION } from "./services/session";
import { useLive } from "./hooks/live";
import { polling } from "./services/server";
import { useUI } from "./stores/ui";
import { usePreferencesSync } from "./stores/preferences";
import PageTransition from "./components/PageTransition";
import CustomerProfile from "./components/CustomerProfile";
import CustomerFrame from "./components/site/CustomerFrame";
import { Copyright } from "./components/site/parts";
import CustomerBookings from "./components/CustomerBookings";
import PhoneNumberInput from "./components/PhoneNumberInput";
import { PHONE_ERROR, isPhone } from "./services/phone";

const adminPages = () => import("./components/admin/AdminPages");
const AdminPage = lazyPage(adminPages);

function Mobile({ phone, defaultOpen = false }) {
  const { t } = useTranslation();
  const [message,set]=useState("");
  const purpose=phone?"verify":"recover";
  return <details open={defaultOpen || undefined}><summary>{phone?t("Verify mobile number"):t("Forgot password?")}</summary>
    <form onSubmit={async e=>{
      e.preventDefault();
      const data=Object.fromEntries(new FormData(e.currentTarget));
      const action=e.nativeEvent.submitter.value;
      if(!isPhone(data.phone))return set(PHONE_ERROR);
      try{
        await api.post("/mobile/"+action,{...data,purpose});
        set(action==="request"?"If eligible, your code expires in five minutes.":phone?"Mobile verified":"Password updated. Sign in again.");
      }catch(err){set(err.response?.status===503?"SMS provider unavailable.":err.response?.status===429?"Try again later.":"Check your number, code and password.")}
    }}>
      <PhoneNumberInput name="phone" defaultValue={phone} readOnly={!!phone} aria-label={t("Mobile number")} required/>
      <button value="request" formNoValidate>{t("Request code")}</button>
      <input name="code" required placeholder={t("6-digit code")} pattern="[0-9]{6}" autoComplete="one-time-code"/>
      {!phone&&<PasswordInput name="password" required minLength="12" placeholder="New password (12+ characters)"/>}
      <B value="confirm">{t("Confirm code")}</B><p role="status">{t(message)}</p>
    </form>
  </details>
}
const VerifyMobile = (props) => <Mobile {...props} defaultOpen />;
// Scheduled bookings waiting for their service time (not yet active work).
const ist = (ts) => (ts ? new Date(ts * 1000).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) + " IST" : "—");
function WorkerPhoto({ docId, name }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!docId) return;
    let url = "";
    api.get("/attachment/" + docId, { responseType: "blob" })
      .then((blob) => {
        url = URL.createObjectURL(blob);
        setSrc(url);
      })
      .catch(() => {});
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [docId]);
  if (!src) return null;
  return <img alt={name || "Assigned worker"} src={src} className="w-12 h-12 rounded-full object-cover border" />;
}

function ScheduledDetails({ j, role, act }) {
  const { t } = useTranslation();
  const s = j.status;
  const sc = j.sched || {};
  const av = j.availability || {};
  const [cancelling, setCancelling] = useState(false);
  const staff = role === "admin" || role === "agent";
  return (
    <section className="space-y-2 text-sm" aria-label={t("Scheduled booking")}>
      <p><strong>{t("Scheduled for")}{" "}{ist(j.scheduled)}</strong></p>
      {role === "customer" && s === "Awaiting Worker" && (
        <p role="status">{t("We have received your scheduled service request. We are currently finding an available service professional and will notify you as soon as your booking is confirmed.")}</p>
      )}
      {role === "customer" && s === "Finding Replacement" && (
        <p role="status">{t("Your assigned service professional is unavailable. We are arranging a replacement for your scheduled service.")}</p>
      )}
      {role === "customer" && s === "Unassigned" && sc.failed && (
        <p role="alert">{t("We sincerely apologize. We were unable to find an available service professional for your scheduled booking. Please reschedule your service or try again later.")}</p>
      )}
      {(role === "customer" || role === "worker") && s === "Confirmed" && (
        <p>{t("Availability:")}{" "}{av.state === "confirmed" ? t("Confirmed by the professional") : av.state === "requested" ? "Waiting for the professional to confirm" : "Reminder one hour before the service"}</p>
      )}
      {role === "worker" && s === "Confirmed" && (
        <div className="space-y-2">
          {["pending", "requested"].includes(av.state) && (
            <B onClick={() => act("Confirm availability")}>{t("Confirm Availability")}</B>
          )}
          {!cancelling ? (
            <button type="button" className="text-red-700 ml-2" onClick={() => setCancelling(true)}>{t("Cancel booking")}</button>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                act("Worker cancel", { text: e.currentTarget.elements.reason.value });
              }}
            >
              <input name="reason" required minLength={4} maxLength={500} placeholder={t("Cancellation reason")} aria-label={t("Cancellation reason")} />
              <label className="flex items-center gap-2">
                <input type="checkbox" required className="w-auto" aria-label={t("Confirm cancellation")} />
                {t("I understand this cancels my assignment and is kept in my work record.")}
              </label>
              <B>{t("Confirm cancellation")}</B>
              <button type="button" className="ml-2" onClick={() => setCancelling(false)}>{t("Keep booking")}</button>
            </form>
          )}
        </div>
      )}
      {staff && (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
          <dt>{t("Status")}</dt><dd>{s}</dd>
          <dt>{t("Dispatch rounds")}</dt><dd>{j.dispatchAttempts ?? sc.rounds ?? 0}{" "}{t("of 5")}</dd>
          <dt>{t("Next retry")}</dt><dd>{sc.open ? i18n.t("Round open until") + " " + ist(sc.roundEndsAt) : sc.nextAt && j.due ? ist(sc.nextAt) : "—"}</dd>
          <dt>{t("Assigned professional")}</dt><dd>{j.workerName || "—"}</dd>
          <dt>{t("Availability")}</dt><dd>{av.state ? av.state + (av.confirmedAt ? ", " + ist(av.confirmedAt) : "") : "—"}</dd>
          <dt>{t("Replacement")}</dt><dd>{sc.mode === "replacement" ? `${j.replacementAttempts ?? sc.replacementRounds ?? 0} round(s)` + (s === "Confirmed" ? ", replacement assigned" : "") : "—"}</dd>
          {j.lastCancellation && <><dt>{t("Cancellation reason")}</dt><dd>{j.lastCancellation.reason}</dd></>}
          {j.failureReason && <><dt>{t("Failure reason")}</dt><dd>{j.failureReason}</dd></>}
        </dl>
      )}
      {staff && !!(j.assignmentHistory || []).length && (
        <details>
          <summary>{t("Assignment history")}</summary>
          <ul>
            {j.assignmentHistory.map((h, i) => (
              <li key={i}>{ist(h.at)}: {h.workerName || h.worker}, {h.event}{h.reason ? ". " + h.reason : ""}</li>
            ))}
          </ul>
        </details>
      )}
      {role === "admin" && ["Confirmed", "On the way"].includes(s) && j.scheduled < Math.floor(Date.now() / 1000) && (
        <form onSubmit={(e) => { e.preventDefault(); act("No-show", { text: e.currentTarget.elements.reason.value }); }}>
          <input name="reason" required placeholder={t("No-show details")} /><B>{t("Confirm no-show")}</B>
        </form>
      )}
    </section>
  );
}
function Job({ j, role }) {
  const overview = client.getQueryData(["state"]);
  const { t } = useTranslation();
  const { register: r, handleSubmit } = useForm();
  const [navigate, setNavigate] = useState(0);
  const s = j.status;
  const latestQuote = (overview.quotes || []).filter((x) => x.job === j._id).at(-1);
  const next = nextStep(j, role);
  const act = (action, data = {}) => send("job/" + j._id, { ...data, action });
  const bookingMoment = new Date(
    (j.kind === "scheduled" ? j.scheduled : s === "Scheduled" ? j.due : j.created) * 1000,
  ).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  const contact = j.contact && (() => {
        const own = bookingRoute(j, role, role === "worker" ? overview.workers?.[0] : null).props.routeOwn;
        return (
          <div className="flex items-center gap-3 flex-wrap pt-1">
            {role === "customer" && j.contact.photoDocId && <WorkerPhoto docId={j.contact.photoDocId} name={j.contact.name} />}
            <p className="text-sm">
              <a className="ef-link" href={"tel:" + j.contact.phone}>
                {role === "customer" ? `${t("Call Worker")}: ` : ""}{j.contact.name}, {j.contact.phone} {j.contact.profession && j.contact.profession}
              </a>{" "}
            </p>
            {own && (
              <button
                type="button"
                className="ef-btn ef-btn-secondary ef-btn-sm"
                onClick={(e) => {
                  setNavigate((n) => n + 1);
                  e.currentTarget.closest("article, section, div.ef-card, .ef-dialog")?.querySelector(".ef-map-stage")?.scrollIntoView({ behavior: "smooth", block: "center" });
                }}
              >
                {t("Get Directions")}
              </button>
            )}
          </div>
        );
      })();
  const action = next && (
        <form className="space-y-3" key={next} onSubmit={handleSubmit((a) => {
          const payload = { ...a };
          if (next === "Quotation pending") {
            const rows = [...document.querySelectorAll(`[data-mat-job="${j._id}"]`)].map((row) => ({
              name: row.querySelector("[data-mat-name]").value.trim(),
              qty: Number(row.querySelector("[data-mat-qty]").value || 0),
              unitPrice: Number(row.querySelector("[data-mat-price]").value || 0),
            })).filter((m) => m.name && m.qty > 0);
            if (rows.length) payload.materialItems = rows;
          }
          act(next, payload);
        })}>
          {next === "OTP verified" && (
            <input required placeholder={t("Customer OTP")} {...r("otp")} />
          )}
          {next === "Quotation pending" && (
            <>
              <div className="ef-form-grid">
                {["labour", "materials", "tax", "additional"].map((k) => (
                  <label className="ef-label" key={k}>
                    {k}
                    <input
                      type="number"
                      min="0"
                      defaultValue="0"
                      {...r("items." + k)}
                    />
                  </label>
                ))}
              </div>
              <details>
                <summary>{t("Itemized materials & inspection notes")}</summary>
                <div id={"mats-" + j._id} className="space-y-2 mt-2">
                  {[0, 1, 2].map((idx) => (
                    <div key={idx} data-mat-job={j._id} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <input data-mat-name placeholder={`Material ${idx + 1} name`} />
                      <input data-mat-qty type="number" min="0" step="0.5" placeholder={t("Qty")} />
                      <input data-mat-price type="number" min="0" placeholder={t("Unit price ₹")} />
                    </div>
                  ))}
                </div>
                <textarea className="mt-2" placeholder={t("Inspection notes")} {...r("notes")} />
              </details>
            </>
          )}
          {next === "Completed" ? <label className="ef-label">{t("Slide to complete")}
            <input type="range" aria-label={t("Slide to complete")} defaultValue="0" min="0" max="100"
              onChange={e=>{if(e.target.value==="100"){e.target.value="0";act(next)}}}/>
          </label> : <div className="ef-btn-row">
            <B>
              {{
                "Quotation approved": "Approve quote",
                Paid: "Confirm cash paid",
                "Cash received": "Confirm cash received",
                "Quotation pending": "Send quotation",
                Completed: "Confirm completion",
              }[next] || t((role === "worker" && STEP_LABELS[next]) || next)}
            </B>
            {s === "Quotation pending" && (
              <button type="button" className="ef-btn ef-btn-danger ef-btn-sm" onClick={() => act("Inspection")}>
                {t("Reject quote")}
              </button>
            )}
          </div>}
        </form>
      );
  return (
    <article className="ef-panel space-y-4">
      <div className="flex justify-between items-start gap-3 flex-wrap">
        <div className="space-y-1 min-w-0">
          <h2>
            {jobTitle(j)}, {j.area}
          </h2>
          <div className="ef-sub">
            <Ref id={j._id} named />
            <span>{bookingMoment} IST</span>
            <span>{j.scheduled ? t("Scheduled") : t("Immediate")}</span>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {j.disputed && <Status value="Disputed" tone="danger" label={t("Disputed")} />}
          {s === "Inspection" && latestQuote?.decision === "Rejected" && (
            <Status value="Quotation rejected" tone="warning" label={t("Quotation rejected")} />
          )}
          <Status value={s} label={s === "In progress" ? t("Work in Progress") : undefined} />
        </div>
      </div>

      {role === "worker" && (
        <>
          <JobStages j={j} />
          {(contact || action) && <div className="job-now">{contact}{action}</div>}
        </>
      )}
      <Fields
        columns={2}
        items={[
          ["Category & problem", [j.subcategory, j.problem].filter(Boolean).join(", ") || "—"],
          ["Description", j.text || "—"],
          ["Address", [j.houseNo, j.street, j.address].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "—"],
          j.landmark ? ["Landmark", j.landmark] : null,
          j.pinCode ? ["PIN code", j.pinCode] : null,
          j.instructions ? ["Customer instructions", j.instructions] : null,
        ]}
      />

      {j.kind === "scheduled" && <ScheduledDetails j={j} role={role} act={act} />}
      {role==="admin" && ["Unassigned","Searching","Acknowledgement required"].includes(s) &&
        <form className="ef-inline-form" onSubmit={e=>{e.preventDefault();act("Manual offer",{text:e.currentTarget.elements.worker.value})}}>
          <select name="worker" required><option value="">{t("Select available professional")}</option>
            {overview.workers.filter(w=>w.state==="online"&&!j.excluded?.includes(w._id)&&(w.areas||[w.area]).includes(j.area)&&qualifies(w, j)).map(w=><option key={w._id} value={w._id}>{w.name}</option>)}
          </select><B>{t("Send direct offer")}</B>
        </form>}
      {role==="admin" && ["Requested","Scheduled","Unassigned","Searching","Acknowledgement required","Assigned","Awaiting Worker","Confirmed","Finding Replacement"].includes(s) &&
        <form className="ef-inline-form" onSubmit={e=>{e.preventDefault();act("Cancelled",{text:e.currentTarget.elements.reason.value})}}>
          <input required name="reason" placeholder={t("Cancellation reason")}/><B>{t("Cancel booking")}</B>
        </form>}
      {role==="customer" && (s==="Scheduled" || (j.kind==="scheduled" && (["Awaiting Worker","Confirmed","Finding Replacement"].includes(s) || (s==="Unassigned" && j.sched?.failed)))) && <form className="ef-inline-form" onSubmit={e=>{
        e.preventDefault()
        act("Reschedule",{scheduled:Math.floor(Date.parse(e.currentTarget.elements.when.value)/1000)})
      }}>
        <label className="ef-label">{t("New local time")}<input type="datetime-local" name="when" required/></label>
        <B>{t("Reschedule")}</B>
      </form>}
      {role==="worker" && s==="In progress" && <details><summary>{t("Additional work")}</summary>
        <form className="ef-form-grid mt-2" onSubmit={e=>{
          e.preventDefault()
          act("Supplement pending",Object.fromEntries(new FormData(e.currentTarget)))
        }}>
          <input name="text" required maxLength={500} placeholder={t("Reason for additional work")}/>
          <input name="amount" type="number" required min="1" max="1000000" placeholder={t("Extra cost in INR")}/>
          <div className="ef-form-actions ef-span"><B>{t("Request extra work")}</B></div>
        </form></details>}
      {s==="Supplement pending" && j.supplement && <section className="ef-note" data-tone="info">
        <p>{t("Additional work requested.")}{" "}{j.supplement.reason} (+INR {j.supplement.amount}{t("). Proposed total INR")}{" "}{j.total+j.supplement.amount}</p>
        {role==="customer" && <div className="ef-btn-row mt-2">{["Approve supplement","Reject supplement"].map(a=><B key={a} onClick={()=>act(a)}>{a}</B>)}</div>}
      </section>}
      {j.cancelReason && <p className="ef-note" data-tone="danger">{j.cancelReason}</p>}
      <Files kind="problem" id={j._id} title="Problem photos" write={role==="customer"&&!["Completed","Cancelled"].includes(s)}/>
      <Files kind="completion" id={j._id} title="Completion photos" write={role==="worker"&&["In progress","Awaiting payment","Paid","Completed"].includes(s)}/>
      <Timeline j={j} d={overview} send={send} />
      {j.contact && j.location && (() => {
        const selfWorker = role === "worker" ? overview.workers?.[0] : null;
        const journey = bookingRoute(j, role, selfWorker);
        const workerLivePos = journey.position;
        return (
          <MapView
            height={320}
            center={j.location.coordinates}
            centerLabel="Service"
            points={
              workerLivePos
                ? [{ id: "worker-live", self: role === "worker", location: workerLivePos, label: role === "worker" ? "Your location" : "Professional", title: role === "worker" ? "Your location" : "Professional", subtitle: role === "worker" ? "" : j.contact?.name || "", color: MARKER.travelling }]
                : []
            }
            {...journey.props}
            navigate={navigate}
            label="Booking tracking and route map"
          />
        );
      })()}
      {role !== "worker" && contact}
      {j.otp && s === "Quotation approved" && (j.otpUntil<=overview.time || j.attempts>=5 ? <B onClick={()=>act("Renew OTP")}>{t("Renew OTP")}</B> : <div className="ef-note" data-tone="info"><h2>{t("Service OTP:")}{" "}{j.otp}</h2></div>)}
      <div className="ef-sub text-sm">
        <span>{t("Visit ₹")}{j.fee}</span>
        {Object.entries(j.items || {}).map(([k, v]) => <span key={k}>{k} ₹{v}</span>)}
        {j.total ? <b>{t("Total ₹")}{j.total}</b> : null}
      </div>
      {!!j.materialItems?.length && (
        <p className="text-sm">{t("Materials:")}{" "}{j.materialItems.map((m) => `${m.name} × ${m.qty} @ ₹${m.unitPrice} = ₹${m.lineTotal}`).join("; ")}</p>
      )}
      {j.inspectionNotes && <p className="text-sm">{t("Inspection notes:")}{" "}{j.inspectionNotes}</p>}
      {role !== "worker" && action}
      {role === "customer" &&
        [
          "Requested",
          "Scheduled",
          "Assigned",
          "Searching",
          "Unassigned",
          "Acknowledgement required",
          "Awaiting Worker",
          "Confirmed",
          "Finding Replacement",
        ].includes(s) && (
          <div>
            <button type="button" className="ef-btn ef-btn-danger ef-btn-sm" onClick={() => act("Cancelled")}>
              {j.kind === "scheduled" ? t("Cancel booking") : t("Cancel service")}
            </button>
          </div>
        )}
      {s === "Completed" && (
        <div className="flex flex-wrap items-center gap-3 text-sm pt-1">
          {j.review && <span className="ef-muted">{t("Customer review:")}{" "}{j.review} ★</span>}
          <a className="ef-link" href={apiUrl("/invoice/") + j._id}>
            {t("Download invoice")}
          </a>
        </div>
      )}
    </article>
  );
}

// A worker's own submitted documents and application history.
function ApplicationRecords({ w, d }) {
  const [tab, setTab] = useState("documents");
  const docs = workerDocuments(w, d.workerDocs, d.application);
  return (
    <Tabs
      label="Application records"
      value={tab}
      onChange={setTab}
      tabs={[
        { id: "documents", label: "Documents", render: () => <WorkerDocuments w={w} docs={docs} /> },
        { id: "activity", label: "Activity History", render: () => <ActivityTimeline events={workerActivity(d, w, d.application, docs)} /> },
      ]}
    />
  );
}
// One-hour availability reminder, shown as an incoming call until the worker answers.
// The Agent's earlier pages, which are now filters of Workers and Applications. Older notifications still lead to them.
const AGENT_MOVED = { skills: ["Applications", "show", "skills"], approved: ["Workers", "show", "approved"], rejected: ["Workers", "show", "rejected"], notifications: ["Profile", "tab", "notifications"] };
// The Worker's earlier pages, which are now sections of Jobs, Earnings, My Profile and Help.
const WORKER_MOVED = {
  incoming: ["Jobs", "tab", "incoming"], bookings: ["Jobs", "tab", "active"], scheduled: ["Jobs", "tab", "scheduled"], history: ["Jobs", "tab", "history"],
  settlements: ["Earnings", "tab", "settlements"], performance: ["Profile", "tab", "ratings"], professions: ["Profile", "tab", "skills"], areas: ["Profile", "tab", "skills"], disputes: ["Help"],
};
function movedTo(role, slug = "", asked) {
  const to = { agent: AGENT_MOVED, worker: WORKER_MOVED }[role]?.[slug.toLowerCase()];
  if (!to) return "";
  const query = new URLSearchParams(asked);
  query.delete("show");
  if (to[1]) query.set(to[1], to[2]);
  return "/" + role + "/" + to[0] + (query.size ? "?" + query : "");
}
/** One page of a portal. The Customer's layout (CustomerFrame.jsx) brings its pages in itself, below its tabs. */
const PageBox = ({ plain, id, children }) => (plain ? children : <Suspense fallback={<PageLoading />}><PageTransition id={id} className="page-box">{children}</PageTransition></Suspense>);

const places = new globalThis.Map(); // Map is an icon in this file
function usePagePlace(page) {
  const { key } = useLocation();
  const kind = useNavigationType();
  const at = useRef(key);
  at.current = key;
  useEffect(() => {
    const target = (kind === "POP" && places.get(key)) || 0;
    window.scrollTo(0, target);
    let left = target ? 25 : 0;
    const stop = () => (left = 0);
    const timer = target && setInterval(() => {
      if (left-- > 0 && Math.abs(window.scrollY - target) > 2) window.scrollTo(0, target);
      else (clearInterval(timer), (left = 0));
    }, 100);
    const keep = () => left > 0 || places.set(at.current, window.scrollY);
    window.addEventListener("scroll", keep, { passive: true });
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    return () => {
      clearInterval(timer);
      window.removeEventListener("scroll", keep);
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [page]);
}

function Shell({ data: d, catalog, inside }) {
  const { role, name } = d.user;
  const own = slugOf(d.user);
  const { page: slug, portal } = useParams();
  const { t, i18n } = useTranslation();
  const pages = [...(role === "admin" ? pagesOf(d.user) : { worker, customer, agent }[role]), ...(role === "worker" ? [] : ["Profile"])];
  // An address in other letters, or one that does not exist, is put right without taking the layout away.
  const known = pages.find((p) => p.toLowerCase() === (slug || pages[0]).toLowerCase());
  const page = role === "admin" && known === undefined && slug?.toLowerCase() === "catalog" ? "Categories" : known || pages[0];
  const nav = useNavigate();
  const { search: asked, hash } = useLocation();
  // The Notifications pages became the centre behind the bell. Notifications already on a device still carry their address.
  const bell = portal === own && (slug?.toLowerCase() === "notifications" || new URLSearchParams(asked).get("tab") === "notifications");
  const moved = bell ? homePath(own) + "?notification=" + encodeURIComponent(new URLSearchParams(asked).get("open") || "all") : portal === role && !known ? movedTo(role, slug, asked) : "";
  const elsewhere = bell || portal !== own || (role === "customer" && (!slug || !known)) || (["agent", "worker"].includes(role) && slug && !known);
  useEffect(() => {
    if (role !== "worker" || elsewhere || !hash.startsWith("#booking-")) return;
    setOpenBookingId(decodeURIComponent(hash.slice(9)));
    setOpenBookingTab("overview");
    nav({ search: asked, hash: "" }, { replace: true });
  }, [hash, elsewhere]);
  useEffect(() => {
    if (elsewhere) nav(moved ? moved + hash : homePath(own), { replace: true });
    else if (slug && slug !== page) nav(page === pages[0] && role !== "customer" ? "/" + own + asked + hash : "/" + own + "/" + page + asked + hash, { replace: true });
  }, [elsewhere, slug, page]);
  // The Admin's pages come in a file of their own, fetched as soon as the Admin is known.
  useEffect(() => {
    if (role === "admin") adminPages().catch(() => {});
  }, [role]);
  // Windows and pages of the Admin, the Agent and the Worker move and look alike; the Customer has a frame of its own.
  useEffect(() => {
    if (role === "customer") return;
    document.body.dataset.portal = own;
    return () => void delete document.body.dataset.portal;
  }, [role]);
  // A new page starts at its top; Back and Forward return to the place where it was left, once its records are there.
  // The braces matter: newer browsers return a Promise from scrollTo, which React would take for a cleanup function.
  usePagePlace(page);
  const [open, toggle] = useState(innerWidth >= 900);
  const isAdmin = role === "admin";
  const adminPage = isAdmin && (page !== "Overview" || d.user.super);
  // An Admin works in assigned locations only. Until there is one, only the own account is of use.
  const nowhere = isAdmin && !d.user.super && !d.myLocations?.length && !d.myDistricts?.length && !["Settings", "Profile"].includes(page);
  const adminSidebar = useAdminSidebar();
  const w = d.workers[0];
  const online = role === "worker" && w?.state === "online";
  const busyWorker = role === "worker" && w?.state === "busy";
  const [openBookingId, setOpenBookingId] = useState(null);
  const [openBookingTab, setOpenBookingTab] = useState("overview");
  const [resubmitExtra, setResubmitExtra] = useState(false);
  const [editingApp, setEditingApp] = useState(false);
  const [editNotice, setEditNotice] = useState("");
  const [corrReqOpen, setCorrReqOpen] = useState(false);
  // Goes online with the position of this device, or for the approved localities when it cannot be read. Returns the problem, if any.
  function locate(quiet = true) {
    return new Promise((resolve) => {
      const post = (body) => send("location", body, () => resolve(""), (msg) => (resolve(msg), quiet || update({ error: "" }))).then(() => resolve(""));
      const byLocality = () => {
        const sent = post({ state: "online", source: "locality" });
        if (w?.locationSource !== "locality") update({ notice: "GPS unavailable. You are online for your approved localities; customers will not see your live position." });
        return sent;
      };
      if (!navigator.geolocation) return byLocality();
      navigator.geolocation.getCurrentPosition(
        ({ coords: p }) => post({ lng: p.longitude, lat: p.latitude, accuracy: p.accuracy }),
        byLocality,
        { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
      );
    });
  }
  // A break lasts until the Worker resumes, or for the chosen minutes. Jobs already accepted are not touched by any of these.
  const setAvailability = (next, minutes = 0) =>
    next === "online"
      ? locate(false)
      : new Promise((resolve) => send("location", { state: next, minutes }, () => resolve(""), (msg) => (resolve(msg), update({ error: "" }))));
  // While travelling to a customer the position follows the device; at other times it is refreshed every 25 seconds.
  const travelling = role === "worker" && d.jobs.some((j) => JOURNEY.includes(j.status));
  useEffect(() => {
    if (!travelling || !navigator.geolocation) return;
    let last = null;
    let timer = null;
    const share = (p) => {
      clearTimeout(timer);
      const at = Date.now();
      const moved = last ? Math.hypot((p.latitude - last.lat) * 110540, (p.longitude - last.lng) * 111320 * Math.cos((p.latitude * Math.PI) / 180)) : Infinity;
      if (last && moved < 15 && at - last.at < 25000) return;
      // Too soon after the last one: the newest position goes out as soon as it may, even if the person has stopped by then.
      if (last && at - last.at < 10000) return void (timer = setTimeout(share, last.at + 10000 - at, p));
      last = { at, lat: p.latitude, lng: p.longitude };
      api.post("/location", { lng: p.longitude, lat: p.latitude, accuracy: p.accuracy }).then(refresh).catch(() => {});
    };
    const id = navigator.geolocation.watchPosition(
      ({ coords }) => share(coords),
      // A short loss of signal keeps the last known position; only a refusal turns position sharing off.
      (e) => e.code === 1 && api.post("/location", { state: "online", source: "locality" }).then(refresh).catch(() => {}),
      { enableHighAccuracy: true, maximumAge: 5000 },
    );
    return () => {
      clearTimeout(timer);
      navigator.geolocation.clearWatch(id);
    };
  }, [travelling]);
  useEffect(() => {
    if (travelling && navigator.geolocation) return;
    if (online || busyWorker) {
      if (d.time - (w.seen || 0) > 20) locate();
      const timer = setInterval(() => locate(), 25000);
      return () => clearInterval(timer);
    }
  }, [online, busyWorker, travelling]);
  useEffect(() => {
    document.title = t(nameOf("/" + own, page)) + " | " + brand.name;
  }, [page, t]);
  useEffect(() => {
    // Admin header search opens a booking at /admin/Bookings#booking-<id>.
    if (!isAdmin || !location.hash.startsWith("#booking-")) return;
    const row = document.getElementById(decodeURIComponent(location.hash.slice(1)));
    if (row) {
      row.scrollIntoView({ block: "center" });
      row.classList.add("ef-highlight");
      setTimeout(() => row.classList.remove("ef-highlight"), 2500);
    }
  });
  if (elsewhere) return inside ? <PageLoading /> : <AppLoading />;
  const finished = (j) => ["Cancelled", "Completed"].includes(j.status);
  const stats =
    role === "worker"
        ? [
            [t("Availability"), t(w?.state || "offline")],
            ["Incoming requests", d.offers.length],
            ["Active", d.jobs.filter((j) => !finished(j) && j.status !== "Scheduled").length],
            [t("Scheduled"), d.jobs.filter((j) => j.status === "Scheduled").length],
            [t("Completed"), d.jobs.filter((j) => j.status === "Completed").length],
            ["Cancelled services", d.jobs.filter((j) => j.status === "Cancelled").length],
            [t("Today's earnings"), "₹" + ((d.payoutSummary?.todayPaise || 0) / 100).toFixed(2)],
            [t("Total earnings"), "₹" + (((d.payoutSummary?.netPaise ?? d.jobs.reduce((a, j) => a + Math.round((j.earnings || 0) * 100), 0)) / 100).toFixed(2))],
            [t("Commission due"), "₹" + ((d.payoutSummary?.commissionDuePaise || 0) / 100).toFixed(2)],
            [t("Average rating"), w?.rating != null ? Number(w.rating).toFixed(1) : "New"],
            [t("Notifications"), d.unread],
          ]
        : [];
  if(role==="admin"){
    const settledIds=new Set((d.settlements||[]).map(x=>x._id));
    const count=stage=>d.jobs.filter(j=>inStage(j,stage)).length;
    stats.push(
      ["Total requests",d.jobs.length],
      ["Active bookings",count("Active")],
      ["Scheduled bookings",count("Scheduled")],
      ["Completed bookings",count("Completed")],
      ["Cancelled bookings",count("Cancelled")],
      ["Pending quotations",count("Pending quotations")],
      ["Pending payments",count("Pending payments")],
      ["Notifications",d.unread],
      ["Customers",d.accounts.filter(a=>a.role==="customer").length],
      ["Agents",d.accounts.filter(a=>a.role==="agent").length],
      ...[["All Workers","all"],["Pending verification","pending"],["Approved workers","approved"],["Rejected workers","rejected"],["Active workers","active"]].map(([label,id])=>[label,countWorkers(d.workers,id)]),
      ...["online","offline","busy"].map(k=>[k,d.workers.filter(w=>w.state===k).length]),
      ["Pending requests",count("Pending requests")],
      ["Assigned",count("Assigned")],["Ongoing",count("Ongoing")],
      ["Cancelled",count("Cancelled")],
      ["Revenue (INR)",(d.revenuePaise/100).toFixed(2)],
      ["Commission (INR)",(d.commissions.reduce((n,c)=>n+(c.amountPaise??Math.round(c.amount*100)),0)/100).toFixed(2)],
      ["Pending settlements",d.jobs.filter(j=>j.status==="Completed"&&settlementState(j,settledIds.has(j._id))==="Pending").length],
      ["Open disputes",d.disputes.filter(x=>x.status==="Open").length]
    );
  }
  const roleLabel = { admin: t("Administrator"), agent: t("Agent"), worker: t("Worker"), customer: t("Customer") }[role] || role;
  const selfHandledNonAdmin = !isAdmin && (
    page === "Profile" ||
    ["Scheduled", "Addresses", "Favourites", "Payments", "Disputes", "Reviews", "Jobs", "Earnings", "Help"].includes(page) ||
    (role === "agent" && page === "Bookings")
  );
  const workerStatusActions =
    role === "worker" && w
      ? w.verified && w.activated === false
        ? <B onClick={() => send("worker/activate", {})}>{t("Activate worker account")}</B>
        : w.verified
          ? null
          : (
            <Status value={simpleStatus(w, d.application)} />
          )
      : null;
  const openBooking = openBookingId && (d.jobs || []).find((j) => j._id === openBookingId);
  const openAtMap = (id) => (setOpenBookingId(id), setOpenBookingTab("location"));
  // The Customer has the marketplace's own navigation bar; the other portals have the sidebar.
  const isCustomer = role === "customer";
  const body = (
    <>
      {isCustomer ? null : isAdmin ? (
        <>
          <AdminSidebar
            page={page}
            pages={pages}
            user={d.user}
            brand={brand}
            icon={icon.href}
            sidebar={adminSidebar}
            onSignOut={() => send("logout", {}, () => location.replace(loginPath()))}
          />
          <AdminHeader page={page} pages={pages} d={d} sidebar={adminSidebar} onSignOut={() => send("logout", {}, () => location.replace(loginPath()))} />
        </>
      ) : (
        <>
          <PortalSidebar
            page={page}
            pages={pages}
            user={d.user}
            brand={brand}
            icon={icon.href}
            sidebar={adminSidebar}
            portalBase={"/" + role}
            roleLabel={roleLabel}
            navLabel={t(role + " navigation")}
            counts={role === "agent" ? { Applications: agentTasks(d).length } : role === "worker" ? { Jobs: d.offers.length + availabilityCalls(d).length } : undefined}
            onSignOut={() => send("logout", {}, () => location.replace(loginPath()))}
          />
          <PortalHeader
            page={page}
            pages={pages}
            portalBase={"/" + role}
            roleLabel={roleLabel}
            d={d}
            lead={role === "worker" && w?.verified && w.activated !== false && <Availability state={w.state} until={w.pauseUntil || 0} time={d.time} onChange={setAvailability} />}
            sidebar={adminSidebar}
            onSignOut={() => send("logout", {}, () => location.replace(loginPath()))}
          />
        </>
      )}
      <main className="ef-main">
        {!inside && <Boundary quiet><NotificationCenter d={d} /></Boundary>}
        {role === "worker" && (
          <Alerts
            on={alertsOn(d.user)}
            offers={[
              ...d.offers,
              ...availabilityCalls(d).map((j) => ({
                _id: "available:" + j._id + ":" + (j.availability.second ? 2 : 1),
                job: j._id,
                service: jobTitle(j),
                area: j.area,
              })),
            ]}
            brand={brand}
          />
        )}
        <Boundary at={page}>
        <PageBox key={page} id={page} plain={isCustomer}>
        {isCustomer && ["Bookings", "Scheduled", "History"].includes(page) ? (
          <CustomerBookings d={d} page={page} />
        ) : nowhere ? (
          <Empty title="No district is assigned to you yet">{t("The Super Admin assigns the districts you manage. This page shows them as soon as that is done.")}</Empty>
        ) : isAdmin && !adminPage ? (
          <AdminDashboard stats={stats} d={d} />
        ) : adminPage ? (
          <AdminPage page={page} d={d} send={send} refresh={refresh} catalog={catalog} Mobile={VerifyMobile} />
        ) : role === "agent" ? (
          page === "Overview" ? <AgentOverview d={d} send={send} /> : page === "Workers" ? <AgentWorkers d={d} send={send} /> : page === "Applications" ? <AgentApplications d={d} send={send} /> : <AgentProfile d={d} send={send} Mobile={VerifyMobile} />
        ) : (
          <div className={selfHandledNonAdmin ? undefined : "ef-page"}>
            {!selfHandledNonAdmin && (
              <PageHeader
                title={role === "worker" && page === "Overview" ? t("Welcome back, {{name}}", { name: greetName(d.user.name || w?.name) }) : t(page)}
                description={
                  role === "worker" && !w?.verified
                      ? t("Your documents and a site visit must be verified before you can receive service requests.")
                      : undefined
                }
                actions={workerStatusActions}
              />
            )}
            {role === "worker" && !w.verified && page === "Overview" && (
              <Section
                title={<>{t("Verification status")} <Status value={simpleStatus(w, d.application)} /></>}
                actions={
                  isLocked(w, d.application) ? null : ["Pending", "Correction"].includes(w.application) &&
                  (w.application === "Correction" ||
                    ((d.application?.documentStatus || w.documentStatus || "Pending") !== "Verified" &&
                      (d.application?.physicalStatus || w.physicalStatus || "Pending") === "Pending")) ? (
                    <B onClick={() => { setEditingApp((v) => !v); setEditNotice(""); }}>
                      {editingApp ? "Close Editor" : "Edit Application"}
                    </B>
                  ) : (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setCorrReqOpen((v) => !v)}>
                      {t("Request correction")}
                    </button>
                  )
                }
              >
                <div className="space-y-3">
                  {editNotice && <p role="status" className="ef-note" data-tone="info">{editNotice}</p>}
                  {corrReqOpen && (
                    <form className="ef-inline-form" onSubmit={(e) => {
                      e.preventDefault();
                      const val = e.currentTarget.elements.reason.value;
                      send("worker/request-correction", { reason: val }, () => {
                        setCorrReqOpen(false);
                        setEditNotice("Correction request sent to your assigned agent.");
                      });
                    }}>
                      <input name="reason" required minLength={4} placeholder={t("Explain why you need a correction after verification started")} />
                      <B>{t("Submit correction request")}</B>
                    </form>
                  )}
                  <Fields
                    columns={3}
                    items={[
                      ["Application reference", <Ref id={d.application?._id || w._id} />],
                      ["Submitted", w.submittedAt ? when(w.submittedAt) : null],
                      ["Locality", w.area + (w.city ? " (" + w.city + ")" : "")],
                      ["Address", w.address],
                      ["Service areas", (w.preferredAreas || []).join(", ")],
                      ["Assigned agent", d.application?.agentName || w.agentName || t("Awaiting Agent Allocation")],
                      ["Document Verification", <Status value={(d.application?.documentStatus || w.documentStatus || "Pending").replace(/^Pending$/, "Pending Review")} />],
                      ["Physical Site Visit", <Status value={isLocked(w, d.application) ? "Completed" : w.visit ? "Site Visit Scheduled" : "Pending"} />],
                      w.panMasked && ["PAN", w.panMasked],
                      w.aadhaarMasked && ["Aadhaar", w.aadhaarMasked],
                      w.location?.coordinates && ["Coordinates", w.location.coordinates[1] + ", " + w.location.coordinates[0]],
                      w.visit && ["Scheduled visit", when(w.visit)],
                      w.remarks && ["Latest remarks", w.remarks],
                      w.observation && ["Site observations", w.observation],
                    ]}
                  />
                  {!!w.documentChecklist?.items?.length && (
                    <div className="text-sm space-y-2">
                      <strong>{t("Document Checklist (")}{w.documentChecklist.verified}/{w.documentChecklist.total}{" "}{t("verified):")}</strong>
                    </div>
                  )}
                  <p className="ef-muted">
                    {t("Your application has three stages: Document Verification, Physical Site Visit and Final Approval.")}
                  </p>
                  {editingApp && (
                    <EditApplication
                      w={w}
                      d={d}
                      catalog={catalog}
                      send={send}
                      onCancel={() => setEditingApp(false)}
                      onSaved={(msg) => {
                        setEditingApp(false);
                        setEditNotice(msg);
                      }}
                    />
                  )}
                  {!editingApp && <ApplicationRecords w={w} d={d} />}
                </div>
              </Section>
            )}
            {role === "worker" && ["Rejected", "Correction"].includes(w.application) && !isLocked(w, d.application) && page === "Overview" && (
              <Section title="Update & resubmit application">
                <form
                  className="ef-form-grid"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const el = e.currentTarget.elements;
                    const toB64 = (f) => new Promise((res) => {
                      const reader = new FileReader();
                      reader.onload = () => res(reader.result.split(",")[1]);
                      reader.readAsDataURL(f);
                    });
                    const payload = {};
                    const docFile = el.document?.files?.[0];
                    if (docFile) {
                      if (docFile.size > 1100000) return fail(Error("Use a file below 1.1 MB"));
                      payload.document = await toB64(docFile);
                    }
                    const addrFile = el.addressProof?.files?.[0];
                    if (addrFile) {
                      if (addrFile.size > 1100000) return fail(Error("Address proof must be below 1.1 MB"));
                      payload.addressProof = await toB64(addrFile);
                    }
                    const certFile = el.certificate?.files?.[0];
                    if (certFile) {
                      if (certFile.size > 1100000) return fail(Error("Certificate must be below 1.1 MB"));
                      payload.certificate = await toB64(certFile);
                    }
                    if (el.address?.value?.trim()) payload.address = el.address.value.trim();
                    if (el.experience?.value?.trim()) payload.experience = el.experience.value.trim();
                    send("resubmit", payload);
                  }}
                >
                  <label className="ef-label">
                    {t("Updated identity document")}
                    <input type="file" name="document" accept="image/jpeg,image/png" />
                  </label>
                  <label className="ef-label">
                    {t("Residential address")}
                    <input name="address" defaultValue={w.address} placeholder={t("Residential address")} />
                  </label>
                  <label className="ef-label">
                    {t("Experience")}
                    <input name="experience" defaultValue={w.experience} placeholder={t("Experience")} />
                  </label>
                  <div className="ef-span">
                    <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => setResubmitExtra((v) => !v)}>
                      {resubmitExtra ? t("Hide extra proof uploads") : t("Attach address proof or certificate")}
                    </button>
                  </div>
                  {resubmitExtra && (
                    <>
                      <label className="ef-label">{t("Address proof")}<input type="file" name="addressProof" accept="image/jpeg,image/png" /></label>
                      <label className="ef-label">{t("Certificate")}<input type="file" name="certificate" accept="image/jpeg,image/png" /></label>
                    </>
                  )}
                  <div className="ef-form-actions ef-span">
                    <B>{t("Resubmit application")}</B>
                  </div>
                </form>
              </Section>
            )}
            {role === "worker" && w?.verified && page === "Overview" && <WorkerOverview d={d} Job={Job} send={send} onOpen={openAtMap} />}
            {!adminPage && <Workspace
              key={page==="Agents"?page+d.accounts.length:page}
              page={page}
              d={d}
              catalog={catalog}
              send={send}
              Job={Job}
            />}
            {role === "worker" && page === "Jobs" && <WorkerJobs d={d} send={send} Job={Job} onAccepted={openAtMap} />}
            {role === "worker" && page === "Help" && <WorkerHelp d={d} catalog={catalog} send={send} />}
            {page === "Profile" && (role === "worker" ? <WorkerProfile d={d} catalog={catalog} send={send} Mobile={VerifyMobile} /> : <CustomerProfile d={d} catalog={catalog} send={send} Mobile={VerifyMobile} />)}
            {!adminPage && page === "Audit" && (
              <Section title="Audit trail" count={d.audit.length}>
                <DataTable
                  caption="Audit trail"
                  rows={d.audit}
                  empty="No audit events."
                  columns={[
                    { key: "at", label: "Time", render: (x) => new Date(x.at * 1000).toLocaleString() },
                    { key: "action", label: "Action", nowrap: false, render: (x) => x.action },
                    { key: "worker", label: "Worker", render: (x) => x.worker || "—" },
                  ]}
                />
              </Section>
            )}
            {role === "worker" && page === "Earnings" && <WorkerEarnings d={d} onOpen={(id) => (setOpenBookingId(id), setOpenBookingTab("overview"))} />}
          </div>
        )}
        </PageBox>
        </Boundary>
        <section className="ef-floating-alerts">
          {page !== "Jobs" && availabilityCalls(d).map((j) => (
            <AvailabilityCall key={j._id} j={j} />
          ))}
        </section>
        {role === "worker" && <OfferPopup offers={d.offers} time={d.time} catalog={catalog} onAccepted={openAtMap} />}
        {isCustomer && !inside && <RatePrompt d={d} />}
        {openBooking && <Boundary quiet at={openBooking._id}><PortalBookingDialog key={openBooking._id} j={openBooking} d={d} role={role} initialTab={openBookingTab} onClose={() => setOpenBookingId(null)} /></Boundary>}
        {!isCustomer && <Copyright />}
      </main>
    </>
  );
  return isCustomer ? (
    <CustomerFrame page={page}>{body}</CustomerFrame>
  ) : (
    <div className="admin-portal portal" data-collapsed={adminSidebar.collapsed} data-role={role} data-slug={own} lang={i18n.language}>{body}</div>
  );
}
/** `inside` is set where the Customer's layout (Site.jsx) already has the session, the live connection and the messages. */
export default function PortalApp({ inside = false }) {
  const { error,busy,notice } = useUI();
  const { t } = useTranslation();
  useEffect(()=>{
    if(inside)return;
    setAuthFailureHandler(()=>{
      // Someone who has not signed in (for example on the registration map) has no session that could expire.
      if(!client.getQueryData(["session"])?.authenticated)return;
      client.setQueryData(["session"],{authenticated:false,needsRefresh:false});
      client.removeQueries({queryKey:["state"]});
      update({error:"Session expired. Please sign in again.",notice:""});
    });
    return ()=>setAuthFailureHandler(null);
  },[]);
  useEffect(()=>{
    if(!notice||inside)return;
    const timer=setTimeout(()=>update({notice:""}),2500);
    return ()=>clearTimeout(timer);
  },[notice]);
  const catalog = useQuery({
    queryKey: ["catalog"],
    queryFn: () => api.get("/catalog"),
    staleTime: 30000,
  });
  const { pathname, state: came } = useLocation();
  const from = came?.from;
  const session = useQuery(SESSION);
  const isAuthenticated = Boolean(session.data?.authenticated);
  const state = useQuery({
    queryKey: ["state"],
    queryFn: () => readState(api),
    enabled: isAuthenticated,
    // A testing server without permanent processes has a limited allowance: there only a worker, whose offers last seconds, asks this often.
    refetchInterval: (q) => (isAuthenticated && (q.state.data || q.state.status === "error") ? (polling && q.state.status !== "error" && q.state.data?.user.role !== "worker" ? false : 5000) : false),
    staleTime: 2000,
    refetchOnWindowFocus: (q) => (isAuthenticated && q.state.data ? "always" : false),
  });
  useEffect(()=>{
    if(state.data && state.error?.response?.status===401){
      client.setQueryData(["session"],{authenticated:false,needsRefresh:false});
      client.removeQueries({queryKey:["state"]});
    }
  },[state.error,state.data]);
  useLive(inside || state.data?.user.mustChange ? null : state.data?.user._id, refresh);
  usePreferencesSync(inside ? null : state.data?.user?._id);
  useEffect(() => {
    document.title = brand.name;
  }, []);
  return (
    <>
      {!inside&&(busy>0||notice)&&<p role="status" className="fixed top-4 right-4 z-40 bg-ink text-white p-3">{t(busy?"Saving…":notice)}</p>}
      {error && !inside && (
        <button
          role="alert"
          className="fixed top-4 right-4 z-50 bg-ink text-white p-4 rounded-lg"
          onClick={() => update({ error: "" })}
        >
          {t(error)} ×
        </button>
      )}
      {state.data?.user.mustChange ? (
        <div className="page-whole"><PageTransition id="password"><AuthFrame>
          <AuthHead icon={Shield} title="Change your temporary password" text="Choose your own password to continue." />
          <PasswordForm />
          <button type="button" className="ef-btn ef-btn-secondary w-full" onClick={() => send("logout", {}, () => location.replace(loginPath()))}>{t("Sign out")}</button>
        </AuthFrame></PageTransition></div>
      ) : (session.isError && !session.data) || (isAuthenticated && !state.data && state.isError && state.error.response?.status !== 401) || (state.data && !catalog.data && catalog.isError) ? (
        // Only when there is nothing to show yet. A later failure keeps the page, and the next request brings it up to date.
        <Problem title="EasyFIX could not be reached." text="Check your connection. This page tries again by itself." onRetry={() => (session.isError && session.refetch(), refresh())} />
      ) : session.isPending || (isAuthenticated && ((state.data && !catalog.data) || (state.isPending && !state.isError))) ? (
        inside ? <div className="site-wrap site-account"><PageLoading /></div> : <AppLoading />
      ) : !state.data ? (
        <div className="page-whole"><PageTransition id={pathname.split("/")[1]}><Routes>
          <Route
            path="/:portal?/:page?/*"
            element={<AuthPage unavailable={(catalog.isError || (isAuthenticated && state.isError && state.error.response?.status !== 401)) && <p className="ef-note" data-tone="danger" role="alert">{t("Service data unavailable.")}{" "}<button type="button" className="underline" onClick={refresh}>{t("Retry")}</button></p>} />}
          />
        </Routes></PageTransition></div>
      ) : (
        <Routes>
          {["login", "register"].map((page) => (
            <Route key={page} path={"/" + slugOf(state.data.user) + "/" + page} element={<Navigate replace to={returnPath(slugOf(state.data.user), from)} />} />
          ))}
          <Route
            path="/:portal/:page?"
            element={<Shell data={state.data} catalog={catalog.data} inside={inside} />}
          />
          <Route
            path="*"
            element={<Navigate replace to={homePath(slugOf(state.data.user))} />}
          />
        </Routes>
      )}
    </>
  );
}
