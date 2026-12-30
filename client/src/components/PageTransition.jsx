// The one movement between pages: the new page fades in and rises a little. It stands where the layouts place their pages
// (Site.jsx, CustomerFrame.jsx and PortalApp.jsx), so every page has it by itself, also a new one, and headers and sidebars stay still.
import { useLayoutEffect, useRef } from "react";

const NAME = "page-transition";
const moving = (el, options) => el.getAnimations(options).filter((a) => a.id === NAME);

/** Lets something come in. It plays once and leaves no style behind. A section never moves on top of the page it comes with. */
export function enter(el) {
  if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let up = el.parentElement; up; up = up.parentElement) if (moving(up).length) return;
  moving(el, { subtree: true }).forEach((a) => a.cancel());
  return el.animate([{ opacity: 0, translate: "0 10px" }, { opacity: 1, translate: "0 0" }], { id: NAME, duration: 240, easing: "cubic-bezier(0.2, 0.7, 0.2, 1)" });
}

/** `id` names the page. Only another page moves: searching, filters and fresh information keep the same name, and nothing is mounted anew. */
export default function PageTransition({ id, className, children }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const move = enter(box.current);
    return () => move?.cancel();
  }, [id]);
  return <div ref={box} className={className}>{children}</div>;
}
