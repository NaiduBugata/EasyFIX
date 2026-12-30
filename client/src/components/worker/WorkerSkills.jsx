// What the Worker may do and where: approved professions, service areas on the map, and requests for more of either.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { MapPin, Plus, Wrench } from "lucide-react";
import { CoverageMap } from "../admin/AgentPortal";
import { jobTitle } from "../catalogPrice";
import { Dialog, Fields, RecordCards, Section, Status } from "../admin/ui";

/** Localities to tick, with a search box once there are many. */
function AreaChoice({ label, areas, chosen = [] }) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState(chosen);
  const [q, setQ] = useState("");
  const box = useRef(null);
  useEffect(() => {
    const form = box.current?.form;
    const reset = () => setPicked(chosen);
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, []);
  return (
    <fieldset ref={box} className="area-choice ef-span">
      <legend>{t(label)}</legend>
      {areas.length > 12 && <input type="search" aria-label={t("Search locality")} placeholder={t("Search locality")} value={q} onChange={(e) => setQ(e.target.value)} />}
      {!areas.length && <p className="ef-muted">{t("You already serve every available locality.")}</p>}
      <div>
        {areas.map((x) => (
          <label key={x} hidden={!x.toLowerCase().includes(q.trim().toLowerCase())}>
            <input type="checkbox" name="areas" value={x} required={!picked.length} checked={picked.includes(x)} onChange={(e) => setPicked(e.target.checked ? [...picked, x] : picked.filter((y) => y !== x))} />
            {x}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export default function WorkerSkills({ d, catalog, send }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState("");
  const w = d.workers?.[0] || {};
  const skills = d.skills || [];
  const areas = w.areas?.length ? w.areas : w.verified ? [w.area] : [];
  const { radiusKm, localities = [] } = d.coverage || {};
  const approved = [...new Set([w.requested, ...(w.skills || []), ...skills.filter((x) => x.status === "Approved").map((x) => x.service)].filter(Boolean))];
  const close = () => setOpen("");
  const more = (kind, label) => w.verified && <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setOpen(kind)}><Plus size={15} aria-hidden="true" /> {t(label)}</button>;
  const footer = (label) => (
    <>
      <button type="button" className="ef-btn ef-btn-secondary" onClick={close}>{t("Cancel")}</button>
      <button type="submit" form="wk-request" className="ef-btn ef-btn-primary">{t(label)}</button>
    </>
  );
  return (
    <div className="wk-skills">
      <div className="ef-split">
        <Section title="Approved professions" icon={Wrench} actions={more("skill", "Request another profession")}>
          {w.verified ? (
            <ul className="wk-trades">
              {approved.map((x) => {
                const on = (w.skills || []).includes(x);
                return (
                  <li key={x}>
                    <b>{x}</b>
                    <Status value={on ? "Active" : "Inactive"} />
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => send("action/self", { action: on ? "Disable" : "Enable", text: x })}>{t(on ? "Disable" : "Enable")}</button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="ef-muted">{t("Your professions are approved together with your application.")}</p>
          )}
          <Fields
            columns={2}
            items={[
              ["Years of experience", w.experience],
              ["Assigned agent", w.agentName],
              !w.verified && ["Requested profession", w.requested],
            ]}
          />
        </Section>
        <Section title="Service areas" icon={MapPin} actions={more("area", "Request more areas")}>
          <Fields
            columns={2}
            items={[
              ["Primary locality", w.area],
              ["Approved areas", areas.join(", ") || t("Pending approval")],
              ["Coverage radius", radiusKm ? t("{{n}} km", { n: radiusKm }) : null],
              ["City", w.city],
            ]}
          />
          {w.verified && d.allowedAreas?.length > 1 && (
            <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm mt-3" onClick={() => setOpen("serve")}>{t("Choose where you work")}</button>
          )}
        </Section>
      </div>
      <CoverageMap d={d} km={radiusKm} areas={areas.join(", ")} places={localities.filter((x) => x.location?.coordinates)} own />
      {skills.length > 0 && (
        <Section title="Profession requests">
          <RecordCards
            caption="Profession requests"
            icon={Wrench}
            rowLabel={(x) => t("Open request for {{name}}", { name: jobTitle(x) })}
            detail={{ eyebrow: "Profession request", icon: Wrench }}
            rows={skills}
            columns={[
              { key: "service", label: "Profession", slot: "title", render: (x) => jobTitle(x) },
              { key: "evidence", label: "Experience and qualifications", slot: "text", render: (x) => x.evidence || t("No evidence provided") },
              { key: "status", label: "Status", slot: "tag", render: (x) => <Status value={x.status} /> },
              { key: "remarks", label: "Remarks", render: (x) => x.remarks || t("None") },
            ]}
          />
        </Section>
      )}
      {(d.areaRequests || []).length > 0 && (
        <Section title="Area change requests">
          <RecordCards
            caption="Area requests"
            icon={MapPin}
            rowLabel={(r) => t("Open request for {{name}}", { name: r.areas.join(", ") })}
            detail={{ eyebrow: "Area request", icon: MapPin }}
            rows={d.areaRequests}
            columns={[
              { key: "areas", label: "Localities", slot: "title", render: (r) => r.areas.join(", ") },
              { key: "reason", label: "Reason", slot: "text", render: (r) => r.reason },
              { key: "status", label: "Status", slot: "tag", render: (r) => <Status value={r.status} /> },
              { key: "remarks", label: "Remarks", render: (r) => r.remarks || t("None") },
            ]}
          />
        </Section>
      )}
      {open === "skill" && (
        <Dialog open onClose={close} size="md" icon={Wrench} title={t("Request another profession")} subtitle={t("Your request is reviewed before you receive this work.")} footer={footer("Request approval")}>
          <form id="wk-request" className="ef-form-grid" onSubmit={(e) => (e.preventDefault(), send("skills", Object.fromEntries(new FormData(e.currentTarget)), close))}>
            <label className="ef-label ef-span">{t("Profession")}
              <select name="name" required>{(catalog.professions || []).map((x) => x._id).filter((x) => !approved.includes(x) && !skills.some((s) => s.service === x && s.status === "Pending")).map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <label className="ef-label ef-span">{t("Experience and qualifications")}<textarea name="detail" required rows={3} /></label>
          </form>
        </Dialog>
      )}
      {open === "area" && (
        <Dialog open onClose={close} size="md" icon={MapPin} title={t("Request more areas")} subtitle={t("Your request is reviewed before you receive work there.")} footer={footer("Request area change")}>
          <form id="wk-request" className="ef-form-grid" onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            send("area-requests", { areas: f.getAll("areas"), reason: f.get("reason") }, close);
          }}>
            <AreaChoice label="Additional localities" areas={(catalog.areas || []).filter((x) => !areas.includes(x))} />
            <label className="ef-label ef-span">{t("Reason")}<input name="reason" required minLength={4} /></label>
          </form>
        </Dialog>
      )}
      {open === "serve" && (
        <Dialog open onClose={close} size="md" icon={MapPin} title={t("Choose where you work")} subtitle={t("Only approved localities are listed.")} footer={footer("Update service areas")}>
          <form id="wk-request" className="ef-form-grid" onSubmit={(e) => (e.preventDefault(), send("areas", new FormData(e.currentTarget).getAll("areas"), close))}>
            <AreaChoice label="Service localities" areas={d.allowedAreas} chosen={areas} />
          </form>
        </Dialog>
      )}
    </div>
  );
}
