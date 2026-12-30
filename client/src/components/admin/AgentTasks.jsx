// What the agent has to do now, taken from the same records that the worker windows change.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { said } from "../../locales";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, CalendarCheck, CalendarClock, ChevronRight, CircleCheck, FileSearch, ListChecks, Wrench } from "lucide-react";
import { api } from "../../services/api";
import { appFor } from "./AdminWorkers";
import { useProfilePhoto, workerDocuments } from "./Documents";
import { nextStep } from "./Verification";
import { useWorkerWindow } from "./WorkerGrid";
import { Avatar, KpiGrid, Section, when } from "./ui";

export const TASK_KINDS = [
  ["documents", "Documents to Verify", FileSearch, "Check documents"],
  ["visits", "Physical Visits Pending", CalendarCheck, "Plan and complete"],
  ["decisions", "Applications Awaiting Approval", BadgeCheck, "Approve or reject"],
  ["skills", "Skill Requests Pending", Wrench, "Review requests"],
];
const STEP = {
  "Check the documents": "documents",
  "Schedule the site visit": "visits",
  "Complete the site visit": "visits",
  "Approve or reject the worker": "decisions",
};

/** Every open task. Late visits come first, then today's and coming visits, decisions, and the rest by how long they wait. */
export function agentTasks(d) {
  const now = Date.now() / 1000;
  const today = new Date().setHours(0, 0, 0, 0) / 1000;
  const tomorrow = new Date().setHours(24, 0, 0, 0) / 1000;
  const mine = new Map(d.workers.map((w) => [w._id, w]));
  const rows = [];
  for (const w of d.workers) {
    const title = nextStep(w, appFor(d, w));
    const kind = STEP[title];
    if (!kind) continue; // decided already, or waiting for the worker's corrections
    const visit = title === "Complete the site visit" ? w.visit : null;
    rows.push({ id: w._id, w, kind, title, visit, late: Boolean(visit) && visit < today, now: Boolean(visit) && visit >= today && visit <= now, coming: Boolean(visit) && visit >= tomorrow, since: w.submittedAt || 0, tab: "verification", rank: visit ? (visit < today ? 0 : 1) : kind === "decisions" ? 2 : 3 });
  }
  const requests = (list, kind, title, tab) =>
    (list || []).filter((x) => x.status === "Pending" && mine.has(x.worker)).forEach((x) => rows.push({ id: x._id, w: mine.get(x.worker), kind, title, tab, since: x.at || x.created || 0, rank: 3, service: x.service, areas: x.areas }));
  requests(d.skills, "skills", "Review the skill request", "skills");
  requests(d.areaRequests, "areas", "Review the area request", "location");
  return rows.sort((a, b) => a.rank - b.rank || (a.visit || 0) - (b.visit || 0) || a.since - b.since);
}

/** The profession's name in the language of the page. */
export function useTrade() {
  useTranslation(); // drawn again in the chosen language
  const { data: catalog } = useQuery({ queryKey: ["catalog"], queryFn: () => api.get("/catalog") });
  return (name) => said({ name, te: (catalog?.professions || []).find((x) => x._id === name)?.te });
}
/** A planned visit becomes due while the page is open. */
export function useMinute() {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 60000);
    return () => clearInterval(timer);
  }, []);
}
export const taskText = (t, trade, x) => t(x.title) + (x.service ? ": " + trade(x.service) : x.areas ? ": " + x.areas.join(", ") : "");
export function TaskPhoto({ x, d, size }) {
  return <Avatar name={x.w.name} size={size} photo={useProfilePhoto(workerDocuments(x.w, d.workerDocsByWorker?.[x.w._id], appFor(d, x.w)))} />;
}
export function VisitTime({ x }) {
  const { t } = useTranslation();
  if (!x.visit) return null;
  return (
    <span className="task-time" data-late={x.late || undefined}>
      <CalendarClock size={14} aria-hidden="true" />
      <span>{(x.late || x.now) && <b>{t(x.late ? "Overdue" : "Visit time reached")}</b>}<small>{when(x.visit)}</small></span>
    </span>
  );
}
export function CaughtUp() {
  const { t } = useTranslation();
  return (
    <div className="task-done" role="status">
      <CircleCheck size={30} aria-hidden="true" />
      <b>{t("You're all caught up!")}</b>
      <span>{t("No pending verification tasks at the moment.")}</span>
    </div>
  );
}

/** The four task cards. Each opens its own part of Applications. */
const TASK_COLORS = { documents: "amber", visits: "blue", decisions: "green", skills: "purple" };
export function TaskCards({ d }) {
  const tasks = agentTasks(d);
  return (
    <KpiGrid
      columns={4}
      items={TASK_KINDS.map(([id, label, Icon]) => ({
        key: id,
        label,
        value: tasks.filter((x) => x.kind === id).length,
        icon: Icon,
        color: TASK_COLORS[id] || "purple",
        to: "/agent/Applications?show=" + id,
      }))}
    />
  );
}

function TaskList({ rows, d, label, onOpen }) {
  const { t } = useTranslation();
  const trade = useTrade();
  return (
    <ul className="task-list" aria-label={t(label)}>
      {rows.map((x) => (
        <li key={x.kind + x.id}>
          <button type="button" className="task-row" data-kind={x.kind} onClick={() => onOpen(x.w._id, x.tab)}>
            <TaskPhoto x={x} d={d} size={36} />
            <span className="task-text"><b>{x.w.name}</b><small>{taskText(t, trade, x)}</small></span>
            <VisitTime x={x} />
            <ChevronRight size={17} aria-hidden="true" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Today's work and the visits of the coming days. */
export default function AgentTasks({ d, send }) {
  const { t } = useTranslation();
  const [openWorker, workerWindow] = useWorkerWindow(d, send);
  useMinute();
  const tasks = agentTasks(d);
  const today = tasks.filter((x) => !x.coming);
  const coming = tasks.filter((x) => x.coming);
  const low = window.innerHeight < 820; // an ordinary laptop screen
  const shown = low ? 4 : 5;
  const more = (all, some, query) => all.length > some && <Link className="ef-link" to={"/agent/Applications" + query}>{t("View all {{n}}", { n: all.length })}</Link>;
  return (
    <div className="ag-side">
      <Section title="Today's Tasks" icon={ListChecks} className="ag-tasks" actions={more(today, shown, "")}>
        {today.length ? <TaskList rows={today.slice(0, shown)} d={d} label="Today's Tasks" onOpen={openWorker} /> : tasks.length ? <p className="ef-muted">{t("Nothing to do today.")}</p> : <CaughtUp />}
      </Section>
      {tasks.length > 0 && (
        <Section title="Upcoming physical visits" icon={CalendarClock} actions={more(coming, low ? 2 : 3, "?show=visits")}>
          {coming.length ? <TaskList rows={coming.slice(0, low ? 2 : 3)} d={d} label="Upcoming physical visits" onOpen={openWorker} /> : <p className="ef-muted">{t("No visits are planned for the coming days.")}</p>}
        </Section>
      )}
      {workerWindow}
    </div>
  );
}
