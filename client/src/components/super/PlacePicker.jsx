// The location an administrator is looking at: one of those they may see, or all of them together. With a single one there is nothing to choose.
import { useTranslation } from "react-i18next";
import { MapPin } from "lucide-react";
import { refresh } from "../../services/app";
import { chooseLocation, chosenLocation } from "../../services/portal";
import { useUI } from "../../stores/ui";
import "./super.css";

export default function PlacePicker({ places = [], all }) {
  const { t } = useTranslation();
  useUI((s) => s.location);
  if (places.length < 2) return null;
  return (
    <div className="place-pick">
      <MapPin size={17} aria-hidden="true" />
      <select aria-label={t("Location shown")} title={t("Location shown")} value={chosenLocation()} onChange={(e) => (chooseLocation(e.target.value), refresh())}>
        <option value="">{t(all)}</option>
        {places.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
      </select>
    </div>
  );
}
