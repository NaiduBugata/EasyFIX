// Applications: the queue of everything that waits for the agent. What is decided leaves it and stays in Workers.
import { useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { ArrowRight, BadgeCheck, CalendarCheck, FileSearch, Inbox, Wrench } from "lucide-react";
import { CaughtUp, TaskPhoto, VisitTime, agentTasks, taskText, useMinute, useTrade } from "./AgentTasks";
import { useWorkerWindow } from "./WorkerGrid";
import { Empty, when } from "./ui";
import "./agent-portal.css";

const FILTERS = [
  ["all", "All Applications", Inbox],
  ["documents", "Document Review", FileSearch],
  ["visits", "Physical Verification", CalendarCheck],
  ["decisions", "Final Approval", BadgeCheck],
  ["skills", "Skill Requests", Wrench],
];
const STAGES = ["documents", "visits", "decisions"];

function Application({ x, d, onOpen }) {
  const { t } = useTranslation();
  const trade = useTrade();
  const at = STAGES.indexOf(x.kind);
  const stage = t(at < 0 ? (x.kind === "skills" ? "Skill Requests" : "Service area requests") : FILTERS[at + 1][1]);
  return (
    <li>
      <button type="button" className="ap-card" data-kind={x.kind} onClick={onOpen}>
        <span className="ap-who">
          <TaskPhoto x={x} d={d} size={42} />
          <span className="task-text"><b>{x.w.name}</b>{x.since > 0 && <small>{t("Submitted")}: {when(x.since)}</small>}</span>
        </span>
        <span className="ap-stage">
          <b>{at < 0 ? stage : t("Step {{n}} of 3", { n: at + 1 }) + ": " + stage}</b>
          {at >= 0 && <span className="ap-steps" aria-hidden="true">{STAGES.map((id, i) => <i key={id} data-state={i < at ? "done" : i === at ? "now" : undefined} />)}</span>}
          <VisitTime x={x} />
        </span>
        <span className="ap-next">{taskText(t, trade, x)} <ArrowRight size={15} aria-hidden="true" /></span>
      </button>
    </li>
  );
}

export default function AgentApplications({ d, send }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [openWorker, workerWindow] = useWorkerWindow(d, send);
  useMinute();
  const asked = params.get("show");
  const show = FILTERS.some((x) => x[0] === asked) ? asked : "all";
  const tasks = agentTasks(d);
  const rows = show === "all" ? tasks : tasks.filter((x) => x.kind === show);
  return (
    <div className="ef-page">
      <div className="ap-filters" role="group" aria-label={t("Show applications")}>
        {FILTERS.map(([id, label, Icon]) => (
          <button key={id} type="button" data-kind={id} aria-pressed={show === id} onClick={() => setParams((p) => (id === "all" ? p.delete("show") : p.set("show", id), p), { replace: true })}>
            <Icon size={17} aria-hidden="true" /> <span>{t(label)}</span> <b>{id === "all" ? tasks.length : tasks.filter((x) => x.kind === id).length}</b>
          </button>
        ))}
      </div>
      <div className="ag-results" key={show}>
        {rows.length ? (
          <ul className="ap-grid" aria-label={t("Applications")}>
            {rows.map((x) => <Application key={x.kind + x.id} x={x} d={d} onOpen={() => openWorker(x.w._id, x.tab)} />)}
          </ul>
        ) : tasks.length ? <Empty title={t("Nothing is waiting in this step.")} /> : <CaughtUp />}
      </div>
      {workerWindow}
    </div>
  );
}
