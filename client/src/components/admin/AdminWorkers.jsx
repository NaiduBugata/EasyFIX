// Admin worker directory (cards) and the worker profile window with documents, verification, allocation and history.
import { RATING_FILTERS, RatingSummary, Stars, ratingMatches } from "../Rating";
import { listed } from "../../locales";
import i18n from "i18next";
import { jobTitle } from "../catalogPrice";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { BadgeCheck, CalendarCheck, FileText, History, LayoutGrid, Lock, MapPin, ShieldCheck, Star, UserRound, Users, Wallet, Wrench } from "lucide-react";
import { api } from "../../services/api";
import OpsMap, { MARKER } from "../maps/OpsMap";
import {
  ReviewActions, WorkerDocuments, docName, docStatus, missingDocuments, useProfilePhoto, workerDocuments,
} from "./Documents";
import {
  ActionMenu, Avatar, Confirm, DataTable, Dialog, Empty, MiniStats, Fields, PageHeader, Ref, SearchBox, Section, Select, Status, Tabs, Timeline, Toolbar,
  call, inr, inrPaise, matches, shortRef, titleCase, uniq, when,
  cardOpen, toList,
} from "./ui";

import AgentWorker from "./AgentWorker";
import { useHashRecord, useRouteFilters } from "./route";
import WorkerFilterCards, { inWorkerFilter, isWorkerFilter } from "./WorkerFilters";
import { FigureNote, useFigureList } from "./FigureList";
import { FINISHED } from "./groups";
import { useNavigate } from "react-router-dom";
import { adminBase, may } from "../../services/portal";
import WorkerHeader from "./WorkerHeader";
import Verification, { LockNote, actionNote, actionTitle, isLocked, simpleStatus } from "./Verification";

export const agentLabel = (d, id, fallback) => {
  if (!id) return "Unassigned";
  const a = (d.accounts || []).find((x) => x._id === id);
  return a?.name || fallback || "Agent record not found";
};
export const appFor = (d, w) => (d.applications || []).find((a) => a.worker === w._id);
export const verificationOf = simpleStatus;
export const availability = (w) => (w.state === "online" ? "Online" : w.state === "busy" ? "Busy" : w.state === "unavailable" ? "On a break" : "Offline");
export const professions = (w) => uniq([...(w.skills || []), w.requested, ...(w.requestedAdditional || [])]);


// Real recorded events for one worker, oldest first. The same action is stored in several collections, so copies are merged.
export function workerActivity(d, w, app, docs) {
  const checks = (d.checks || []).filter((x) => x.worker === w._id);
  const allocs = (d.allocationHistory || []).filter((x) => x.worker === w._id);
  const past = app?.history || [];
  const events = [];
  const add = (at, title, note) => at && events.push({ at, title, note });
  if (!past.some((h) => /^submitted$/i.test(h.stage || ""))) add(w.submittedAt || app?.submittedAt, "Application submitted");
  past
    .filter((h) => !checks.some((c) => c.at === h.at && (c.remarks || "") === (h.remarks || "")) && !(/allocat/i.test(h.stage || "") && allocs.some((x) => x.at === h.at)))
    .forEach((h) => add(h.at, /^submitted$/i.test(h.stage || "") ? "Application submitted" : h.stage || h.status, h.remarks));
  checks.forEach((c) => add(c.at, actionTitle(c.action), actionNote(null, c.action, c.remarks)));
  allocs.forEach((h) =>
    add(h.at, i18n.t((h.method === "manual" ? "Manual" : h.method === "retained" ? "Retained" : "Automatic") + " allocation to {{name}}", { name: agentLabel(d, h.agent, h.agentName) }), [h.previousAgent && h.previousAgent !== h.agent && i18n.t("Previously") + " " + agentLabel(d, h.previousAgent), h.reason].filter(Boolean).join(". ")),
  );
  const uploads = new Map();
  docs.filter((x) => x.uploaded && !x.primary).forEach((x) => {
    const key = Math.floor(x.uploaded / 60);
    uploads.set(key, [...(uploads.get(key) || []), x]);
  });
  uploads.forEach((list) => add(Math.max(...list.map((x) => x.uploaded)), list.length > 1 ? "Documents uploaded" : "Document uploaded", list.map(docName).join(", ")));
  (d.audit || [])
    .filter((x) => x.worker === w._id && !events.some((e) => Math.abs(e.at - x.at) <= 1))
    .forEach((x) => add(x.at, x.action, ""));
  (d.serviceHistory || []).filter((x) => x.worker === w._id).forEach((x) => add(x.created, i18n.t("{{service}} booking {{id}}", { service: i18n.t(jobTitle(x)), id: shortRef(x._id) }), [x.area, x.status].filter(Boolean).join(", ")));
  return events.sort((a, b) => a.at - b.at);
}
// Approvals store the status again as the remark.
const plainNote = (note) => (typeof note === "string" ? note.replace(/: Verified \(Verified\)$/, ": Verified") : note);
export function ActivityTimeline({ events }) {
  const { t } = useTranslation();
  return <Timeline empty={t("No activity recorded")} items={events.map((e, i) => ({ key: i, title: t(titleCase(e.title), { defaultValue: t(e.title) }), time: when(e.at), note: plainNote(e.note) }))} />;
}

// The Admin reads and manages the whole record; the Agent has a window of its own for the verification.
export function WorkerDetails(props) {
  const Window = props.d.user?.role === "admin" ? WorkerWindow : AgentWorker;
  return props.w ? <Window key={props.w._id} {...props} /> : null;
}
function WorkerWindow({ w, d, send, onClose, initialTab = "overview" }) {
  const { t } = useTranslation();
  const admin = d.user?.role === "admin";
  const [tab, setTab] = useState(initialTab);
  const [only, setOnly] = useState("");
  const nav = useNavigate();
  const toBooking = may(d.user, "bookings") && { onRowClick: (x) => nav(adminBase() + "/Bookings#booking-" + encodeURIComponent(x._id)), rowLabel: (x) => i18n.t("Open booking") + " " + shortRef(x._id) };
  const past = (kind) => (setOnly(kind), setTab("history"));
  const pick = (kind) => ({ on: only === kind, onClick: () => setOnly(only === kind ? "" : kind) });
  const [decision, setDecision] = useState(null);
  const [agentTo, setAgentTo] = useState("");
  const [agentReason, setAgentReason] = useState("");
  const [navigating, setNavigating] = useState(false);
  const app = appFor(d, w);
  const account = (d.accounts || []).find((a) => a._id === w._id);
  const allDocs = workerDocuments(w, d.workerDocsByWorker?.[w._id], app);
  const docs = allDocs.filter((x) => !x.archived);
  const photo = useProfilePhoto(docs);
  const canReview = !admin && ["Pending", "Correction"].includes(w.application) && !isLocked(w, app);
  const missing = missingDocuments(w, docs);
  const verified = docs.filter((x) => docStatus(x) === "Verified").length;
  const applicable = docs.filter((x) => docStatus(x) !== "Not applicable").length + missing.length;
  const review = (doc, done) => (canReview && !doc.primary && !doc.archived && doc.kind !== "verification" ? <ReviewActions doc={doc} w={w} send={send} onDone={done} /> : null);
  const eligibleAgents = (d.accounts || []).filter((u) => u.role === "agent" && u.active && u._id !== w.agent && (d.agentAssignments || []).some((x) => x.agent === u._id && x.locality === w.area && x.active !== false));
  const workload = (id) => (d.agentWorkloads || []).find((x) => x.agent === id);
  const jobs = (d.jobs || []).filter((j) => j.worker === w._id);
  const history = (d.serviceHistory || []).filter((x) => x.worker === w._id);
  const completed = jobs.filter((j) => j.status === "Completed");
  const earnings = completed.reduce(
    (t, j) => {
      const l = j.ledger;
      if (!l) return t;
      return { gross: t.gross + l.grossPaise, comm: t.comm + l.commissionPaise, net: t.net + l.netPaise, due: t.due + (l.direction === "Worker to platform" && !(d.settlements || []).some((s) => s._id === j._id) ? l.duePaise : 0) };
    },
    { gross: 0, comm: 0, net: 0, due: 0 },
  );
  const areaReqs = (d.areaRequests || []).filter((x) => x.worker === w._id);
  const skillReqs = (d.skills || []).filter((x) => x.worker === w._id);
  const position = w.location?.coordinates || app?.location?.coordinates;
  const visitAtPoint = app?.location?.coordinates || (w.verified ? null : w.location?.coordinates);
  const visitOpen = Boolean(visitAtPoint) && !app?.closed && canReview;
  const status = simpleStatus(w, app);

  const tabs = [
    {
      id: "overview",
      label: "Overview",
      icon: LayoutGrid,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: t("Documents verified"), value: verified + " / " + applicable, tone: "steel", onClick: () => setTab("documents") },
              { label: t("Active bookings"), value: history.filter((j) => !["Completed", "Cancelled"].includes(j.status)).length, tone: "lavender", onClick: () => past("open") },
              { label: t("Completed bookings"), value: history.filter((x) => x.status === "Completed").length, tone: "sage", onClick: () => past("Completed") },
              admin ? { label: t("Net earnings"), value: inrPaise(earnings.net), onClick: () => setTab("earnings") } : { label: t("Rating"), value: w.rating != null ? Number(w.rating).toFixed(1) + "/5" : t("Not yet rated"), onClick: () => setTab("history") },
            ]}
          />
          <div className="ef-split">
            <Section title="Worker identity" icon={UserRound}>
              <Fields
                items={[
                  ["Full name", w.name],
                  (account?.username || w.username) && ["Username", account?.username || w.username],
                  ["Mobile number", w.phone ? <a className="ef-link" href={"tel:" + w.phone}>{w.phone}</a> : null],
                  ["Email address", w.email || account?.email],
                  ["PAN", w.panMasked],
                  ["Aadhaar", w.aadhaarMasked],
                ]}
              />
            </Section>
            <Section title="Application" icon={BadgeCheck}>
              <Fields
                items={[
                  ["Application reference", app ? <Ref id={app._id} /> : null],
                  ["Submitted", when(w.submittedAt || app?.submittedAt)],
                  ["Assigned agent", agentLabel(d, w.agent, w.agentName || app?.agentName)],
                  ["Allocated", w.allocatedAt || app?.allocatedAt ? when(w.allocatedAt || app?.allocatedAt) : t("Unassigned")],
                  ["Availability", <Status value={availability(w)} />],
                  account && ["Account", <Status value={account.active ? "Active" : "Suspended"} />],
                  ["Consent", t((app?.consent || w.consent)?.accepted ? "Privacy and verification consent recorded" : "Not recorded")],
                ]}
              />
            </Section>
          </div>
        </>
      ),
    },
    {
      id: "documents",
      label: "Documents",
      icon: FileText,
      render: () => (
        <>
          {isLocked(w, app) && <LockNote />}
          <WorkerDocuments w={w} docs={allDocs} actions={review} />
        </>
      ),
    },
    {
      id: "verification",
      label: "Verification",
      icon: ShieldCheck,
      render: () => (
        <Verification
          w={w}
          app={app}
          admin={admin}
          send={send}
          docs={docs}
          missing={missing}
          onDirections={visitOpen ? () => (setNavigating(true), setTab("location")) : undefined}
        />
      ),
    },
    {
      id: "location",
      label: "Location",
      icon: MapPin,
      render: () => (
        <>
          <Section title="Registered location and service areas" icon={MapPin}>
            <Fields
              columns={3}
              items={[
                ["Address", w.address],
                ["Primary locality", [w.area, w.city].filter(Boolean).join(", ")],
                ["District and state", typeof w.region === "object" && w.region ? [w.region.district, w.region.state].filter(Boolean).join(", ") : w.region],
                ["Approved service areas", uniq([w.area, ...(w.areas || [])]).join(", ")],
                ["Preferred service areas", (w.preferredAreas || app?.preferredAreas || []).join(", ")],
                ["Location sharing", w.locationSource === "locality" ? t("Locality only (GPS off)") : w.location?.coordinates && w.seen ? "GPS, " + when(w.seen) : t("No GPS position shared")],
              ]}
            />
          </Section>
          {position && (
            <Section
              title={visitOpen ? "Physical verification visit" : "Map"}
              icon={MapPin}
              description={visitOpen ? t("Reaching the location does not approve the worker. Complete the site visit under Verification.") : undefined}
              actions={
                visitOpen && !navigating && (
                  <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => setNavigating(true)}>
                    {t("Get Directions")}
                  </button>
                )
              }
            >
              <OpsMap
                height={visitOpen && navigating ? 440 : 300}
                points={[{ id: "worker", location: visitOpen ? visitAtPoint : position, color: MARKER.booking, shape: "pin", title: w.name }]}
                label={i18n.t("Map of") + " " + w.name}
                {...(visitOpen && navigating ? { route: "visit:" + w._id, routeOwn: true, navigate: 1 } : {})}
              />
            </Section>
          )}
          <Section title="Service area requests">
            {areaReqs.length ? (
              <ul className="ef-list">
                {areaReqs.map((r) => (
                  <li key={r._id} className="ef-list-item ef-review-row">
                    <div className="ef-cell-main">
                      <b>{r.areas.join(", ")}</b>
                      <span>
                        {r.reason}. {t("Requested")} {when(r.at)}
                      </span>
                    </div>
                    {r.status === "Pending" ? (
                      <div className="ef-btn-row">
                        <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => call(send, "action/" + r._id, { action: "ApproveArea" }).catch(() => {})}>
                          {t("Approve")}
                        </button>
                        <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" onClick={() => setDecision({ area: r })}>
                          {t("Reject")}
                        </button>
                      </div>
                    ) : (
                      <Status value={r.status} />
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ef-muted">{t("No service area requests.")}</p>
            )}
          </Section>
        </>
      ),
    },
    {
      id: "skills",
      label: "Skills",
      icon: Wrench,
      badge: skillReqs.filter((x) => x.status === "Pending").length,
      render: () => (
        <>
          <Section title="Profession and skills" icon={Wrench}>
            <Fields
              columns={3}
              items={[
                ["Professions", listed(professions(w))],
                ["Experience", w.experience],
                ["Qualifications", w.qualifications],
                ["Approved skills", listed(w.skills) || t("None approved yet")],
              ]}
            />
          </Section>
          <Section title="Profession requests">
            {skillReqs.length ? (
              <ul className="ef-list">
                {skillReqs.map((r) => (
                  <li key={r._id} className="ef-list-item">
                    <div className="ef-cell-main">
                      <b>{listed([r.service])}</b>
                      <span>{[r.evidence, r.remarks].filter(Boolean).join(". ")}</span>
                    </div>
                    <Status value={r.status} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="ef-muted">{t("No profession requests.")}</p>
            )}
          </Section>
        </>
      ),
    },
    admin && {
      id: "allocation",
      label: "Allocation",
      icon: Users,
      render: () => (
        <>
          <Section title="Allocation">
            <Fields
              columns={3}
              items={[
                ["Assigned agent", agentLabel(d, w.agent || app?.agent, w.agentName || app?.agentName)],
                ["Current locality", w.area],
                ["Allocated", when(w.allocatedAt || app?.allocatedAt)],
                ["Allocation reason", app?.allocationReason],
              ]}
            />
          </Section>
          {app && (
            <Section title="Eligible agents at allocation time" description="Workloads recorded when this application was allocated.">
              <DataTable
                empty="No eligible agents were recorded for this allocation."
                caption="Eligible agents at allocation"
                pageSize={5}
                rows={(app.allocationCandidates || []).map((c, i) => ({ ...c, _id: c.agent + i }))}
                columns={[
                  { key: "n", label: "Agent", render: (c) => agentLabel(d, c.agent, c.name) },
                  { key: "u", label: "Open applications then", align: "right", render: (c) => c.unresolvedCount },
                  { key: "l", label: "Previous allocation", render: (c) => (c.lastAllocatedAt ? when(c.lastAllocatedAt) : "Never") },
                ]}
              />
            </Section>
          )}
          {w.application !== "Approved" && w.application !== "Rejected" && (
            <Section title={w.agent ? "Reassign agent" : "Allocate agent"} description={i18n.t("Only active agents assigned to {{area}} are listed.", { area: w.area || i18n.t("this locality") })}>
              <form
                className="ef-form-grid"
                onSubmit={(e) => {
                  e.preventDefault();
                  call(send, "action/" + w._id, { action: w.agent ? "Reallocate" : "Allocate", text: agentTo, reason: agentReason }).then(() => (setAgentTo(""), setAgentReason("")), () => {});
                }}
              >
                <label className="ef-label">
                  <span>{t("Agent")}{" "}<span className="ef-req">*</span></span>
                  <select required value={agentTo} onChange={(e) => setAgentTo(e.target.value)}>
                    <option value="">{t("Select eligible agent")}</option>
                    {eligibleAgents.map((a) => (
                      <option key={a._id} value={a._id}>
                        {a.name}, {workload(a._id)?.unresolved ?? 0}{" "}{t("open applications")}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ef-label">
                  <span>{t("Reason")}{" "}{w.agent && <span className="ef-req">*</span>}</span>
                  <input required={Boolean(w.agent)} value={agentReason} onChange={(e) => setAgentReason(e.target.value)} placeholder={t("Allocation or reassignment reason")} />
                </label>
                <div className="ef-form-actions ef-span">
                  <button className="ef-btn ef-btn-primary" disabled={!agentTo}>
                    {w.agent ? t("Reassign agent") : t("Allocate agent")}
                  </button>
                  {!w.agent && (
                    <button type="button" className="ef-btn ef-btn-secondary" onClick={() => call(send, "action/" + w._id, { action: "RetryAllocation" }).catch(() => {})}>
                      {t("Retry automatic allocation")}
                    </button>
                  )}
                </div>
                {!eligibleAgents.length && <p className="ef-muted ef-span">{t("No other active agent covers this locality.")}</p>}
              </form>
            </Section>
          )}
        </>
      ),
    },
    {
      id: "history",
      label: "Service History",
      icon: CalendarCheck,
      badge: history.length,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Assigned or active", value: history.filter((x) => !FINISHED.includes(x.status)).length, ...pick("open") },
              { label: "Completed", value: history.filter((x) => x.status === "Completed").length, tone: "sage", ...pick("Completed") },
              { label: "Cancelled", value: history.filter((x) => x.status === "Cancelled").length, ...pick("Cancelled") },
              { label: "Rating", value: w.rating != null ? Number(w.rating).toFixed(1) + "/5" : "Not yet rated", tone: "lavender", onClick: () => document.getElementById("worker-ratings")?.scrollIntoView({ block: "center", behavior: "smooth" }) },
            ]}
          />
          <DataTable
            caption="Booking history"
            pageSize={8}
            empty="No bookings yet."
            initialSort={{ key: "created", dir: "desc" }}
            {...(admin && toBooking)}
            rows={history.filter((x) => !only || (only === "open" ? !FINISHED.includes(x.status) : x.status === only)).map((x) => ({ ...x, review: (d.reviews || []).find((r) => r._id === x._id) }))}
            columns={[
              { key: "ref", label: "Booking ID", render: (x) => <Ref id={x._id} /> },
              { key: "service", label: "Service", sort: (x) => jobTitle(x), render: (x) => jobTitle(x) },
              { key: "area", label: "Locality", render: (x) => x.area },
              { key: "created", label: "Booked", sort: (x) => x.created, render: (x) => when(x.created) },
              { key: "status", label: "Status", sort: (x) => x.status, render: (x) => <Status value={x.status} /> },
              { key: "review", label: "Customer review", nowrap: false, render: (x) => (x.review ? <><Stars value={x.review.rating} /> {x.review.text}</> : "—") },
            ]}
          />
          <Section title={t("Customer ratings")} icon={Star} id="worker-ratings">
            <RatingSummary reviews={(d.reviews || []).filter((r) => history.some((x) => x._id === r._id))} />
          </Section>
        </>
      ),
    },
    admin && {
      id: "earnings",
      label: "Earnings",
      icon: Wallet,
      render: () => (
        <>
          <MiniStats
            items={[
              { label: "Customer payments", value: inrPaise(earnings.gross), tone: "lavender", onClick: toList },
              { label: "Platform commission", value: inrPaise(earnings.comm), tone: "steel", onClick: toList },
              { label: "Worker earnings", value: inrPaise(earnings.net), tone: "sage", onClick: toList },
              { label: "Outstanding to platform", value: inrPaise(earnings.due), onClick: toList },
            ]}
          />
          <DataTable
            caption="Completed services"
            {...(admin && toBooking)}
            pageSize={8}
            empty="No completed services with a ledger yet."
            rows={completed}
            columns={[
              { key: "ref", label: "Booking ID", render: (j) => <Ref id={j._id} /> },
              { key: "service", label: "Service", render: (j) => jobTitle(j) },
              { key: "gross", label: "Customer payment", align: "right", render: (j) => (j.ledger ? inrPaise(j.ledger.grossPaise) : inr(j.total)) },
              { key: "comm", label: "Commission", align: "right", render: (j) => (j.ledger ? inrPaise(j.ledger.commissionPaise) : "—") },
              { key: "net", label: "Earnings", align: "right", render: (j) => (j.ledger ? inrPaise(j.ledger.netPaise) : "—") },
              {
                key: "settle",
                label: "Settlement",
                render: (j) => {
                  const s = (d.settlements || []).find((x) => x._id === j._id);
                  return s ? <Status value="Settled" /> : j.ledger?.duePaise ? <Status value="Pending settlement" tone="warning" /> : <Status value="Nothing due" tone="neutral" />;
                },
              },
            ]}
          />
        </>
      ),
    },
    {
      id: "activity",
      label: "Activity History",
      icon: History,
      render: () => (
        <Section title="Activity history" icon={History}>
          <ActivityTimeline events={workerActivity(d, w, app, allDocs)} />
        </Section>
      ),
    },
  ].filter(Boolean);
  const ask = typeof decision === "string" ? decision : null;
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="xl"
        label={i18n.t("Worker profile:") + " " + w.name}
        header={
          <WorkerHeader w={w} photo={photo} status={status} skills={professions(w)}>
            {isLocked(w, app) && <Lock size={15} className="ef-lock-icon" role="img" aria-label={t("Verification records are locked")} />}
          </WorkerHeader>
        }
        footer={
          <>
            <div className="ef-foot-sep">
              {admin && account && (
                <button type="button" className={account.active ? "ef-btn ef-btn-danger-outline" : "ef-btn ef-btn-secondary"} onClick={() => setDecision(account.active ? "Suspend" : "Reactivate")}>
                  {account.active ? t("Suspend account") : t("Reactivate account")}
                </button>
              )}
              {!admin && (
                <button type="button" className="ef-btn ef-btn-secondary" onClick={() => setDecision("Escalate")}>
                  {t("Report to administrator")}
                </button>
              )}
            </div>
            <button type="button" className={"ef-btn " + (admin ? "ef-btn-primary" : "ef-btn-secondary")} onClick={onClose}>
              {t("Done")}
            </button>
          </>
        }
      >
        <Tabs tabs={tabs} value={tab} onChange={(id) => (setTab(id), setOnly(""))} label="Worker profile sections" />
      </Dialog>
      <Confirm
        open={["Suspend", "Reactivate"].includes(ask)}
        onClose={() => setDecision(null)}
        title={ask === "Suspend" ? "Suspend this account?" : "Reactivate this account?"}
        message={ask === "Suspend" ? "The worker is signed out and receives no new jobs until reactivated." : "The worker can sign in and receive jobs again."}
        tone={ask === "Suspend" ? "danger" : "primary"}
        confirmLabel={ask === "Suspend" ? "Suspend" : "Reactivate"}
        onConfirm={() => call(send, "action/" + w._id, { action: ask })}
      />
      <Confirm
        open={ask === "Escalate" || Boolean(decision?.area)}
        onClose={() => setDecision(null)}
        title={t(ask === "Escalate" ? "Report to administrator" : "Reject this area request?")}
        message={ask === "Escalate" ? t("Describe the concern about this worker's conduct.") : decision?.area?.areas.join(", ")}
        tone={ask === "Escalate" ? "primary" : "danger"}
        reason
        reasonLabel={t("Reason")}
        confirmLabel={t(ask === "Escalate" ? "Send report" : "Reject")}
        onConfirm={(text) => (ask === "Escalate" ? call(send, "action/" + w._id, { action: "Escalate", text }) : call(send, "action/" + decision.area._id, { action: "RejectArea", text }))}
      />
    </>
  );
}

export default function AdminWorkers({ d, send }) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const blank = { show: "", profession: "", area: "", verification: "", availability: "", account: "", agent: "", rating: "", sort: "" };
  const [f, setF] = useRouteFilters(blank);
  const show = isWorkerFilter(f.show) ? f.show : "all";
  const suspended = (w) => (d.accounts || []).some((a) => a._id === w._id && a.active === false);
  const [openId, setOpen] = useHashRecord("worker");
  const list = useFigureList(d.workers);
  const workers = d.workers || [];
  const rows = useMemo(
    () =>
      workers
        .map((w) => ({ w, app: appFor(d, w) }))
        .filter(
          ({ w, app }) =>
            list.has(w._id) &&
            inWorkerFilter(w, show) &&
            (!f.profession || professions(w).includes(f.profession)) &&
            (!f.area || w.area === f.area) &&
            (!f.verification || verificationOf(w, app) === f.verification) &&
            (!f.availability || availability(w) === f.availability) &&
            (!f.account || (suspended(w) ? "Suspended" : "Active") === f.account) &&
            (!f.agent || (f.agent === "__none__" ? !w.agent : w.agent === f.agent)) &&
            ratingMatches(w, f.rating) &&
            matches(q, w.name, w.phone, w.username, w.area, professions(w).join(" ")),
        )
        .sort((a, b) => (f.sort === "high" ? (b.w.rating ?? -1) - (a.w.rating ?? -1) : f.sort === "low" ? (a.w.rating ?? 9) - (b.w.rating ?? 9) : 0)),
    [workers, f, q, d.applications, d.accounts, list.of, list.ids],
  );
  const [page, setPage] = useState(0);
  useEffect(() => {
    setPage(0);
  }, [q, f]);
  const per = 24;
  const open = openId && workers.find((w) => w._id === openId);
  const agents = (d.accounts || []).filter((a) => a.role === "agent");
  return (
    <>
      <PageHeader title="Workers" count={workers.length} description="Registered service professionals, their verification and availability." />
      <WorkerFilterCards workers={workers} value={show} onChange={(id) => setF({ ...f, show: id === "all" ? "" : id, verification: "" })} allNote="Registered workers" />
      <Toolbar onReset={() => (setQ(""), setF(blank))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
        <SearchBox value={q} onChange={setQ} label="Search workers" placeholder="Search name, phone or username" />
        <Select label="Profession" all="All professions" value={f.profession} onChange={(v) => setF({ ...f, profession: v })} options={uniq(workers.flatMap(professions))} />
        <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq(workers.map((w) => w.area))} />
        <Select label="Verification stage" all="All verification stages" value={f.verification} onChange={(v) => setF({ ...f, verification: v })} options={uniq(workers.filter((w) => inWorkerFilter(w, "pending")).map((w) => verificationOf(w, appFor(d, w))))} />
        <Select label="Availability" all="All availability" value={f.availability} onChange={(v) => setF({ ...f, availability: v })} options={["Online", "Busy", "On a break", "Offline"]} />
        <Select label="Account status" all="All accounts" value={f.account} onChange={(v) => setF({ ...f, account: v })} options={["Active", "Suspended"]} />
        <Select label="Assigned agent" all="All agents" value={f.agent} onChange={(v) => setF({ ...f, agent: v })} options={[["__none__", "No agent"], ...agents.map((a) => [a._id, a.name])]} />
        <Select label="Rating" all="All ratings" value={f.rating} onChange={(v) => setF({ ...f, rating: v })} options={RATING_FILTERS.map(([k, x]) => [k, t(x)])} />
        <Select label="Sort" all="Default order" value={f.sort} onChange={(v) => setF({ ...f, sort: v })} options={[["high", t("Highest rated first")], ["low", t("Lowest rated first")]]} />
      </Toolbar>
      <FigureNote list={list} />
      {rows.length ? (
        <>
          <div key={show} className="ef-card-grid" role="list" aria-label={t("Workers")}>
            {rows.slice(page * per, page * per + per).map(({ w, app }) => {
              const done = (d.serviceHistory || []).filter((x) => x.worker === w._id && x.status === "Completed").length;
              return (
                <article key={w._id} id={"worker-card-" + w._id} className="ef-card ef-row-click" role="listitem" {...cardOpen(() => setOpen(w._id), w.name)}>
                  <div className="ef-card-head">
                    <Avatar name={w.name} />
                    <div className="min-w-0 flex-1">
                      <h3 className="ef-card-title">{w.name}</h3>
                      <p className="ef-muted truncate">{listed(professions(w)) || "No profession"}</p>
                    </div>
                    <Status value={suspended(w) ? "Suspended" : verificationOf(w, app)} />
                    <ActionMenu
                      label={i18n.t("Actions for") + " " + w.name}
                      items={[
                        w.phone && { label: i18n.t("Call") + " " + w.phone, onClick: () => (window.location.href = "tel:" + w.phone) },
                      ]}
                    />
                  </div>
                  <dl className="ef-card-stats">
                    <div>
                      <dt>{t("Availability")}</dt>
                      <dd>{t(availability(w))}</dd>
                    </div>
                    <div>
                      <dt>{t("Completed jobs")}</dt>
                      <dd>{done}</dd>
                    </div>
                    <div>
                      <dt>{t("Rating")}</dt>
                      <dd>{w.ratingCount && w.rating != null ? Number(w.rating).toFixed(1) : "—"}</dd>
                    </div>
                  </dl>
                </article>
              );
            })}
          </div>
          {rows.length > per && (
            <div className="ef-pager">
              <span>
                {t("Showing")}{" "}{page * per + 1}–{Math.min(rows.length, page * per + per)}{" "}{t("of")}{" "}{rows.length}
              </span>
              <div className="ef-btn-row">
                <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!page} onClick={() => setPage(page - 1)}>
                  {t("Previous")}
                </button>
                <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={(page + 1) * per >= rows.length} onClick={() => setPage(page + 1)}>
                  {t("Next")}
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        <Empty title="No workers match these filters" />
      )}
      {open && <WorkerDetails w={open} d={d} send={send} onClose={() => setOpen(null)} />}
    </>
  );
}
