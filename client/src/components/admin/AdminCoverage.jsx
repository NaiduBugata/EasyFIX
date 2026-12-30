// Admin allocation workspace: agents, their localities and the worker applications they receive.
import { useState } from "react";
import i18n from "i18next";
import { useTranslation } from "react-i18next";
import { MapPin, Users } from "lucide-react";
import { AgentDetails } from "./AdminAgents";
import { LocationDetails } from "./ServiceLocations";
import { adminBase } from "../../services/portal";
import { APPLICATION_OPTIONS, inApplicationGroup } from "./groups";
import { useHashRecord, useRouteFilters, useRouteValue } from "./route";
import { WorkerDetails, agentLabel } from "./AdminWorkers";
import {
  Metrics, PageHeader, RecordCards, SearchBox, Section, Select, Status, Tabs, Toolbar,
  matches, uniq, when,
} from "./ui";

// Shown status for an application: an agent id with no resolvable name is reported as such, never as "Unassigned".
const allocationState = (d, a) => {
  if (a.closed) return a.status === "Approved" ? "Closed: approved" : i18n.t("Closed:") + " " + String(a.status || "closed").toLowerCase();
  if (!a.agent) return "Unassigned";
  return (d.accounts || []).some((x) => x._id === a.agent) ? "Allocated" : "Agent record missing";
};
const method = (h) => (h.method === "manual" ? "Manual" : h.method === "retained" ? "Retained" : h.method === "retry" ? "Retry" : h.agent ? "Automatic" : "Unassigned");

// ---------------- Worker Allocations ----------------
export function AdminAllocations({ d, send }) {
  const { t } = useTranslation();
  const [tab, setTab] = useRouteValue("tab", "overview");
  const [place, setPlace] = useState(null);
  const [q, setQ] = useState("");
  const [f, setF] = useRouteFilters({ agent: "", area: "", status: "", group: "", load: "" });
  const [openId, setOpen] = useHashRecord("worker");
  const [agentId, setAgentId] = useState(null);
  const agentOf = (id) => (d.accounts || []).find((a) => a._id === id && a.role === "agent");
  const apps = d.applications || [];
  const s = d.allocationStats || {};
  const here = (id, more = "") => adminBase() + "/Worker%20Allocations?tab=" + id + more;
  const wname = (id, fb) => (d.workers || []).find((w) => w._id === id)?.name || fb || "Worker record not found";
  const rows = apps.filter(
    (a) =>
      inApplicationGroup(a, f.group) &&
      (!f.agent || (f.agent === "__none__" ? !a.agent : a.agent === f.agent)) &&
      (!f.area || a.locality === f.area) &&
      (!f.status || a.status === f.status) &&
      matches(q, a.workerName, wname(a.worker), a.locality, a.profession, agentLabel(d, a.agent, a.agentName)),
  );
  const missing = apps.filter((a) => a.agent && !(d.accounts || []).some((x) => x._id === a.agent));
  const appCols = [
    { key: "worker", label: "Worker", slot: "title", sort: (a) => a.workerName || wname(a.worker), render: (a) => a.workerName || wname(a.worker) },
    { key: "prof", label: "Profession", slot: "subtitle", sort: (a) => a.profession || "", render: (a) => a.profession || "—" },
    { key: "loc", label: "Locality", sort: (a) => a.locality, render: (a) => a.locality },
    { key: "agent", label: "Assigned agent", sort: (a) => agentLabel(d, a.agent, a.agentName), render: (a) => agentLabel(d, a.agent, a.agentName) },
    { key: "status", label: "Application", slot: "tag", sort: (a) => a.status, render: (a) => <Status value={a.status} /> },
    { key: "alloc", more: true, label: "Allocation", slot: "tag", render: (a) => <Status value={allocationState(d, a)} tone={a.agent ? (allocationState(d, a) === "Agent record missing" ? "danger" : "info") : a.closed ? "neutral" : "warning"} /> },
    { key: "at", more: true, label: "Allocated", sort: (a) => a.allocatedAt || 0, render: (a) => (a.allocatedAt ? when(a.allocatedAt) : "—") },
  ];
  const tabs = [
    {
      id: "overview",
      label: "Allocation Overview",
      render: () => (
        <>
          <Section title="Applications">
            <Metrics
              items={[
                { label: "Total applications", value: s.totalApplications ?? apps.length, tone: "lavender", to: here("applications") },
                { label: "Allocated", value: s.allocatedApplications ?? 0, tone: "steel", to: here("applications", "&group=allocated") },
                { label: "Unassigned", value: s.unassignedApplications ?? 0, to: here("unassigned") },
                { label: "Open verifications", value: s.pendingVerifications ?? 0, to: here("applications", "&group=open") },
              ]}
            />
          </Section>
          <Section title="Verification progress">
            <Metrics
              items={[
                { label: "Pending documents", value: s.pendingDocument ?? 0, to: here("applications", "&group=documents") },
                { label: "Pending physical", value: s.pendingPhysical ?? 0, to: here("applications", "&group=physical") },
                { label: "Correction required", value: s.correctionRequired ?? 0, to: here("applications", "&group=correction") },
                { label: "Approved", value: s.approved ?? 0, tone: "sage", to: here("applications", "&group=approved") },
                { label: "Rejected", value: s.rejected ?? 0, to: here("applications", "&group=rejected") },
              ]}
            />
          </Section>
          <Section title="Agents">
            <Metrics
              items={[
                { label: "Available agents", value: s.availableAgents ?? 0, tone: "sage", to: here("workload", "&load=Available") },
                { label: "Occupied agents", value: s.occupiedAgents ?? 0, tone: "steel", to: here("workload", "&load=Occupied") },
              ]}
            />
          </Section>
          {!!missing.length && (
            <p className="ef-note" data-tone="warning">
              {missing.length}{" "}{t("application")}{missing.length > 1 ? "s reference" : " references"}{" "}{t("an agent account that no longer exists. They are shown as \"Agent record missing\" rather than Unassigned. Reassign them from the worker profile.")}
            </p>
          )}
        </>
      ),
    },
    {
      id: "applications",
      label: "Worker Applications",
      badge: apps.length,
      render: () => (
        <>
          <Toolbar onReset={() => (setQ(""), setF({}))} resetDisabled={!q && !Object.values(f).some(Boolean)}>
            <SearchBox value={q} onChange={setQ} label="Search allocations" placeholder="Search worker, locality or agent" />
            <Select label="Filter by agent" all="All agents" value={f.agent} onChange={(v) => setF({ ...f, agent: v })} options={[["__none__", "Unassigned only"], ...(d.accounts || []).filter((a) => a.role === "agent").map((a) => [a._id, a.name])]} />
            <Select label="Locality" all="All localities" value={f.area} onChange={(v) => setF({ ...f, area: v })} options={uniq(apps.map((a) => a.locality))} />
            <Select label="Application status" all="All statuses" value={f.status} onChange={(v) => setF({ ...f, status: v })} options={uniq(apps.map((a) => a.status))} />
            <Select label="Progress" all="All applications" value={f.group} onChange={(v) => setF({ ...f, group: v })} options={APPLICATION_OPTIONS} />
          </Toolbar>
          <RecordCards caption="Worker applications" avatar={(a) => a.workerName || wname(a.worker)} rows={rows.map((a) => ({ ...a, _rowId: "app-" + a.worker }))} columns={appCols} onOpen={(a) => setOpen(a.worker)} rowLabel={(a) => i18n.t("Inspect") + " " + (a.workerName || "")} initialSort={{ key: "at", dir: "desc" }} />
        </>
      ),
    },
    {
      id: "unassigned",
      label: "Unassigned",
      badge: apps.filter((a) => !a.agent && !a.closed).length,
      render: () => <RecordCards caption="Unassigned applications" avatar={(a) => a.workerName || wname(a.worker)} rowLabel={(a) => i18n.t("Inspect") + " " + (a.workerName || "")} empty="Every open application has an agent." rows={apps.filter((a) => !a.agent && !a.closed)} columns={appCols} onOpen={(a) => setOpen(a.worker)} />,
    },
    {
      id: "workload",
      label: "Agent Workload",
      render: () => (
        <>
        <Toolbar onReset={() => setF({})} resetDisabled={!f.load}>
          <Select label="Status" all="All statuses" value={f.load} onChange={(v) => setF({ ...f, load: v })} options={["Available", "Occupied", "Inactive"]} />
        </Toolbar>
        <RecordCards
          caption="Agent workload"
          avatar={(w) => w.name}
          onOpen={(w) => (agentOf(w.agent) ? setAgentId(w.agent) : false)}
          rowLabel={(w) => i18n.t("Open agent") + " " + w.name}
          empty="No agent workload recorded."
          rows={(d.agentWorkloads || []).filter((w) => !f.load || w.workloadStatus === f.load).map((w) => ({ ...w, _id: w.agent }))}
          initialSort={{ key: "unresolved", dir: "desc" }}
          columns={[
            { key: "name", label: "Agent", slot: "title", sort: (w) => w.name, render: (w) => w.name },
            { key: "loc", label: "Localities", slot: "subtitle", render: (w) => w.localities.join(", ") || "None" },
            { key: "total", label: "Allocated", slot: "stat", sort: (w) => w.totalAllocated, render: (w) => w.totalAllocated },
            { key: "unresolved", label: "Unresolved", slot: "stat", sort: (w) => w.unresolved, render: (w) => w.unresolved },
            { key: "pd", more: true, label: "Pending documents", align: "right", render: (w) => w.pendingDocument },
            { key: "pp", more: true, label: "Pending physical", align: "right", render: (w) => w.pendingPhysical },
            { key: "done", label: "Approved", slot: "stat", render: (w) => w.approved },
            { key: "last", more: true, label: "Last allocation", sort: (w) => w.lastAllocatedAt, render: (w) => (w.lastAllocatedAt ? when(w.lastAllocatedAt) : "Never") },
            { key: "st", label: "Status", slot: "tag", render: (w) => <Status value={w.workloadStatus} tone={w.workloadStatus === "Available" ? "success" : w.workloadStatus === "Occupied" ? "info" : "neutral"} /> },
          ]}
        />
        </>
      ),
    },
    {
      id: "localities",
      label: "Locality Assignments",
      render: () => (
        <RecordCards
          caption="Locality assignments"
          icon={MapPin}
          onOpen={(x) => setPlace(x._id)}
          rowLabel={(x) => i18n.t("Open the agents of") + " " + x._id}
          empty="No service location has been added yet."
          rows={(d.areas || []).map((x) => ({ ...x, agents: (d.agentAssignments || []).filter((a) => a.locality === x._id && a.active !== false).map((a) => agentLabel(d, a.agent)) }))}
          initialSort={{ key: "agents", dir: "asc" }}
          columns={[
            { key: "name", label: "Locality", slot: "title", sort: (x) => x._id, render: (x) => x._id },
            { key: "where", more: true, label: "District", render: (x) => [x.district || x.city, x.state].filter(Boolean).join(", ") },
            { key: "agents", label: "Agents", sort: (x) => x.agents.length, render: (x) => x.agents.length },
            { key: "names", label: "Assigned", slot: "subtitle", render: (x) => x.agents.join(", ") || i18n.t("No agent is assigned. New workers here wait for one.") },
            { key: "st", label: "Status", slot: "tag", render: (x) => <Status value={x.active === false ? "Inactive" : "Active"} /> },
          ]}
        />
      ),
    },
    {
      id: "history",
      label: "Allocation History",
      render: () => (
        <RecordCards
          caption="Allocation history"
          avatar={(h) => wname(h.worker, h.workerName)}
          empty="No allocations recorded yet."
          detail={{ eyebrow: "Allocation record", icon: Users }}
          rows={d.allocationHistory || []}
          initialSort={{ key: "at", dir: "desc" }}
          columns={[
            { key: "at", label: "Time", sort: (h) => h.at, render: (h) => when(h.at) },
            { key: "worker", label: "Worker", slot: "title", sort: (h) => wname(h.worker, h.workerName), render: (h) => wname(h.worker, h.workerName) },
            { key: "loc", label: "Locality", slot: "subtitle", render: (h) => h.locality },
            { key: "agent", label: "Agent", render: (h) => (h.agent ? agentLabel(d, h.agent, h.agentName) : "Unassigned") },
            { key: "prev", more: true, label: "Previous agent", render: (h) => (h.previousAgent && h.previousAgent !== h.agent ? agentLabel(d, h.previousAgent) : "—") },
            { key: "method", more: true, label: "Method", render: method },
            { key: "reason", more: true, label: "Reason", slot: "text", render: (h) => h.reason || "—" },
          ]}
          onOpen={(h) => ((d.workers || []).some((w) => w._id === h.worker) ? setOpen(h.worker) : false)}
          rowLabel={(h) => i18n.t("Open allocation of") + " " + wname(h.worker, h.workerName)}
        />
      ),
    },
  ];
  const open = openId && (d.workers || []).find((w) => w._id === openId);
  return (
    <>
      <PageHeader title={{ workload: "Agent Workload", localities: "Locality Assignments", applications: "Worker Allocations" }[tab] || "Agent Allocations"} description="How worker applications are allocated to verification agents." />
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Allocation sections" />
      {open && <WorkerDetails w={open} d={d} send={send} onClose={() => setOpen(null)} initialTab="allocation" />}
      {place && <LocationDetails id={place} d={d} send={send} initialTab="agents" onClose={() => setPlace(null)} />}
      {agentId && agentOf(agentId) && <AgentDetails a={agentOf(agentId)} d={d} send={send} onClose={() => setAgentId(null)} />}
    </>
  );
}
