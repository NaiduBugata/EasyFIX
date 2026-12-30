import { useState } from "react";
import { useTranslation } from "react-i18next";
import { FileText, History, UserRound } from "lucide-react";
import { DocumentGrid, useProfilePhoto, workerDocuments } from "./admin/Documents";
import { agentLabel, appFor, verificationOf } from "./admin/AdminWorkers";
import { Confirm, DetailHeader, Dialog, Fields, Section, Status, Timeline, callSaved, when } from "./admin/ui";

// Requests created by the registration and application forms carry a fixed note instead of evidence written by the worker.
const FORM_NOTES = { "Requested during registration": "Registration", "Updated during application edit": "Application edit" };

// One request joined with its worker, documents and recorded dates.
export function toRow(d, r) {
  const w = (d.workers || []).find((x) => x._id === r.worker);
  const source = FORM_NOTES[r.evidence];
  const docs = w ? workerDocuments(w, d.workerDocsByWorker?.[w._id], appFor(d, w)).filter((x) => !x.archived) : [];
  return {
    ...r,
    w,
    docs,
    name: w?.name || r.name || "",
    area: w?.area,
    source: source || "Worker portal",
    fromForm: Boolean(source),
    written: source ? "" : r.evidence || "",
    submitted: r.at || (source === "Registration" ? w?.submittedAt || appFor(d, w || {})?.submittedAt : null),
    certificates: docs.filter((x) => x.kind === "certificate"),
  };
}

export function SkillRequestWindow({ r, d, trade, send, onClose }) {
  const { t } = useTranslation();
  const [ask, setAsk] = useState(null);
  const photo = useProfilePhoto(r.docs);
  const pending = r.status === "Pending";
  const rejected = r.status === "Rejected";
  const reviewer = r.reviewedByName || (r.reviewedBy && agentLabel(d, r.reviewedBy));
  const subject = [["Worker name", r.name], ["Requested profession", trade(r.service)]];
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        size="lg"
        label={t("Skill request") + ": " + r.name}
        header={<DetailHeader avatar={r.name || "?"} photo={photo} eyebrow={t("Skill request")} title={r.name || t("Worker record not found")} status={<Status value={r.status} />} meta={[trade(r.service)]} />}
        footer={
          <>
            <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>
              {t("Close")}
            </button>
            {pending && (
              <>
                <button type="button" className="ef-btn ef-btn-danger-outline" onClick={() => setAsk("Reject")}>
                  {t("Reject")}
                </button>
                <button type="button" className="ef-btn ef-btn-primary" onClick={() => setAsk("Approve")}>
                  {t("Approve")}
                </button>
              </>
            )}
          </>
        }
      >
        {pending && (
          <p className="ef-note" role="status">
            <b>{t("What to do next")}</b> {t("Check the supporting evidence, then approve or reject this profession.")}
          </p>
        )}
        <Section title="Request information" icon={UserRound}>
          <Fields
            columns={3}
            items={[
              ["Worker name", r.name],
              ["Approved professions", (r.w?.skills || []).map(trade).join(", ") || t("None approved yet")],
              ["Requested profession", trade(r.service)],
              ["Locality", r.area],
              ["Submitted", r.submitted ? when(r.submitted) : t("Not recorded")],
              ["Request source", t(r.source)],
              r.w && ["Verification", <Status value={verificationOf(r.w, appFor(d, r.w))} />],
            ]}
          />
        </Section>
        <Section title="Supporting evidence" icon={FileText}>
          {r.fromForm && <p className="ef-note mb-3">{t("Requested in the worker's application form. Registration alone is not proof of professional qualification.")}</p>}
          {r.written && <Fields columns={1} items={[["Experience and qualifications", r.written]]} />}
          {r.certificates.length ? (
            <div className={r.written ? "mt-3" : undefined}>
              <DocumentGrid docs={r.certificates} label={t("Supporting evidence")} />
            </div>
          ) : (
            <p className={"ef-muted" + (r.written ? " mt-3" : "")}>{t("No professional certificates submitted.")}</p>
          )}
        </Section>
        <Section title="Decision history" icon={History}>
          {pending ? (
            <p className="ef-muted">{t("No decision has been made on this request.")}</p>
          ) : (
            <Fields
              columns={3}
              missing="Not recorded"
              items={[
                ["Decision", <Status value={r.status} />],
                ["Reviewed by", reviewer],
                ["Decision date", r.reviewedAt ? when(r.reviewedAt) : null],
                (rejected || r.remarks) && [rejected ? "Rejection reason" : "Remarks", r.remarks],
              ]}
            />
          )}
          {r.history?.length > 0 && (
            <div className="mt-3">
              <Timeline items={r.history.map((h, i) => ({ key: i, title: t(h.status, { context: "status" }), time: h.reviewedAt ? when(h.reviewedAt) : "", note: [h.reviewedByName, h.remarks].filter(Boolean).join(": ") }))} />
            </div>
          )}
        </Section>
      </Dialog>
      <Confirm
        open={Boolean(ask) && pending}
        onClose={() => setAsk(null)}
        title={t(ask === "Reject" ? "Reject this request?" : "Approve this request?")}
        message={t(ask === "Reject" ? "The worker is notified with your decision." : "The profession is added to the worker's approved professions and the worker is notified.")}
        tone={ask === "Reject" ? "danger" : "primary"}
        reason={ask === "Reject"}
        reasonLabel={t("Rejection reason")}
        confirmLabel={t(ask === "Reject" ? "Confirm Rejection" : "Approve")}
        onConfirm={(text) => callSaved(send, "action/" + encodeURIComponent(r._id), { action: ask, text: text || "" })}
      >
        <Fields items={subject} />
      </Confirm>
    </>
  );
}
