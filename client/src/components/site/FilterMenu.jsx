// Pricing, price range and rating of the services list behind one button.
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { useWords } from "./data";

export default function FilterMenu({ count, onClear, children }) {
  const { t } = useWords();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    box.current.querySelector("select")?.focus();
    const away = (e) => box.current?.contains(e.target) || setOpen(false);
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  return (
    <div
      className="site-filter-menu"
      ref={box}
      onKeyDown={(e) => e.key === "Escape" && open && (setOpen(false), box.current.querySelector("button").focus())}
      onBlur={(e) => e.relatedTarget && !box.current.contains(e.relatedTarget) && setOpen(false)}
    >
      <button type="button" aria-expanded={open} aria-controls={id} data-on={count ? "" : undefined} onClick={() => setOpen(!open)}>
        <SlidersHorizontal size={16} aria-hidden="true" /> {t("Filters")}{count > 0 && " (" + count + ")"} <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open && (
        <div id={id} role="group" aria-label={t("Filters")}>
          {children}
          <button type="button" className="site-reset" disabled={!count} onClick={onClear}>{t("Clear all")}</button>
        </div>
      )}
    </div>
  );
}
