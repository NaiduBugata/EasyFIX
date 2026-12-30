// The five worker groups of the Admin and Agent portals. Every worker is exactly one of Pending, Approved or Rejected.
import { useTranslation } from "react-i18next";
import { BadgeCheck, CircleX, Hourglass, Radio, UsersRound } from "lucide-react";
import "./agent-portal.css";

// Approved needs both the final decision and the completed verification. Everyone without a final decision is Pending,
// whichever step they wait for: documents, site visit or approval.
const approved = (w) => w.application === "Approved" && Boolean(w.verified);
const rejected = (w) => !approved(w) && ["Rejected", "Cancelled"].includes(w.application);
const TESTS = {
  all: () => true,
  pending: (w) => !approved(w) && !rejected(w),
  approved,
  rejected,
  active: (w) => ["online", "busy"].includes(w.state),
};
export const WORKER_FILTERS = [
  ["all", "All Workers", UsersRound],
  ["pending", "Pending", Hourglass, "Waiting for verification or approval"],
  ["approved", "Approved", BadgeCheck, "Verification completed"],
  ["rejected", "Rejected", CircleX, "Not accepted"],
  ["active", "Active", Radio, "Available or on a job"],
];
export const isWorkerFilter = (id) => Object.hasOwn(TESTS, id);
export const inWorkerFilter = (w, id) => TESTS[id](w);
export const countWorkers = (workers, id) => workers.filter(TESTS[id]).length;

export default function WorkerFilterCards({ workers, value, onChange, allNote }) {
  const { t } = useTranslation();
  return (
    <div className="ag-filters" role="group" aria-label={t("Show workers")}>
      {WORKER_FILTERS.map(([id, label, Icon, note = allNote]) => (
        <button key={id} type="button" className="ag-count" data-kind={id} aria-pressed={value === id} onClick={() => onChange(id)}>
          <Icon size={18} aria-hidden="true" />
          <strong>{countWorkers(workers, id)}</strong>
          <b>{t(label)}</b>
          <small>{t(note)}</small>
        </button>
      ))}
    </div>
  );
}
