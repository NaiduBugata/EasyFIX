// An endless row in which every card is placed by its distance to the centre, so the last card is followed by the
// first one and the row never ends on either side. The categories and the services of the home page both use it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { arrival } from "./visit";

const between = (list, d) => {
  const last = list.length - 1;
  const i = Math.min(last, Math.floor(d));
  return i === last ? list[last] : list[i] + (list[i + 1] - list[i]) * (d - i);
};
/** Distance from the centre in card widths: the sum of the sizes on the way. The space between cards shrinks with them. */
const reach = (sizes, d) => {
  const last = sizes.length - 1;
  let sum = 0;
  for (let i = 0; i < Math.min(last, Math.ceil(d)); i++) {
    const part = Math.min(1, d - i);
    sum += (part * (sizes[i] + between(sizes, i + part))) / 2;
  }
  return sum + Math.max(0, d - last) * sizes[last];
};
const mod = (a, n) => ((a % n) + n) % n;
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
// The card each row was left at, for the way back to its page.
const seats = new Map();

/**
 * `sizes` and `turns` go from the centre outwards. Put `track` on the list and draw one item for each of `slots`.
 * `chosen` turns the row to a card. With `pair`, two cards stand side by side in the middle.
 * The card in the centre is only highlighted: turning the row chooses nothing.
 */
export function useRing({ name, rows, chosen, sizes, turns, wheel = false, pair = false }) {
  const track = useRef(null);
  const run = useRef({ at: null, to: 0, frame: 0, time: 0, drag: null, moved: false });
  const [copies, setCopies] = useState(1);
  const n = rows.length;
  // Two or three cards stand still in the centre instead of being repeated.
  const endless = n > 3;
  const fixed = pair && n === 2;
  const slots = useMemo(() => Array.from({ length: endless ? n * copies : n }, (_, i) => i), [n, copies, endless]);
  const ids = rows.map((c) => c._id).join();

  const measure = () => {
    const box = track.current;
    const style = getComputedStyle(box);
    return { width: box.clientWidth, card: box.firstElementChild?.offsetWidth || 1, gap: parseFloat(style.columnGap) || 0 };
  };
  /** Signed distance of a slot to the centre, the short way round. */
  const distance = (slot, at) => {
    const all = track.current.children.length;
    return endless ? mod(slot - at + all / 2, all) - all / 2 : slot - at;
  };
  const place = () => {
    const box = track.current;
    if (!box?.firstElementChild) return;
    const { card, gap } = measure();
    const flat = still();
    [...box.children].forEach((li, slot) => {
      const d = distance(slot, run.current.at);
      const far = Math.abs(d);
      const side = Math.sign(d);
      const x = side * reach(sizes, far) * (card + gap);
      li.style.transform = `translate(${x.toFixed(2)}px, -50%) perspective(900px) rotateY(${flat ? 0 : (-side * between(turns, far)).toFixed(2)}deg) scale(${between(sizes, far).toFixed(4)})`;
      li.style.zIndex = String(100 - Math.round(far * 10));
      li.toggleAttribute("data-centre", fixed || far < 0.5);
    });
  };
  const tick = (time) => {
    const r = run.current;
    const passed = Math.min(50, time - r.time);
    r.time = time;
    const left = r.to - r.at;
    const done = still() || Math.abs(left) < 0.002;
    r.at = done ? r.to : r.at + left * (1 - Math.exp(-passed / 105));
    place();
    r.frame = done ? 0 : requestAnimationFrame(tick);
  };
  const keep = () => seats.set(name, rows[mod(Math.round(run.current.to), n)]?._id);
  const moveTo = (to) => {
    const r = run.current;
    if (fixed) return;
    r.to = endless ? to : Math.max(0, Math.min(n - 1, to));
    keep();
    if (r.frame) return;
    r.time = performance.now();
    r.frame = requestAnimationFrame(tick);
  };
  const toSlot = (slot) => moveTo(Math.round(run.current.to + distance(slot, run.current.to)));
  const go = (by) => moveTo(Math.round(run.current.to) + by);

  // It opens on the chosen card, on the way back on the card it was left at, or else on the first one, and turns to a card chosen elsewhere.
  useLayoutEffect(() => {
    const r = run.current;
    const i = rows.findIndex((c) => c._id === chosen);
    if (r.at === null || r.ids !== ids) {
      cancelAnimationFrame(r.frame);
      r.frame = 0;
      r.ids = ids;
      const seat = arrival.type === "POP" && r.at === null ? rows.findIndex((c) => c._id === seats.get(name)) : -1;
      r.at = r.to = fixed ? 0.5 : i >= 0 ? i : seat >= 0 ? seat : endless ? 0 : Math.floor((n - 1) / 2);
      keep();
    } else if (i >= 0 && mod(Math.round(r.to), n) !== i) {
      const way = mod(i - r.to, n);
      moveTo(Math.round(r.to + (endless && way > n / 2 ? way - n : endless ? way : i - r.to)));
    }
    place();
  }, [ids, chosen, copies]);

  useEffect(() => {
    const box = track.current;
    const r = run.current;
    let settle = 0;
    let rest = 0;
    let last = 0;
    let turned = 0;
    let flow = -1000;
    const pageScrolls = (by) => (by > 0 ? scrollY + innerHeight < document.documentElement.scrollHeight - 2 : scrollY > 1);
    const step = () => {
      const { card, gap } = measure();
      return (card + gap) * sizes[1];
    };
    // Enough repeats that a card changes sides only where nobody sees it.
    const fit = () => {
      // A last size change can still arrive after the page was left.
      if (!track.current) return;
      const { width, card, gap } = measure();
      let k = 1;
      while (reach(sizes, (n * k) / 2) * (card + gap) < width / 2 + card && k < 12) k++;
      setCopies(endless ? k : 1);
      place();
    };
    const resized = new ResizeObserver(fit);
    resized.observe(box);

    // Sideways scrolling always moves the row. With `wheel`, one notch is one card too. After a full round without leaving the row, a page that is longer than the screen scrolls on.
    const onWheel = (e) => {
      if (e.ctrlKey) return;
      const sideways = e.shiftKey ? e.deltaY || e.deltaX : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
      if (sideways) {
        e.preventDefault();
        moveTo(r.to + sideways / step());
        clearTimeout(settle);
        settle = setTimeout(() => moveTo(Math.round(r.to)), 110);
        return;
      }
      // A page that is being scrolled does not stop at the row that comes under the pointer.
      if (e.timeStamp - flow < 250) return void (flow = e.timeStamp);
      const by = Math.sign(e.deltaY);
      if (!by || !wheel || (turned >= n && pageScrolls(by)) || (!endless && (r.to + by < 0 || r.to + by > n - 1))) return;
      e.preventDefault();
      rest = Math.sign(rest) === by ? rest + e.deltaY * (e.deltaMode ? 40 : 1) : e.deltaY * (e.deltaMode ? 40 : 1);
      if (Math.abs(rest) < 50 || e.timeStamp - last < 130) return;
      last = e.timeStamp;
      rest = 0;
      turned++;
      go(by);
    };
    const onEnter = () => (turned = 0);
    const onPage = (e) => box.contains(e.target) || (flow = e.timeStamp);
    addEventListener("wheel", onPage, { passive: true });

    const onDown = (e) => {
      if (e.button || fixed) return;
      r.moved = false;
      r.drag = { id: e.pointerId, x: e.clientX, from: r.at, speed: 0, lastX: e.clientX, time: e.timeStamp };
    };
    const onMove = (e) => {
      const d = r.drag;
      if (!d || d.id !== e.pointerId) return;
      if (!r.moved) {
        if (Math.abs(e.clientX - d.x) < 6) return;
        r.moved = true;
        d.x = e.clientX;
        d.from = r.at;
        box.setPointerCapture(e.pointerId);
        box.dataset.dragging = "";
      }
      const passed = Math.max(1, e.timeStamp - d.time);
      d.speed = 0.6 * d.speed + (0.4 * (d.lastX - e.clientX)) / passed;
      d.lastX = e.clientX;
      d.time = e.timeStamp;
      cancelAnimationFrame(r.frame);
      r.frame = 0;
      r.at = r.to = d.from + (d.x - e.clientX) / step();
      if (!endless) r.at = r.to = Math.max(0, Math.min(n - 1, r.at));
      place();
    };
    const onUp = (e) => {
      const d = r.drag;
      if (!d || d.id !== e.pointerId) return;
      r.drag = null;
      delete box.dataset.dragging;
      if (!r.moved) return;
      const speed = e.timeStamp - d.time > 80 ? 0 : d.speed;
      moveTo(Math.round(r.at + Math.max(-3, Math.min(3, (speed * 180) / step()))));
    };
    // The end of a drag is not a click on the card under the pointer.
    const onClick = (e) => r.moved && (e.preventDefault(), e.stopPropagation(), (r.moved = false));
    const noDrag = (e) => e.preventDefault();
    const events = [["wheel", onWheel, { passive: false }], ["pointerenter", onEnter], ["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp], ["click", onClick, true], ["dragstart", noDrag]];
    events.forEach((x) => box.addEventListener(...x));
    return () => {
      events.forEach(([type, fn, how]) => box.removeEventListener(type, fn, how));
      removeEventListener("wheel", onPage);
      resized.disconnect();
      clearTimeout(settle);
      cancelAnimationFrame(r.frame);
      r.frame = 0;
      // Other cards have already taken their places in this row.
      if (r.ids !== ids) return;
      if (!fixed) r.at = r.to = Math.round(r.to);
      keep();
    };
  }, [ids]);

  return { track, slots, go, toSlot };
}
