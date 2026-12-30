// The top of a worker's window, the same for the Admin and the Agent.
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { Avatar, Status, titleCase } from "./ui";
import "./worker-header.css";

export default function WorkerHeader({ w, photo, status, skills, children }) {
  const { t } = useTranslation();
  const place = [...new Set([w.area, w.city].filter(Boolean).map((x) => titleCase(String(x).trim())))].join(", ");
  return (
    <div className="worker-head">
      <Avatar name={w.name} size={56} photo={photo} />
      <div className="worker-head-text">
        <div className="worker-head-name">
          <h2>{w.name}</h2>
          <Status value={status} />
          {children}
        </div>
        {skills.length > 0 && (
          <ul className="worker-head-skills" aria-label={t("Professions")}>
            {skills.map((x) => <li key={x}>{titleCase(x)}</li>)}
          </ul>
        )}
        {place && <p className="worker-head-place"><MapPin size={14} aria-hidden="true" /> {place}</p>}
      </div>
    </div>
  );
}
