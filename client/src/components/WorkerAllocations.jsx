import { Dialog, Fields, Status } from "./admin/ui";
import { useTranslation } from "react-i18next";
import { useMemo, useState } from "react";
import { Button as B } from "./ui/button";
import { StoredDocPreview } from "./DocumentUploadField";

function fmtTime(ts) {
  return ts ? new Date(ts * 1000).toLocaleString() : "Never";
}

function fmtElapsed(nowTs, startTs) {
  if (!startTs) return "—";
  const diff = Math.max(0, Math.floor(nowTs - startTs));
  if (diff < 60) return `${diff}s`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ${Math.floor((diff % 3600) / 60)}m`;
  return `${Math.floor(diff / 86400)}d ${Math.floor((diff % 86400) / 3600)}h`;
}

export default function WorkerAllocations({ d, send }) {
  const { t } = useTranslation();
  const stats = d.allocationStats || {};
  const applications = d.applications || [];
  const workloads = d.agentWorkloads || [];
  const history = d.allocationHistory || [];
  const checks = d.checks || [];

  const [filters, setFilters] = useState({
    q: "",
    agent: "",
    locality: "",
    profession: "",
    status: "",
    alloc: "",
    dateFrom: "",
    dateTo: "",
    sortBy: "submittedAt",
    sortDir: "asc",
  });
  const [pageIdx, setPageIdx] = useState(0);
  const [selectedWorker, setSelectedWorker] = useState("");
  const [targetAgent, setTargetAgent] = useState("");
  const [reason, setReason] = useState("");

  const setFilter = (k, v) => {
    setFilters((f) => ({ ...f, [k]: v }));
    setPageIdx(0);
  };

  const localities = useMemo(
    () => [...new Set(applications.map((a) => a.locality).filter(Boolean))].sort(),
    [applications],
  );
  const professions = useMemo(
    () => [...new Set(applications.map((a) => a.profession).filter(Boolean))].sort(),
    [applications],
  );
  const statuses = useMemo(
    () => [...new Set(applications.map((a) => a.status).filter(Boolean))].sort(),
    [applications],
  );

  const filtered = useMemo(() => {
    const q = filters.q.trim().toLowerCase();
    const fromTs = filters.dateFrom ? Date.parse(filters.dateFrom + "T00:00:00+05:30") / 1000 : 0;
    const toTs = filters.dateTo ? Date.parse(filters.dateTo + "T23:59:59+05:30") / 1000 : 0;
    const rows = applications.filter((a) => {
      if (filters.agent === "__unassigned__" && a.agent) return false;
      if (filters.agent && filters.agent !== "__unassigned__" && a.agent !== filters.agent) return false;
      if (filters.locality && a.locality !== filters.locality) return false;
      if (filters.profession && a.profession !== filters.profession) return false;
      if (filters.status && a.status !== filters.status) return false;
      if (filters.alloc === "allocated" && !a.agent) return false;
      if (filters.alloc === "unassigned" && a.agent) return false;
      const subTs = a.submittedAt || a.at || 0;
      if (fromTs && subTs < fromTs) return false;
      if (toTs && subTs > toTs) return false;
      if (q) {
        const hay = [
          a._id,
          a.worker,
          a.workerName,
          a.workerPhone,
          a.profession,
          a.city,
          a.locality,
          a.agentName,
          a.agent,
          a.allocationReason,
          a.status,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    rows.sort((a, b) => {
      const k = filters.sortBy;
      const va = a[k] ?? "";
      const vb = b[k] ?? "";
      const cmp = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb));
      return filters.sortDir === "desc" ? -cmp : cmp;
    });
    return rows;
  }, [applications, filters]);

  const pageSize = 10;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(pageIdx, pageCount - 1);
  const pageRows = filtered.slice(safePage * pageSize, (safePage + 1) * pageSize);

  const selected = useMemo(
    () => applications.find((a) => a.worker === selectedWorker) || null,
    [applications, selectedWorker],
  );

  const eligibleForSelected = useMemo(() => {
    if (!selected) return [];
    return workloads.filter(
      (ag) => ag.active && (ag.localities || []).includes(selected.locality),
    );
  }, [selected, workloads]);

  const selectedHistory = useMemo(
    () => (selected ? history.filter((h) => h.worker === selected.worker) : []),
    [history, selected],
  );
  const selectedChecks = useMemo(
    () => (selected ? checks.filter((c) => c.worker === selected.worker) : []),
    [checks, selected],
  );

  return (
    <div className="space-y-6">
      <div className="gridCards">
        {[
          ["Total worker applications", stats.totalApplications ?? applications.length],
          ["Allocated applications", stats.allocatedApplications ?? 0],
          ["Unassigned applications", stats.unassignedApplications ?? 0],
          ["Pending verifications", stats.pendingVerifications ?? 0],
          ["Document verification pending", stats.pendingDocument ?? 0],
          ["Physical verification pending", stats.pendingPhysical ?? 0],
          ["Correction-required", stats.correctionRequired ?? 0],
          ["Approved applications", stats.approved ?? 0],
          ["Rejected applications", stats.rejected ?? 0],
          ["Available agents", stats.availableAgents ?? 0],
          ["Agents with pending", stats.occupiedAgents ?? 0],
        ].map(([label, val]) => (
          <article key={label}>
            <small>{label}</small>
            <h2>{val}</h2>
          </article>
        ))}
      </div>

      {(stats.unassignedApplications || 0) > 0 && (
        <article className="flex flex-wrap items-center justify-between gap-3">
          <p>{stats.unassignedApplications}{" "}{t("application(s) currently awaiting agent allocation.")}</p>
          <B onClick={() => send("action/self", { action: "RetryAllocation" })}>
            {t("Retry automatic allocation")}
          </B>
        </article>
      )}

      <article className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2>{t("Worker Allocation Table")}</h2>
          {filters.agent && (
            <button
              type="button"
              className="text-sm underline"
              onClick={() => setFilter("agent", "")}
            >
              {t("Clear agent filter")}
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <input
            aria-label={t("Search allocations")}
            placeholder={t("Search ID, worker, phone, agent, reason")}
            value={filters.q}
            onChange={(e) => setFilter("q", e.target.value)}
          />
          <select aria-label={t("Filter by agent")} value={filters.agent} onChange={(e) => setFilter("agent", e.target.value)}>
            <option value="">{t("All agents")}</option>
            <option value="__unassigned__">{t("Unassigned only")}</option>
            {workloads.map((ag) => (
              <option key={ag.agent} value={ag.agent}>{ag.name} ({ag.agent})</option>
            ))}
          </select>
          <select aria-label={t("Filter by locality")} value={filters.locality} onChange={(e) => setFilter("locality", e.target.value)}>
            <option value="">{t("All localities")}</option>
            {localities.map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
          <select aria-label={t("Filter by profession")} value={filters.profession} onChange={(e) => setFilter("profession", e.target.value)}>
            <option value="">{t("All professions")}</option>
            {professions.map((pr) => (
              <option key={pr}>{pr}</option>
            ))}
          </select>
          <select aria-label={t("Filter by verification status")} value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>
            <option value="">{t("All statuses")}</option>
            {statuses.map((st) => (
              <option key={st}>{st}</option>
            ))}
          </select>
          <select aria-label={t("Filter by allocation status")} value={filters.alloc} onChange={(e) => setFilter("alloc", e.target.value)}>
            <option value="">{t("All allocation states")}</option>
            <option value="allocated">{t("Allocated")}</option>
            <option value="unassigned">{t("Unassigned")}</option>
          </select>
          <input type="date" aria-label={t("Submitted from date")} value={filters.dateFrom} onChange={(e) => setFilter("dateFrom", e.target.value)} />
          <input type="date" aria-label={t("Submitted to date")} value={filters.dateTo} onChange={(e) => setFilter("dateTo", e.target.value)} />
          <select aria-label={t("Sort by")} value={filters.sortBy} onChange={(e) => setFilter("sortBy", e.target.value)}>
            <option value="submittedAt">{t("Sort: Submission time")}</option>
            <option value="allocatedAt">{t("Sort: Allocation time")}</option>
            <option value="updatedAt">{t("Sort: Last updated")}</option>
            <option value="workerName">{t("Sort: Worker name")}</option>
            <option value="status">{t("Sort: Status")}</option>
          </select>
          <select aria-label={t("Sort direction")} value={filters.sortDir} onChange={(e) => setFilter("sortDir", e.target.value)}>
            <option value="asc">{t("Ascending")}</option>
            <option value="desc">{t("Descending")}</option>
          </select>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  "Application ID",
                  "Worker",
                  "Mobile",
                  "Profession",
                  "City & Locality",
                  "Registered",
                  "Assigned Agent",
                  "Agent ID",
                  "Allocated",
                  "Method",
                  "Allocation Reason",
                  "Documents",
                  "Live Selfie",
                  "Status",
                  "Elapsed",
                  "Last Updated",
                  "Actions",
                ].map((h) => (
                  <th key={h} className="whitespace-nowrap pr-3 py-2">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.length ? (
                pageRows.map((a) => (
                  <tr key={a._id} className="border-t">
                    <td className="pr-3 py-2">{a._id}</td>
                    <td className="pr-3 py-2">{a.workerName || a.worker}</td>
                    <td className="pr-3 py-2">{a.workerPhone || "N/A"}</td>
                    <td className="pr-3 py-2">{a.profession || "N/A"}</td>
                    <td className="pr-3 py-2">{a.city ? `${a.city}, ${a.locality}` : a.locality}</td>
                    <td className="pr-3 py-2 whitespace-nowrap">{fmtTime(a.submittedAt || a.at)}</td>
                    <td className="pr-3 py-2 font-medium">{a.agentName || "Unassigned"}</td>
                    <td className="pr-3 py-2">{a.agent || "—"}</td>
                    <td className="pr-3 py-2 whitespace-nowrap">{a.allocatedAt ? fmtTime(a.allocatedAt) : t("Unassigned")}</td>
                    <td className="pr-3 py-2">{a.allocationMethod === "manual" ? t("Manual") : a.agent ? "Automatic" : "Unassigned"}</td>
                    <td className="pr-3 py-2">{a.allocationReason || "—"}</td>
                    <td className="pr-3 py-2 whitespace-nowrap">
                      {a.documentChecklist
                        ? `${a.documentChecklist.verified}/${a.documentChecklist.total}, ${a.documentStatus}`
                        : a.documentStatus}
                    </td>
                    <td className="pr-3 py-2 whitespace-nowrap">
                      {a.documentChecklist?.selfieStatus || "N/A"}
                    </td>
                    <td className="pr-3 py-2">{a.status}</td>
                    <td className="pr-3 py-2">{fmtElapsed(d.time, a.allocatedAt)}</td>
                    <td className="pr-3 py-2 whitespace-nowrap">{fmtTime(a.updatedAt || a.at)}</td>
                    <td className="pr-3 py-2 space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        className="underline"
                        onClick={() => {
                          setSelectedWorker(a.worker);
                          setTargetAgent("");
                          setReason("");
                        }}
                      >
                        {t("Inspect")}
                      </button>
                      {!a.agent && !a.closed && (
                        <button
                          type="button"
                          className="underline"
                          onClick={() => send("action/" + a.worker, { action: "RetryAllocation" })}
                        >
                          {t("Retry")}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={17} className="py-4">{t("No matching worker applications.")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <footer className="flex flex-wrap justify-between items-center gap-2 text-sm">
          <button type="button" disabled={safePage === 0} onClick={() => setPageIdx(safePage - 1)}>
            {t("Previous")}
          </button>
          <span>{filtered.length}{" "}{t("records. Page")}{" "}{safePage + 1} / {pageCount}</span>
          <button type="button" disabled={safePage + 1 >= pageCount} onClick={() => setPageIdx(safePage + 1)}>
            {t("Next")}
          </button>
        </footer>
      </article>

      {selected && (
        <Dialog open onClose={() => setSelectedWorker("")} size="lg" title={selected.workerName || selected.worker} subtitle="Allocation details">
          <Fields
            columns={3}
            missing="—"
            items={[
              ["Application ID", selected._id],
              ["Locality", selected.locality],
              ["Status", <Status value={selected.status} />],
              ["Documents", selected.documentChecklist ? `${selected.documentStatus} (${selected.documentChecklist.verified} of ${selected.documentChecklist.total})` : selected.documentStatus],
              ["Site visit", selected.physicalStatus],
              ["Live selfie", selected.documentChecklist?.selfieStatus],
              ["PAN", selected.panMasked],
              ["Aadhaar", selected.aadhaarMasked],
              ["Consent", selected.consent?.accepted ? "Recorded" : null],
              ["Assigned agent", selected.agentName ? `${selected.agentName} (${selected.agent})` : "Unassigned"],
              ["Allocated", selected.allocatedAt ? fmtTime(selected.allocatedAt) : null],
              ["Allocation reason", selected.allocationReason],
            ]}
          />
          {!!(d.workerDocsByWorker?.[selected.worker] || []).filter((x) => !x.archived).length && (
            <div className="space-y-2 border rounded p-3">
              <h3>{t("Submitted Documents & Verification Status")}</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {(d.workerDocsByWorker[selected.worker] || [])
                  .filter((x) => !x.archived)
                  .map((doc) => (
                    <div key={doc._id} className="border rounded p-2 text-sm space-y-1">
                      <div className="flex justify-between gap-2">
                        <strong>
                          {doc.label}
                          {doc.subtype ? ` (${doc.subtype})` : ""}
                        </strong>
                        <span className="px-2 py-0.5 rounded bg-mist text-xs">
                          {doc.verificationStatus || doc.status}
                        </span>
                      </div>
                      {doc.remarks && <p className="text-xs text-amber-800">{t("Reason:")}{" "}{doc.remarks}</p>}
                      <StoredDocPreview doc={doc} />
                    </div>
                  ))}
              </div>
            </div>
          )}

          <div>
            <h3>{t("Eligible agents & workloads captured at allocation time")}</h3>
            {(selected.allocationCandidates || []).length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr>
                      <th className="pr-3 py-1">{t("Agent")}</th>
                      <th className="pr-3 py-1">{t("Agent ID")}</th>
                      <th className="pr-3 py-1">{t("Unresolved at allocation")}</th>
                      <th className="pr-3 py-1">{t("Previous allocation time")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {selected.allocationCandidates.map((c, idx) => (
                      <tr key={c.agent + idx} className="border-t">
                        <td className="pr-3 py-1">{c.name || c.agent}</td>
                        <td className="pr-3 py-1">{c.agent}</td>
                        <td className="pr-3 py-1">{c.unresolvedCount}</td>
                        <td className="pr-3 py-1">{c.lastAllocatedAt ? fmtTime(c.lastAllocatedAt) : t("Never assigned")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p>{t("No eligible agents recorded for this allocation event.")}</p>
            )}
          </div>

          {!selected.closed && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!targetAgent) return;
                send(
                  "action/" + selected.worker,
                  {
                    action: selected.agent ? "Reallocate" : "Allocate",
                    text: targetAgent,
                    reason,
                  },
                  () => {
                    setTargetAgent("");
                    setReason("");
                  },
                );
              }}
            >
              <h3>{selected.agent ? t("Manual Reassignment") : t("Manual Allocation")}</h3>
              <label>
                {t("Eligible active agents for")}{" "}{selected.locality}
                <select
                  required
                  value={targetAgent}
                  onChange={(e) => setTargetAgent(e.target.value)}
                >
                  <option value="">{t("Choose eligible agent")}</option>
                  {eligibleForSelected
                    .filter((ag) => ag.agent !== selected.agent)
                    .map((ag) => (
                      <option key={ag.agent} value={ag.agent}>
                        {ag.name} ({ag.agent}{t("), unresolved:")}{" "}{ag.unresolved}{t(", last:")}{" "}{ag.lastAllocatedAt ? fmtTime(ag.lastAllocatedAt) : t("Never")}
                      </option>
                    ))}
                </select>
              </label>
              <input
                required={Boolean(selected.agent)}
                placeholder={selected.agent ? t("Reassignment reason (required)") : t("Allocation reason")}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              <div className="flex flex-wrap gap-2">
                <B>{selected.agent ? "Confirm reassignment" : "Confirm allocation"}</B>
                {!selected.agent && (
                  <B type="button" onClick={() => send("action/" + selected.worker, { action: "RetryAllocation" })}>
                    {t("Retry automatic allocation")}
                  </B>
                )}
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <h3>{t("Allocation & Reassignment History")}</h3>
              {selectedHistory.length ? (
                selectedHistory.map((h) => (
                  <p key={h._id} className="text-sm">
                    {fmtTime(h.at)}: {h.method}, {h.agentName || "Unassigned"} {h.previousAgent ? `(from ${h.previousAgent})` : ""}. {h.reason}
                  </p>
                ))
              ) : (
                <p className="text-sm">{t("No allocation history records.")}</p>
              )}
            </div>
            <div>
              <h3>{t("Verification Progress History")}</h3>
              {(selected.history || []).map((h, i) => (
                <p key={"vh" + i} className="text-sm">
                  {fmtTime(h.at)}: {h.stage || h.status}. {h.remarks}
                </p>
              ))}
              {selectedChecks.map((c) => (
                <p key={c._id} className="text-sm">
                  {fmtTime(c.at)}: {c.action}. {c.remarks}
                </p>
              ))}
            </div>
          </div>
        </Dialog>
      )}

      <article className="space-y-3">
        <h2>{t("Agent Workload Monitoring")}</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  "Agent",
                  "Agent ID",
                  "Assigned Localities",
                  "Total Allocated",
                  "Unresolved",
                  "Pending Docs",
                  "Pending Physical",
                  "Correction",
                  "Approved",
                  "Rejected",
                  "Last Allocation",
                  "Account",
                  "Workload Status",
                  "Applications",
                ].map((h) => (
                  <th key={h} className="whitespace-nowrap pr-3 py-2">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {workloads.map((ag) => (
                <tr key={ag.agent} className="border-t">
                  <td className="pr-3 py-2">{ag.name}</td>
                  <td className="pr-3 py-2">{ag.agent}</td>
                  <td className="pr-3 py-2">{(ag.localities || []).join(", ") || "None"}</td>
                  <td className="pr-3 py-2">{ag.totalAllocated}</td>
                  <td className="pr-3 py-2">{ag.unresolved}</td>
                  <td className="pr-3 py-2">{ag.pendingDocument}</td>
                  <td className="pr-3 py-2">{ag.pendingPhysical}</td>
                  <td className="pr-3 py-2">{ag.correctionRequired}</td>
                  <td className="pr-3 py-2">{ag.approved}</td>
                  <td className="pr-3 py-2">{ag.rejected}</td>
                  <td className="pr-3 py-2 whitespace-nowrap">{ag.lastAllocatedAt ? fmtTime(ag.lastAllocatedAt) : t("Never")}</td>
                  <td className="pr-3 py-2">{ag.active ? t("Active") : t("Suspended")}</td>
                  <td className="pr-3 py-2 font-medium">{ag.workloadStatus}</td>
                  <td className="pr-3 py-2">
                    <button
                      type="button"
                      className="underline"
                      onClick={() => setFilter("agent", ag.agent)}
                    >
                      {t("View allocated")}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>
    </div>
  );
}
