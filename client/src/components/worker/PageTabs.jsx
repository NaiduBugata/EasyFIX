// The sections of a Worker page. Each has its own address (?tab=), so Back, refresh and links lead to it.
import { useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useMarker } from "../site/useMarker";
import { enter } from "../PageTransition";
import "../site/account.css";
import "./worker.css";

/** The section the address asks for, or the first one. */
export function useTab(ids, first = ids[0]) {
  const [params] = useSearchParams();
  const asked = params.get("tab");
  return ids.includes(asked) ? asked : first;
}

export default function PageTabs({ base, tabs, value, label }) {
  const { t, i18n } = useTranslation();
  const list = useRef(null);
  const marker = useMarker(list, [value, i18n.language]);
  const last = useRef(value);
  useEffect(() => {
    if (last.current === value) return;
    last.current = value;
    for (let el = list.current.parentElement.nextElementSibling; el; el = el.nextElementSibling) enter(el);
  }, [value]);
  return (
    <div className="acc-tabs-box wk-tabs" style={{ "--n": tabs.length }}>
      <nav className="acc-tabs" ref={list} aria-label={t(label)}>
        <i style={marker} aria-hidden="true" />
        {tabs.map(([id, text, Icon]) => (
          <Link key={id} to={base + "?tab=" + id} aria-current={id === value ? "page" : undefined}><Icon size={16} aria-hidden="true" /> <span>{t(text)}</span></Link>
        ))}
      </nav>
    </div>
  );
}
