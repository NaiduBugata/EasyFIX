// Worker verification in three stages. The assigned agent works here; the administrator sees the same record without any controls.
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { BadgeCheck, Check, ChevronDown, CircleAlert, CircleCheck, FileText, Lock, MapPin } from "lucide-react";
import { api } from "../../services/api";
import { useUI } from "../../stores/ui";
import { DocStatus, DocumentGrid, PreviewButton, ReviewActions, StoredFiles, docStatus, docTitle, isIdentity } from "./Documents";
import { Confirm, Fields, Section, Status, Timeline, callSaved, titleCase, when } from "./ui";

const LOCKED = "Verification completed. These records are locked and cannot be modified.";
export const isLocked = (w, app) => Boolean(w.locked || app?.locked || w.verified);

/** One simple status for a worker's application, the same words in every portal. */
export function simpleStatus(w, app) {
  if (w.verified || w.application === "Approved") return "Approved";
  if (["Rejected", "Cancelled"].includes(w.application)) return "Rejected";
  if (w.application === "Correction") return "Correction Required";
  if (isLocked(w, app)) return "Verification Completed";
  if (w.visit) return "Site Visit Scheduled";
  return w.agent || app?.agent ? "Pending Review" : "Awaiting Agent Allocation";
}
/** What the agent does next, in one short line. */
export function nextStep(w, app) {
  const status = simpleStatus(w, app);
  if (status === "Approved" || status === "Rejected") return "Nothing more to do";
  if (status === "Correction Required") return "Wait for the worker's corrections";
  if (status === "Verification Completed") return "Approve or reject the worker";
  if ((app?.documentStatus || w.documentStatus) !== "Verified") return "Check the documents";
  return w.visit ? "Complete the site visit" : "Schedule the site visit";
}

const TITLES = {
  Visit: "Site visit scheduled",
  CancelVisit: "Site visit cancelled",
  Observation: "Site visit completed",
  "Physical verification completed": "Site visit completed",
  Approved: "Worker approved",
  Rejected: "Worker rejected",
  Cancelled: "Worker rejected",
  Correction: "Correction requested",
  Escalate: "Reported to administrator",
};
export const actionTitle = (action) => TITLES[action] || titleCase(action);
export const actionNote = (t, action, remarks) =>
  action === "Visit" ? when(Number(remarks)) : !remarks || remarks === action || TITLES[action] === remarks ? "" : remarks.replace(/: Verified \(Verified\)$/, ": Verified");

export function Fold({ title, open, children }) {
  const { t } = useTranslation();
  return (
    <details className="ef-fold" open={open}>
      <summary>
        <ChevronDown size={16} aria-hidden="true" /> {t(title)}
      </summary>
      <div>{children}</div>
    </details>
  );
}

export function LockNote() {
  const { t } = useTranslation();
  return (
    <p className="ef-note ef-lock" data-tone="success" role="status">
      <Lock size={15} aria-hidden="true" /> {t(LOCKED)}
    </p>
  );
}

export function VisitForm({ initial, busy, onSave, onCancel }) {
  const { t } = useTranslation();
  const local = (ts) => {
    const at = new Date(ts * 1000);
    return new Date(at.getTime() - at.getTimezoneOffset() * 60000).toISOString();
  };
  const [date, setDate] = useState(initial ? local(initial).slice(0, 10) : "");
  const [time, setTime] = useState(initial ? local(initial).slice(11, 16) : "");
  const at = date && time ? Math.floor(new Date(date + "T" + time).getTime() / 1000) : 0;
  const past = Boolean(at) && at <= Date.now() / 1000;
  return (
    <form
      className="ef-visit-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (at && !past) onSave(at);
      }}
    >
      <label className="ef-label">
        {t("Visit date")}
        <input type="date" required min={local(Date.now() / 1000).slice(0, 10)} value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <label className="ef-label">
        {t("Visit time")}
        <input type="time" required value={time} onChange={(e) => setTime(e.target.value)} />
      </label>
      <div className="ef-btn-row">
        <button className="ef-btn ef-btn-primary" disabled={busy || !at || past}>
          {t(busy ? "Saving…" : initial ? "Save New Time" : "Schedule Visit")}
        </button>
        {onCancel && (
          <button type="button" className="ef-btn ef-btn-ghost" onClick={onCancel}>
            {t("Keep current time")}
          </button>
        )}
      </div>
      {past && <p className="ef-note ef-span" data-tone="warning" role="alert">{t("Choose a visit date and time in the future.")}</p>}
    </form>
  );
}

export default function Verification({ w, app, admin, send, docs, missing, onDirections }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState("");
  const [moving, setMoving] = useState(false);
  const [notes, setNotes] = useState("");
  const [remarks, setRemarks] = useState("");
  const [ask, setAsk] = useState("");
  const areas = { documents: useRef(null), visit: useRef(null) };
  // The key carries the record's own time, so every change that reaches this portal also refreshes the checklist.
  const { data: r, isError, refetch } = useQuery({
    queryKey: ["verification", w._id, app?.updatedAt, w.application, w.agent],
    queryFn: () => api.get("/verify/" + w._id),
    placeholderData: keepPreviousData,
  });
  if (isError && !r)
    return (
      <div className="ef-note" data-tone="danger" role="alert">
        {t("The verification details could not be loaded.")}{" "}
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => refetch()}>
          {t("Try again")}
        </button>
      </div>
    );
  if (!r) return <p className="ef-muted" role="status">{t("Loading…")}</p>;

  const agent = !admin;
  const closed = r.stage === "done";
  const act = (action, text, notice) => {
    setBusy(action);
    return callSaved(send, "verify/" + w._id, { action, text })
      .then(() => useUI.getState().update({ notice }))
      .finally(() => setBusy(""));
  };
  const quiet = (promise) => promise.catch(() => {}); // send() has already shown the message
  const due = r.visit && r.visit <= Date.now() / 1000;
  const checked = docs.filter((x) => docStatus(x) !== "Not applicable");
  const verified = checked.filter((x) => docStatus(x) === "Verified").length;
  const editable = agent && !r.locked && !closed;
  const review = (doc, done) => {
    if (!editable || doc.kind === "verification") return null;
    if (!doc.primary) return <ReviewActions doc={doc} w={w} send={send} onDone={done} />;
    return r.documentsReady ? null : (
      <button type="button" className="ef-btn ef-btn-primary ef-btn-sm" disabled={!!busy} onClick={() => quiet(act("Documents verified", "", "Document verified").then(done))}>
        <Check size={14} /> {t("Verify")}
      </button>
    );
  };

  const state = {
    documents: r.documentsReady ? "Completed" : closed ? "Pending" : "Current",
    visit: r.locked ? "Completed" : r.stage === "visit" ? "Current" : "Pending",
    approval: closed ? r.decision : r.stage === "approval" ? "Current" : "Pending",
  };
  const personal = r.requirements.find((x) => x.id === "personal");
  const steps = [
    ["documents", "Document Verification"],
    ["visit", "Physical Site Visit"],
    ["approval", "Final Approval"],
  ];
  const next = closed
    ? r.decision === "Approved" ? "This worker is approved. Nothing more to do." : "This worker was rejected. Nothing more to do."
    : r.waiting
      ? "Waiting for the worker to send corrections. You will be notified."
      : r.stage === "documents"
        ? missing.length ? "Some required documents are missing. Ask the worker to add them." : "Open each document, then choose Verify or Reject."
        : r.stage === "visit"
          ? !personal.done ? personal.missing : !r.visit ? "Choose a date and time for the site visit." : due ? "Write what you observed, then complete the site visit." : "Visit the worker at the scheduled time, then write what you observed."
          : r.requirements.every((x) => x.done) ? "Everything is verified. You can approve this worker now." : "Complete the missing items in the list below.";
  const goTo = (stage) => {
    const el = areas[stage].current;
    el?.querySelectorAll("details.ef-fold").forEach((x) => (x.open = true));
    el?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const documentList = (
    <>
      <ul className="ef-list" aria-label={t("Documents")}>
        {missing.length > 0 && (
          <li className="ef-list-item">
            <div className="ef-cell-main">
              <b>{t("Mandatory documents missing")}</b>
              <span>{t("Open the Documents tab to see which ones.")}</span>
            </div>
            <DocStatus value="Not submitted" />
          </li>
        )}
        {checked.map((doc) => {
          const status = docStatus(doc);
          const open = editable && !["Verified", "Rejected", "Correction Required"].includes(status);
          return (
            <li key={doc._id} className="ef-list-item ef-review-row">
              <div className="ef-cell-main">
                <b>{docTitle(t, doc)}</b>
                <span>{doc.verifiedAt ? t("Reviewed") + " " + when(doc.verifiedAt) : doc.uploaded ? t("Uploaded") + " " + when(doc.uploaded) : ""}</span>
                {doc.remarks && doc.remarks !== status && <span>{t("Reason")}: {doc.remarks}</span>}
              </div>
              <DocStatus value={status} />
              {open ? (
                <PreviewButton doc={doc} label="Check Document" primary actions={review} />
              ) : (
                <>
                  <PreviewButton doc={doc} iconOnly />
                  {r.locked ? <Lock size={15} className="ef-lock-icon" aria-label={t("Locked")} /> : review(doc)}
                </>
              )}
            </li>
          );
        })}
      </ul>
      {docs.some((x) => x.kind === "selfie") && (
        <Fold title="Compare the selfie with the identity photos">
          <DocumentGrid docs={docs.filter((x) => x.kind === "selfie" || (isIdentity(x) && !x.primary && x.kind !== "aadhaar_back"))} label="Selfie comparison" />
        </Fold>
      )}
    </>
  );

  const documentsPart = (
    <div ref={areas.documents}>
      <Section title="Document Verification" icon={FileText} description={verified + " / " + (checked.length + missing.length) + " " + t("documents verified")}>
        {agent && r.documentsReady ? <Fold title={r.locked ? "View documents" : "View documents or change a decision"}>{documentList}</Fold> : documentList}
      </Section>
    </div>
  );
  const visitPart = (
    <div ref={areas.visit}>
      <Section
        title="Physical Site Visit"
        icon={MapPin}
        actions={<Status value={r.locked ? "Verification Completed" : r.visit ? "Site Visit Scheduled" : "Pending"} label={r.locked || r.visit ? undefined : t("Not scheduled")} />}
      >
        {r.locked ? (
          <Fold title="Visit date and observations" open={admin || closed}>
            <Fields
              columns={3}
              missing="Not recorded"
              items={[
                ["Visit date", r.visit ? when(r.visit) : null],
                ["Completed", r.completedAt ? when(r.completedAt) : null],
                ["Completed by", r.completedBy],
                ["Site observations", r.observation],
              ]}
            />
            <div className="mt-3">
              <StoredFiles kind="verification" id={w._id} title="Site photos" />
            </div>
          </Fold>
        ) : r.visit && !moving ? (
          <>
            <div className="ef-visit">
              <div className="ef-cell-main">
                <span>{t("Visit date")}</span>
                <b>{when(r.visit)}</b>
              </div>
              {editable && (
                <div className="ef-btn-row">
                  {onDirections && (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={onDirections}>
                      {t("Get Directions")}
                    </button>
                  )}
                  {r.stage === "visit" && (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!!busy} onClick={() => setMoving(true)}>
                      {t("Reschedule")}
                    </button>
                  )}
                  <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" disabled={!!busy} onClick={() => quiet(act("CancelVisit", "", "Site visit cancelled"))}>
                    {t("Cancel Visit")}
                  </button>
                </div>
              )}
            </div>
            {editable && r.stage === "visit" && (
              <form
                className="ef-visit-done"
                onSubmit={(e) => {
                  e.preventDefault();
                  quiet(act("Observation", notes, "Site visit completed").then(() => setNotes("")));
                }}
              >
                <label className="ef-label">
                  {t("Visit Observations")}
                  <textarea rows={3} required maxLength={400} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={t("What did you check at the address?")} />
                </label>
                <Fold title="Add site photos (optional)">
                  <StoredFiles kind="verification" id={w._id} title="Site photos" write />
                </Fold>
                <p className="ef-muted">{t(due ? "After you complete the visit, the documents and observations are locked for everyone." : "You can complete the visit after its scheduled time.")}</p>
                <button className="ef-btn ef-btn-primary" disabled={!!busy || !due || !notes.trim() || !personal.done}>
                  {t(busy === "Observation" ? "Saving…" : "Complete Site Visit")}
                </button>
              </form>
            )}
            {editable && r.stage === "documents" && <p className="ef-note">{t("Verify all required documents before the site visit.")}</p>}
          </>
        ) : editable && r.stage === "visit" ? (
          <VisitForm
            key={r.visit || "new"}
            initial={r.visit}
            busy={busy === "Visit"}
            onCancel={moving ? () => setMoving(false) : undefined}
            onSave={(at) => quiet(act("Visit", String(at), "Site visit scheduled").then(() => setMoving(false)))}
          />
        ) : (
          <p className="ef-muted">{t(agent && !closed ? "This opens after all required documents are verified." : "No site visit is scheduled.")}</p>
        )}
      </Section>
    </div>
  );
  const approvalPart = (
    <Section title="Final Approval" icon={BadgeCheck} actions={closed && <Status value={r.decision} />}>
      <ul className="ef-list" aria-label={t("Approval checklist")}>
        {r.requirements.map((x) => (
          <li key={x.id} className="ef-list-item ef-check" data-done={x.done || undefined}>
            {x.done ? <CircleCheck size={18} aria-hidden="true" /> : <CircleAlert size={18} aria-hidden="true" />}
            <div className="ef-cell-main">
              <b>{t(x.label)}</b>
              {!x.done && <span>{t(x.missing)}{x.items?.length ? " " + x.items.map((n) => docTitle(t, { label: n })).join(", ") : ""}</span>}
            </div>
            <Status value={x.done ? "Completed" : "Pending"} />
            {!x.done && editable && x.stage && x.stage === r.stage && (
              <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => goTo(x.stage)}>
                {t("Complete this")}
              </button>
            )}
          </li>
        ))}
      </ul>
      {closed ? (
        <Fields
          columns={3}
          missing="Not recorded"
          items={[
            ["Decision date", r.decidedAt ? when(r.decidedAt) : null],
            ["Decided by", r.decidedBy],
            r.decisionRemarks && [r.decision === "Approved" ? "Remarks" : "Reason", r.decisionRemarks],
          ]}
        />
      ) : (
        agent && (
          <div className="ef-visit-done">
            {r.stage === "approval" && (
              <label className="ef-label">
                {t("Remarks (optional)")}
                <input value={remarks} maxLength={400} onChange={(e) => setRemarks(e.target.value)} />
              </label>
            )}
            <div className="ef-btn-row">
              <button
                type="button"
                className="ef-btn ef-btn-primary"
                disabled={!!busy || r.stage !== "approval" || r.requirements.some((x) => !x.done)}
                onClick={() => quiet(act("Approved", remarks, "Worker approved"))}
              >
                {t(busy === "Approved" ? "Saving…" : "Approve Worker")}
              </button>
              {r.stage === "approval" && (
                <button type="button" className="ef-btn ef-btn-danger-outline" disabled={!!busy} onClick={() => setAsk("Rejected")}>
                  {t("Reject Worker")}
                </button>
              )}
            </div>
          </div>
        )
      )}
    </Section>
  );

  return (
    <div className="ef-verify">
      <ol className="ef-steps" aria-label={t("Verification stages")}>
        {steps.map(([id, label], i) => (
          <li key={id} className="ef-step" data-done={["Completed", "Approved"].includes(state[id]) ? "true" : undefined} aria-current={state[id] === "Current" ? "step" : undefined}>
            <span className="ef-step-no">{["Completed", "Approved"].includes(state[id]) ? <Check size={15} aria-hidden="true" /> : i + 1}</span>
            <div className="ef-cell-main">
              <b>{t(label)}</b>
              <Status value={state[id]} tone={state[id] === "Current" ? "info" : state[id] === "Pending" ? "neutral" : undefined} />
            </div>
          </li>
        ))}
      </ol>
      {agent ? (
        <p className="ef-note ef-next" role="status">
          <b>{t("What to do next")}</b> {t(next)}
        </p>
      ) : (
        <p className="ef-note">{t("You can view these records. Only the assigned agent can verify, approve or reject.")}</p>
      )}
      {r.locked && <LockNote />}

      {/* With only the decision left, it comes first; the completed records follow. */}
      {agent && r.stage === "approval" && approvalPart}
      {documentsPart}
      {visitPart}
      {!(agent && r.stage === "approval") && approvalPart}

      {editable && (
        <Fold title="Other actions">
          <p className="ef-muted">{t("Use these only when the application itself has a problem.")}</p>
          <div className="ef-btn-row mt-3">
            <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!!busy} onClick={() => setAsk("Correction")}>
              {t("Ask for corrected details")}
            </button>
            <button type="button" className="ef-btn ef-btn-danger-outline ef-btn-sm" disabled={!!busy} onClick={() => setAsk("Rejected")}>
              {t("Reject Worker")}
            </button>
          </div>
        </Fold>
      )}
      <Fold title="Verification history" open={admin}>
        <Timeline
          empty={t("No activity recorded")}
          items={r.history.map((x) => ({
            key: x._id,
            title: t(actionTitle(x.action)),
            time: when(x.at),
            note: [actionNote(t, x.action, x.remarks), x.previous && x.previous !== "Pending" && t("Changed from") + " " + t(x.previous, { context: "status" }), x.by].filter(Boolean).join(". "),
          }))}
        />
      </Fold>
      <Confirm
        open={!!ask}
        onClose={() => setAsk("")}
        title={t(ask === "Rejected" ? "Reject this worker?" : "Ask for corrected details?")}
        message={t(ask === "Rejected" ? "The worker cannot receive jobs. They are told your reason." : "The worker can edit the application and send it again.")}
        tone={ask === "Rejected" ? "danger" : "primary"}
        reason
        reasonLabel={t("Reason")}
        confirmLabel={t(ask === "Rejected" ? "Reject Worker" : "Send to worker")}
        onConfirm={(text) => act(ask, text, ask === "Rejected" ? "Worker rejected" : "Correction requested")}
      />
    </div>
  );
}
