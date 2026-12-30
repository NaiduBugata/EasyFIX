// The Agent's pages: Overview (today's work), Workers (the directory), Applications (AgentApplications.jsx) and Profile.
import { ring } from "../maps/mapConfig";
import { useMemo, useState } from "react";
import { Navigate, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { CircleDot, MapPin, MapPinned } from "lucide-react";
import CustomerProfile from "../CustomerProfile";
import MapView from "../MapView";
import { RATING_FILTERS, ratingMatches } from "../Rating";
import { MARKER } from "../maps/mapConfig";
import AgentTasks, { TASK_KINDS, TaskCards } from "./AgentTasks";
import { callName } from "./callName";
import WorkerFilterCards, { inWorkerFilter, isWorkerFilter } from "./WorkerFilters";
import { WorkerList } from "./WorkerGrid";
import { Section, Select } from "./ui";
import "./agent-portal.css";

export function AgentWorkers({ d, send }) {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const [rating, setRating] = useState("");
  const [sort, setSort] = useState("");
  const asked = params.get("show");
  const show = isWorkerFilter(asked) ? asked : "all";
  const choose = (id) => (setRating(""), setSort(""), setParams((p) => (id === "all" ? p.delete("show") : p.set("show", id), p), { replace: true }));
  const rated = show === "approved";
  // The tasks that this page once listed are in Applications now.
  if (asked === "requests" || TASK_KINDS.some((x) => x[0] === asked)) return <Navigate to={"/agent/Applications?show=" + (asked === "requests" ? "skills" : asked)} replace />;
  const rows = d.workers
    .filter((w) => inWorkerFilter(w, show) && (!rated || ratingMatches(w, rating)))
    .sort((a, b) => (!rated || !sort ? 0 : sort === "high" ? (b.rating ?? -1) - (a.rating ?? -1) : (a.rating ?? 9) - (b.rating ?? 9)));
  return (
    <div className="ef-page">
      <WorkerFilterCards workers={d.workers} value={show} onChange={choose} allNote="Assigned to you" />
      {rated && (
        <div className="ag-tools">
          <Select label={t("Rating")} all={t("All ratings")} value={rating} onChange={setRating} options={RATING_FILTERS.map(([k, x]) => [k, t(x)])} />
          <Select label={t("Sort")} all={t("Default order")} value={sort} onChange={setSort} options={[["high", t("Highest rated first")], ["low", t("Lowest rated first")]]} />
        </div>
      )}
      <div className="ag-results" key={show}>
        <WorkerList rows={rows} d={d} send={send} empty={d.workers.length ? "No workers to show here." : "No workers are assigned to you yet."} />
      </div>
    </div>
  );
}

// A ring of the given distance around a place, as a shape for the map.
// `own` is the Worker's own map: their areas and position, without the visits of an Agent.
export function CoverageMap({ d, km, areas, places, own = false }) {
  const { t } = useTranslation();
  const signature = JSON.stringify([km, places.map((x) => [x._id, x.location])]);
  const outlines = useMemo(() => (km ? places.map((x) => ({ name: x._id, shape: ring(x.location.coordinates, km) })) : []), [signature]);
  const points = [
    ...places.map((x) => ({ id: "area-" + x._id, location: x.location.coordinates, title: x._id, subtitle: [x.district, x.state].filter(Boolean).join(", "), color: MARKER.locality, shape: "pin" })),
    // Approved workers who share their position now, and addresses that still need a visit.
    ...d.workers.filter((w) => w.location?.coordinates).map((w) => ({ id: "worker-" + w._id, location: w.location.coordinates, self: own, title: own ? t("Your location") : w.name, subtitle: w.area, color: w.state === "busy" ? MARKER.busy : MARKER.worker })),
    ...(d.applications || []).filter((a) => !a.closed && !a.locked && a.physicalStatus !== "Verified" && a.location?.coordinates).map((a) => ({ id: "visit-" + a._id, location: a.location.coordinates, title: t("Visit") + ": " + (a.workerName || ""), subtitle: a.workerAddress, color: MARKER.booking, shape: "pin" })),
  ];
  return (
    <Section
      title="Service area"
      icon={MapPinned}
      className="ag-map"
      actions={
        <ul className="ag-where">
          {areas && <li><MapPin size={14} aria-hidden="true" /> {areas}</li>}
          {km && <li><CircleDot size={14} aria-hidden="true" /> {t("{{n}} km radius", { n: km })}</li>}
        </ul>
      }
    >
      {points.length ? (
        <MapView
          points={points}
          outlines={outlines}
          height={300}
          label={t("Service area")}
          legend={[
            { label: t("Locality"), color: MARKER.locality, shape: "pin" },
            ...(own
              ? [{ label: t("Your location"), color: MARKER.worker }]
              : [
                  { label: t("Visit"), color: MARKER.booking, shape: "pin" },
                  { label: t("Available worker"), color: MARKER.worker },
                  { label: t("Busy worker"), color: MARKER.busy },
                ]),
          ]}
        />
      ) : (
        <p className="ef-muted">{t("No map position is recorded for your localities.")}</p>
      )}
    </Section>
  );
}

export function AgentOverview({ d, send }) {
  const { t, i18n } = useTranslation();
  const te = i18n.language === "te";
  const { radiusKm: km, localities = [] } = d.coverage || {};
  const areas = localities.map((x) => (te && typeof x.te === "string" && x.te) || x._id).join(", ") || (d.assignedAreas || []).join(", ");
  return (
    <div className="ef-page">
      {/* The greeting is in the top bar; this names the page for screen readers. */}
      <h1 className="ag-hello">{t("Welcome back, {{name}}!", { name: callName(d.user.name) })}</h1>
      <TaskCards d={d} />
      <div className="ag-overview">
        <AgentTasks d={d} send={send} />
        <CoverageMap d={d} km={km} areas={areas} places={localities.filter((x) => x.location?.coordinates)} />
      </div>
    </div>
  );
}

export const AgentProfile = CustomerProfile;
