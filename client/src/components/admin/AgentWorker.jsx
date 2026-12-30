// The agent's window for one worker: who it is, the three verification steps, and skills with history.
import "./agent-worker.css";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import i18n from "i18next";
import { said } from "../../locales";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BadgeCheck, CalendarCheck, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleX, ClipboardList, Eye, FileText, IdCard, ListChecks, MapPin, Phone, ShieldCheck, Star, UserRound, Wrench } from "lucide-react";
import { api } from "../../services/api";
import { useUI } from "../../stores/ui";
import { jobTitle } from "../catalogPrice";
import { RatingSummary, Stars } from "../Rating";
import { SkillRequestWindow, toRow } from "../SkillRequests";
import OpsMap, { MARKER } from "../maps/OpsMap";
import { ActivityTimeline, agentLabel, appFor, availability, professions, workerActivity } from "./AdminWorkers";
import { DocStatus, DocumentGrid, DocumentViewer, FinalDocuments, LABELS, ReviewActions, StoredFiles, docStatus, docTitle, missingDocuments, useProfilePhoto, workerDocuments } from "./Documents";
import WorkerHeader from "./WorkerHeader";
import { Fold, LockNote, VisitForm, actionNote, actionTitle, isLocked, simpleStatus } from "./Verification";
import { ActionMenu, Confirm, DataTable, Dialog, Fields, Ref, Section, Status, Tabs, Timeline, call, callSaved, cardOpen, uniq, when } from "./ui";

const TAB = { overview: "details", location: "details", documents: "verification", verification: "verification", skills: "skills", history: "skills", activity: "skills" };
const STEPS = [["Verify Documents", "documents"], ["Physical Verification", "visit"], ["Final Approval", "approval"]];
const REQUIREMENTS = { visit: "Physical verification completed" };
const PLAIN = ["selfie", "profile", "certificate"]; // every other document can show an identity number

function Thumbnail({ doc }) {
  const { t } = useTranslation();
  const pdf = /pdf/i.test(doc.format || doc.mimeType || "");
  const { data } = useQuery({
    queryKey: ["document-thumbnail", doc._id],
    queryFn: () => api.get("/attachment/" + doc._id, { responseType: "blob" }),
    enabled: !pdf && !doc.primary,
    staleTime: Infinity,
    retry: 1,
  });
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!data || !/^image\//.test(data.type)) return;
    const url = URL.createObjectURL(data);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [data]);
  const hidden = !PLAIN.includes(doc.kind);
  return (
    <span className="aw-thumb" data-hidden={hidden || undefined}>
      {src ? <img src={src} alt="" draggable="false" /> : <FileText size={26} aria-hidden="true" />}
      <span className="aw-thumb-open"><Eye size={14} aria-hidden="true" /> {t("Preview")}</span>
    </span>
  );
}
function DocumentCard({ doc, onOpen, children }) {
  const { t } = useTranslation();
  const status = docStatus(doc);
  return (
    <article className="aw-doc" role="listitem" data-status={status}>
      <div className="aw-doc-open" {...cardOpen(onOpen, t("Preview") + " " + docTitle(t, doc))}>
        <Thumbnail doc={doc} />
        <b>{docTitle(t, doc)}</b>
        {status === "Not applicable" ? <span className="ef-muted">{t("For reference")}</span> : <DocStatus value={status} />}
        {["Rejected", "Correction Required"].includes(status) && doc.remarks && <span className="aw-doc-why">{t("Reason")}: {doc.remarks}</span>}
      </div>
      {children}
    </article>
  );
}

export default function AgentWorker({ w, d, send, onClose, initialTab }) {
  const { t } = useTranslation();
  const app = appFor(d, w);
  const locked = isLocked(w, app);
  const closed = w.verified || ["Approved", "Rejected", "Cancelled"].includes(w.application);
  const [tab, setTab] = useState(TAB[initialTab] || (closed ? "details" : "verification"));
  const [ask, setAsk] = useState(null);
  const [skill, setSkill] = useState(null);
  const [navigating, setNavigating] = useState(false);
  const [busy, setBusy] = useState("");
  const { data: catalog } = useQuery({ queryKey: ["catalog"], queryFn: () => api.get("/catalog") });
  const trade = (name) => said({ name, te: (catalog?.professions || []).find((x) => x._id === name)?.te });
  const allDocs = workerDocuments(w, d.workerDocsByWorker?.[w._id], app);
  const photo = useProfilePhoto(allDocs);
  // The key carries the record's own time, so every change that reaches this portal also refreshes the steps.
  const record = useQuery({
    queryKey: ["verification", w._id, app?.updatedAt, w.application, w.agent],
    queryFn: () => api.get("/verify/" + w._id),
    placeholderData: keepPreviousData,
  });
  const r = record.data;
  const editable = !closed && !locked;
  const act = (action, text, notice) => {
    setBusy(action);
    return callSaved(send, "verify/" + w._id, { action, text })
      .then(() => useUI.getState().update({ notice }))
      .finally(() => setBusy(""));
  };
  const history = (d.serviceHistory || []).filter((x) => x.worker === w._id);
  const reviews = (d.reviews || []).filter((x) => history.some((h) => h._id === x._id));
  const requests = (d.skills || []).filter((x) => x.worker === w._id).sort((a, b) => (a.status === "Pending" ? 0 : 1) - (b.status === "Pending" ? 0 : 1));
  const waiting = requests.filter((x) => x.status === "Pending");
  const areas = (d.areaRequests || []).filter((x) => x.worker === w._id);
  const place = app?.location?.coordinates || (w.verified ? null : w.location?.coordinates);
  const position = editable ? place : w.location?.coordinates || app?.location?.coordinates;
  const region = w.region && typeof w.region === "object" ? [w.region.district, w.region.state].filter(Boolean).join(", ") : w.region;

  const map = position && (
    <OpsMap
      height={navigating ? 380 : 230}
      points={[{ id: "worker", location: position, color: MARKER.booking, shape: "pin", title: w.name }]}
      label={i18n.t("Map of") + " " + w.name}
      {...(navigating ? { route: "visit:" + w._id, routeOwn: true, navigate: 1 } : {})}
    />
  );
  const directions = editable && place && !navigating && (
    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setNavigating(true)}>
      <MapPin size={14} aria-hidden="true" /> {t("Get Directions")}
    </button>
  );

  const details = () => (
    <div className="aw-cards">
      <Section title="Personal information" icon={UserRound}>
        <Fields items={[["Full name", w.name], w.username && ["Username", w.username], ["PAN", w.panMasked], ["Aadhaar", w.aadhaarMasked]]} />
      </Section>
      <Section title="Contact details" icon={Phone}>
        <Fields items={[["Mobile number", w.phone ? <a className="ef-link" href={"tel:" + w.phone}>{w.phone}</a> : null], ["Email address", w.email], ["Address", w.address]]} />
      </Section>
      <Section title="Professions and locality" icon={Wrench}>
        <Fields
          items={[
            ["Professions", professions(w).map(trade).join(", ")],
            ["Experience", w.experience],
            ["Qualifications", w.qualifications],
            ["Primary locality", [w.area, w.city].filter(Boolean).join(", ")],
            ["District and state", region],
            ["Approved service areas", uniq([w.area, ...(w.areas || [])]).join(", ")],
            ["Preferred service areas", (w.preferredAreas || app?.preferredAreas || []).join(", ")],
          ]}
        />
        {areas.length > 0 && (
          <ul className="ef-list mt-3" aria-label={t("Service area requests")}>
            {areas.map((x) => (
              <li key={x._id} className="ef-list-item ef-review-row">
                <div className="ef-cell-main">
                  <b>{t("Service area requests")}: {x.areas.join(", ")}</b>
                  <span>{x.reason}. {t("Requested")} {when(x.at)}</span>
                </div>
                {x.status === "Pending" ? (
                  <div className="ef-btn-row">
                    <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" onClick={() => setAsk({ area: x })}>{t("Reject")}</button>
                    <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => call(send, "action/" + x._id, { action: "ApproveArea" }).catch(() => {})}>{t("Approve")}</button>
                  </div>
                ) : (
                  <Status value={x.status} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Section>
      <Section title="Application and account" icon={IdCard}>
        <Fields
          items={[
            ["Application reference", app ? <Ref id={app._id} /> : null],
            ["Submitted", when(w.submittedAt || app?.submittedAt)],
            ["Assigned agent", agentLabel(d, w.agent, w.agentName || app?.agentName)],
            ["Allocated", w.allocatedAt || app?.allocatedAt ? when(w.allocatedAt || app?.allocatedAt) : t("Unassigned")],
            ["Current account status", <Status value={simpleStatus(w, app)} />],
            ["Availability", <Status value={availability(w)} />],
            ["Consent", t((app?.consent || w.consent)?.accepted ? "Privacy and verification consent recorded" : "Not recorded")],
          ]}
        />
      </Section>
      <div className="aw-wide">
        <Section title="Worker location and directions" icon={MapPin} actions={directions} description={w.locationSource === "locality" ? "Locality only (GPS off)" : w.location?.coordinates && w.seen ? "GPS, " + when(w.seen) : "No GPS position shared"}>
          {map || <p className="ef-muted">{w.address || t("Not provided")}</p>}
        </Section>
      </div>
    </div>
  );

  const skills = () => (
    <>
      <div className="aw-cards">
        <Section title="Approved professions" icon={BadgeCheck}>
          {w.skills?.length ? <ul className="aw-chips">{w.skills.map((x) => <li key={x}>{trade(x)}</li>)}</ul> : <p className="ef-muted">{t("None approved yet")}</p>}
        </Section>
        <Section title="Skill approval requests" icon={ListChecks}>
          {requests.length ? (
            <ul className="ef-list">
              {requests.map((x) => (
                <li key={x._id} className="ef-list-item ef-review-row">
                  <div className="ef-cell-main"><b>{trade(x.service)}</b>{x.remarks && <span>{x.remarks}</span>}</div>
                  <Status value={x.status} />
                  <button type="button" className={"ef-btn ef-btn-sm " + (x.status === "Pending" ? "ef-btn-primary" : "ef-btn-secondary")} onClick={() => setSkill(x._id)}>
                    {t(x.status === "Pending" ? "Review" : "Open")}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ef-muted">{t("No profession requests.")}</p>
          )}
        </Section>
      </div>
      <Section title="Service history" icon={CalendarCheck}>
        {history.length ? (
          <DataTable
            caption="Booking history"
            pageSize={5}
            initialSort={{ key: "created", dir: "desc" }}
            rows={history.map((x) => ({ ...x, review: reviews.find((v) => v._id === x._id) }))}
            columns={[
              { key: "ref", label: "Booking ID", render: (x) => <Ref id={x._id} /> },
              { key: "service", label: "Service", sort: (x) => jobTitle(x), render: (x) => jobTitle(x) },
              { key: "area", label: "Locality", render: (x) => x.area },
              { key: "created", label: "Booked", sort: (x) => x.created, render: (x) => when(x.created) },
              { key: "status", label: "Status", sort: (x) => x.status, render: (x) => <Status value={x.status} /> },
              { key: "review", label: "Customer review", nowrap: false, render: (x) => (x.review ? <><Stars value={x.review.rating} /> {x.review.text}</> : "—") },
            ]}
          />
        ) : (
          <p className="ef-muted">{t("No bookings yet.")}</p>
        )}
      </Section>
      {reviews.length > 0 && <Section title="Customer ratings" icon={Star}><RatingSummary reviews={reviews} /></Section>}
      <Fold title="Verification history">
        <Timeline
          empty={t("No activity recorded")}
          items={(r?.history || []).map((x) => ({
            key: x._id,
            title: t(actionTitle(x.action)),
            time: when(x.at),
            note: [actionNote(t, x.action, x.remarks), x.previous && x.previous !== "Pending" && t("Changed from") + " " + t(x.previous, { context: "status" }), x.by].filter(Boolean).join(". "),
          }))}
        />
      </Fold>
      <Fold title="Account activity">
        <ActivityTimeline events={workerActivity(d, w, app, allDocs)} />
      </Fold>
    </>
  );

  const openSkill = skill && (d.skills || []).find((x) => x._id === skill);
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="worker"
        label={t("Worker Details") + ": " + w.name}
        header={
          <>
            <WorkerHeader w={w} photo={photo} status={simpleStatus(w, app)} skills={professions(w).map(trade)} />
            <ActionMenu
              label={t("More actions")}
              items={[
                editable && { label: t("Ask for corrected details"), onClick: () => setAsk("Correction") },
                { label: t("Report to administrator"), onClick: () => setAsk("Escalate") },
                editable && { label: t("Reject Worker"), tone: "danger", onClick: () => setAsk("Rejected") },
              ]}
            />
          </>
        }
      >
        <Tabs
          label={t("Worker Details")}
          value={tab}
          onChange={(x) => (setNavigating(false), setTab(x))}
          tabs={[
            { id: "details", label: "Worker Details", icon: UserRound, render: details },
            {
              id: "verification",
              label: "Verification",
              icon: ShieldCheck,
              render: () =>
                r ? (
                  <Steps {...{ w, r, docs: allDocs, send, act, busy, map, directions }} reject={() => setAsk("Rejected")} />
                ) : record.isError ? (
                  <div className="ef-note" data-tone="danger" role="alert">
                    {t("The verification details could not be loaded.")}{" "}
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => record.refetch()}>{t("Try again")}</button>
                  </div>
                ) : (
                  <p className="ef-muted" role="status">{t("Loading…")}</p>
                ),
            },
            { id: "skills", label: "Skills & History", icon: ClipboardList, badge: waiting.length, render: skills },
          ]}
        />
      </Dialog>
      {openSkill && <SkillRequestWindow r={toRow(d, openSkill)} d={d} trade={trade} send={send} onClose={() => setSkill(null)} />}
      <Confirm
        open={["Rejected", "Correction"].includes(ask)}
        onClose={() => setAsk(null)}
        title={t(ask === "Rejected" ? "Reject this worker?" : "Ask for corrected details?")}
        message={t(ask === "Rejected" ? "The worker cannot receive jobs. They are told your reason." : "The worker can edit the application and send it again.")}
        tone={ask === "Rejected" ? "danger" : "primary"}
        reason
        reasonLabel={t("Reason")}
        confirmLabel={t(ask === "Rejected" ? "Reject Worker" : "Send to worker")}
        onConfirm={(text) => act(ask, text, ask === "Rejected" ? "Worker rejected" : "Correction requested")}
      />
      <Confirm
        open={ask === "Escalate" || Boolean(ask?.area)}
        onClose={() => setAsk(null)}
        title={t(ask === "Escalate" ? "Report to administrator" : "Reject this area request?")}
        message={ask === "Escalate" ? t("Describe the concern about this worker's conduct.") : ask?.area?.areas.join(", ")}
        tone={ask === "Escalate" ? "primary" : "danger"}
        reason
        reasonLabel={t("Reason")}
        confirmLabel={t(ask === "Escalate" ? "Send report" : "Reject")}
        onConfirm={(text) => (ask === "Escalate" ? call(send, "action/" + w._id, { action: "Escalate", text }) : call(send, "action/" + ask.area._id, { action: "RejectArea", text }))}
      />
    </>
  );
}

/** Documents, visit and approval, one at a time. The step that waits for the agent opens by itself. */
function Steps({ w, r, docs, send, act, busy, map, directions, reject }) {
  const { t } = useTranslation();
  const now = { documents: 0, visit: 1, approval: 2, done: 2 }[r.stage];
  const [chosen, choose] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [moving, setMoving] = useState(false);
  const [notes, setNotes] = useState("");
  const [remarks, setRemarks] = useState("");
  useEffect(() => {
    choose(null);
  }, [r.stage]);
  const at = chosen ?? now;
  const closed = r.stage === "done";
  const editable = !r.locked && !closed;
  const active = docs.filter((x) => !x.archived && x.kind !== "verification" && !((r.locked || closed) && x.kind === "profile"));
  const archived = docs.filter((x) => x.archived);
  const missing = missingDocuments(w, active);
  const checked = active.filter((x) => docStatus(x) !== "Not applicable");
  const verified = checked.filter((x) => docStatus(x) === "Verified").length;
  const personal = r.requirements.find((x) => x.id === "personal");
  const ready = r.requirements.every((x) => x.done);
  const due = r.visit && r.visit <= Date.now() / 1000;
  const done = [r.documentsReady, r.locked, r.decision === "Approved"];
  const quiet = (promise) => promise.catch(() => {}); // send() has already shown the message
  const review = (doc, after) => {
    if (!editable || doc.archived) return null;
    if (!doc.primary) return <ReviewActions doc={doc} w={w} send={send} onDone={after} />;
    return r.documentsReady ? null : (
      <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" disabled={!!busy} onClick={() => quiet(act("Documents verified", "", "Document verified").then(after))}>
        <Check size={14} aria-hidden="true" /> {t("Approve")}
      </button>
    );
  };
  const opened = active.find((x) => x._id === openId && !x.final);
  const grid = (
    <>
      <FinalDocuments docs={active.filter((x) => x.final)} />
      {active.some((x) => x.final) && <p className="ef-muted aw-final">{t("Finalized documents can be opened only by the administrator.")}</p>}
      <div className="aw-docs" role="list" aria-label={t("Documents")}>
        {missing.map((kind) => (
          <article key={kind} className="aw-doc" role="listitem" data-status="missing">
            <div className="aw-doc-open">
              <span className="aw-thumb"><CircleAlert size={26} aria-hidden="true" /></span>
              <b>{t(LABELS[kind])}</b>
              <DocStatus value="Not submitted" />
            </div>
          </article>
        ))}
        {active.filter((x) => !x.final).map((doc) => (
          <DocumentCard key={doc._id} doc={doc} onOpen={() => setOpenId(doc._id)}>
            {docStatus(doc) !== "Not applicable" && review(doc)}
          </DocumentCard>
        ))}
      </div>
      {archived.length > 0 && <Fold title="Previous Versions"><DocumentGrid docs={archived} label="Previous Versions" /></Fold>}
      {opened && <DocumentViewer doc={opened} turnable onClose={() => setOpenId(null)} actions={review(opened, () => setOpenId(null))} />}
    </>
  );
  const visited = (
    <>
      <Fields
        items={[
          ["Visit date", r.visit ? when(r.visit) : null],
          ["Completed", r.completedAt ? when(r.completedAt) : null],
          ["Completed by", r.completedBy],
          ["Site observations", r.observation],
        ]}
        missing="Not recorded"
      />
      <StoredFiles kind="verification" id={w._id} title="Site photos" hideEmpty final={{ verifiedAt: r.completedAt, verifiedByName: r.completedBy, verificationStatus: r.locked ? "Verified" : "" }} />
    </>
  );
  const checklist = (
    <ul className="aw-checks" aria-label={t("Approval checklist")}>
      {r.requirements.map((x) => (
        <li key={x.id} data-done={x.done || undefined}>
          {x.done ? <CircleCheck size={19} aria-label={t("Completed", { context: "status" })} /> : <CircleAlert size={19} aria-label={t("Pending", { context: "status" })} />}
          <div className="ef-cell-main">
            <b>{t(REQUIREMENTS[x.id] || x.label)}</b>
            {!x.done && !closed && <span>{t(x.missing)}{x.items?.length ? " " + x.items.map((n) => docTitle(t, { label: n })).join(", ") : ""}</span>}
          </div>
          {!x.done && !closed && x.stage && (
            <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => choose(x.stage === "visit" ? 1 : 0)}>{t("Complete this")}</button>
          )}
        </li>
      ))}
    </ul>
  );

  if (closed) {
    const ok = r.decision === "Approved";
    return (
      <>
        <section className="aw-result" data-ok={ok || undefined}>
          <div className="aw-result-head">
            {ok ? <CircleCheck size={24} aria-hidden="true" /> : <CircleX size={24} aria-hidden="true" />}
            <h3>{t(ok ? "This worker is approved." : "This worker was rejected.")}</h3>
          </div>
          <Fields
            columns={3}
            missing="Not recorded"
            items={[["Decision date", r.decidedAt ? when(r.decidedAt) : null], [ok ? "Approved by" : "Decided by", r.decidedBy], r.decisionRemarks && [ok ? "Remarks" : "Reason", r.decisionRemarks]]}
          />
          {ok && checklist}
        </section>
        <Fold title="Documents">{grid}</Fold>
        <Fold title="Visit date and observations">{visited}</Fold>
      </>
    );
  }

  const hint = r.waiting
    ? "Waiting for the worker to send corrections. You will be notified."
    : at === 0
      ? r.locked ? "" : r.documentsReady ? "All documents are approved. Go to the next step." : missing.length ? "Some required documents are missing. Ask the worker to add them." : "Open each document and compare it with the worker's details. Then choose Approve or Reject."
      : at === 1
        ? r.locked ? "" : !r.documentsReady ? "Approve all required documents first. Then you can plan the visit." : !personal.done ? personal.missing : !r.visit ? "Choose a day and time to visit the worker." : due ? "Write what you saw at the address, then complete the physical verification." : "Visit the worker at this time. You can complete this step after the visit time."
        : ready ? "Everything is verified. You can approve this worker now." : "Complete the missing items below. Then you can approve this worker.";
  const visiting = editable && r.stage === "visit";
  const observing = visiting && r.visit && !moving;

  return (
    <div className="aw-steps">
      <ol className="aw-stepper" aria-label={t("Verification stages")}>
        {STEPS.map(([label], i) => (
          <li key={label} data-state={done[i] ? "done" : i === now ? "now" : "next"}>
            <button type="button" aria-current={i === at ? "step" : undefined} onClick={() => choose(i)}>
              <span className="aw-no">{done[i] ? <Check size={15} aria-hidden="true" /> : i + 1}</span>
              <span className="aw-name"><b>{t(label)}</b><small>{t(done[i] ? "Completed" : i === now ? "Current" : "Pending", { context: "status" })}</small></span>
            </button>
          </li>
        ))}
      </ol>
      {hint && <p className="aw-hint" role="status"><b>{t("What to do next")}:</b> {t(hint)}</p>}
      {r.locked && at < 2 && <LockNote />}

      <div className="aw-step" key={at}>
        {at === 0 && (
          <>
            <p className="aw-count">{verified} / {checked.length + missing.length} {t("documents verified")}</p>
            {grid}
          </>
        )}
        {at === 1 && (
          <div className="aw-visit">
            <Section title="Worker address" icon={MapPin} actions={!r.locked && directions}>
              <div className="aw-address"><Fields columns={1} items={[["Address", w.address]]} /></div>
              {map}
            </Section>
            <Section title={r.locked ? "Visit date and observations" : "Your visit"} icon={CalendarCheck}>
              {r.locked ? (
                visited
              ) : r.visit && !moving ? (
                <>
                  <div className="ef-visit">
                    <div className="ef-cell-main"><span>{t("Visit date")}</span><b>{when(r.visit)}</b></div>
                    <div className="ef-btn-row">
                      {visiting && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!!busy} onClick={() => setMoving(true)}>{t("Reschedule")}</button>}
                      <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" disabled={!!busy} onClick={() => quiet(act("CancelVisit", "", "Site visit cancelled"))}>{t("Cancel Visit")}</button>
                    </div>
                  </div>
                  {observing && (
                    <form
                      id="aw-observe"
                      className="ef-visit-done"
                      onSubmit={(e) => {
                        e.preventDefault();
                        quiet(act("Observation", notes, "Site visit completed").then(() => setNotes("")));
                      }}
                    >
                      <label className="ef-label">
                        <span>{t("Visit Observations")} <span className="ef-req">*</span></span>
                        <textarea rows={3} required maxLength={400} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("What did you check at the address?")} />
                      </label>
                      <StoredFiles kind="verification" id={w._id} title="Add site photos (optional)" write />
                      <p className="ef-muted">{t("After you complete the visit, the documents and observations are locked, and you can no longer open the documents.")}</p>
                    </form>
                  )}
                </>
              ) : visiting ? (
                <VisitForm
                  key={r.visit || "new"}
                  initial={r.visit}
                  busy={busy === "Visit"}
                  onCancel={moving ? () => setMoving(false) : undefined}
                  onSave={(time) => quiet(act("Visit", String(time), "Site visit scheduled").then(() => setMoving(false)))}
                />
              ) : (
                <p className="ef-muted">{t("This opens after all required documents are verified.")}</p>
              )}
            </Section>
          </div>
        )}
        {at === 2 && (
          <Section title="Final Approval" icon={BadgeCheck} actions={<Status value={ready ? "Ready for approval" : "Pending"} tone={ready ? "success" : "warning"} />}>
            {checklist}
            {r.stage === "approval" && (
              <label className="ef-label mt-3">
                {t("Remarks (optional)")}
                <input value={remarks} maxLength={400} onChange={(e) => setRemarks(e.target.value)} />
              </label>
            )}
          </Section>
        )}
      </div>

      <div className="aw-bar">
        {at > 0 && <button type="button" className="ef-btn ef-btn-ghost" onClick={() => choose(at - 1)}><ChevronLeft size={16} aria-hidden="true" /> {t("Previous")}</button>}
        <span className="aw-space" />
        {at === 1 && observing && (
          <button form="aw-observe" className="ef-btn ef-btn-primary" disabled={!!busy || !due || !notes.trim() || !personal.done}>
            {t(busy === "Observation" ? "Saving…" : "Complete Physical Verification")}
          </button>
        )}
        {at < 2 && !(at === 1 && observing) && (
          <button type="button" className={"ef-btn " + (done[at] ? "ef-btn-primary" : "ef-btn-secondary")} onClick={() => choose(at + 1)}>
            {t("Next")} <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
        {at === 2 && (
          <>
            {r.stage === "approval" && <button type="button" className="ef-btn ef-btn-danger-outline" disabled={!!busy} onClick={reject}>{t("Reject Worker")}</button>}
            <button type="button" className="ef-btn ef-btn-primary" disabled={!!busy || r.stage !== "approval" || !ready} onClick={() => quiet(act("Approved", remarks, "Worker approved"))}>
              {t(busy === "Approved" ? "Saving…" : "Approve Worker")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
