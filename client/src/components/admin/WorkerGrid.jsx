// The agent's worker cards: photo or initials, and the name. Everything else is in the window that the card opens.
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ChevronRight } from "lucide-react";
import { WorkerDetails, appFor } from "./AdminWorkers";
import { useProfilePhoto, workerDocuments } from "./Documents";
import { Avatar, Empty } from "./ui";

function WorkerCard({ w, d, onOpen }) {
  const { t } = useTranslation();
  const photo = useProfilePhoto(workerDocuments(w, d.workerDocsByWorker?.[w._id], appFor(d, w)));
  return (
    <li>
      <button type="button" className="worker-card" aria-label={t("Open worker") + " " + w.name} onClick={() => onOpen(w)}>
        <Avatar name={w.name} size={42} photo={photo} />
        <b>{w.name}</b>
        <ChevronRight size={18} aria-hidden="true" />
      </button>
    </li>
  );
}
export default function WorkerGrid({ rows, d, onOpen }) {
  const { t } = useTranslation();
  return (
    <ul className="worker-grid" aria-label={t("Workers")}>
      {rows.map((w) => <WorkerCard key={w._id} w={w} d={d} onOpen={onOpen} />)}
    </ul>
  );
}

/** The one worker window of a page. It opens for a click, and for an address ending in #worker-<id>. */
export function useWorkerWindow(d, send) {
  const [open, setOpen] = useState(null);
  const { hash, search } = useLocation();
  const go = useNavigate();
  useEffect(() => {
    if (!hash.startsWith("#worker-")) return;
    setOpen({ id: decodeURIComponent(hash.slice(8)) });
    go({ search, hash: "" }, { replace: true });
  }, [hash]);
  // The window stays open after a step is completed, when the worker leaves the list behind it.
  const w = open && d.workers.find((x) => x._id === open.id);
  return [(id, tab) => setOpen({ id, tab }), w ? <WorkerDetails w={w} d={d} send={send} initialTab={open.tab} onClose={() => setOpen(null)} /> : null];
}

export function WorkerList({ rows, d, send, empty }) {
  const { t } = useTranslation();
  const [openWorker, workerWindow] = useWorkerWindow(d, send);
  return (
    <>
      {rows.length ? <WorkerGrid rows={rows} d={d} onOpen={(w) => openWorker(w._id)} /> : <Empty title={t(empty)} />}
      {workerWindow}
    </>
  );
}
