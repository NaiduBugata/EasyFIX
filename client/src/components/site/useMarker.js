// Where the active entry of a menu or a row of tabs is, so that one marker can slide from entry to entry.
import { useLayoutEffect, useState } from "react";

export function useMarker(list, deps) {
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const look = () => {
      const on = el.querySelector('[aria-current="page"], [aria-pressed="true"], [aria-checked="true"]');
      setBox((old) => {
        const next = on && { left: on.offsetLeft, top: on.offsetTop, width: on.offsetWidth, height: on.offsetHeight };
        return old && next && Object.keys(next).every((k) => old[k] === next[k]) ? old : next;
      });
    };
    look();
    const size = new ResizeObserver(look);
    size.observe(el);
    return () => size.disconnect();
  }, deps);
  return box ? { transform: `translate(${box.left}px, ${box.top}px)`, width: box.width, height: box.height } : { opacity: 0 };
}
