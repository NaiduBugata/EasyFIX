// A catalog photo at its one 4:3 size, or the same placeholder everywhere when a service has none yet.
import { apiUrl } from "../services/server";
import { useState } from "react";
import { ImageOff } from "lucide-react";
import { useTranslation } from "react-i18next";

export default function CatalogImage({ id, alt = "", full = false }) {
  const { t } = useTranslation();
  const [broken, setBroken] = useState("");
  return (
    <div className="ef-cat-image">
      {id && broken !== id ? (
        <img src={apiUrl("/media/") + id + (full ? "" : "/card")} alt={alt} width={full ? 1200 : 640} height={full ? 900 : 480} loading="lazy" decoding="async" onError={() => setBroken(id)} />
      ) : (
        <span className="ef-cat-noimage">
          <ImageOff size={22} aria-hidden="true" />
          {t("No image yet")}
        </span>
      )}
    </div>
  );
}

/** Four, three, two or one cards a row, by the width that is available. */
export function CatalogGrid({ label, children }) {
  return (
    <div className="ef-cat-wrap">
      <div className="ef-cat-grid" role="list" aria-label={label}>
        {children}
      </div>
    </div>
  );
}
