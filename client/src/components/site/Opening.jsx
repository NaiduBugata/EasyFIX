// What the landing page and the portals' sign-in pages open with: a film, and words that move aside for the sign-in panel.
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useWords } from "./data";

const media = (name) => "/site/" + name;

/** The film starts by itself only where that is welcome: not with reduced motion or data saving. The still picture is always there first.
    The pause button takes no room: it is read out by screen readers and appears when it is reached with the keyboard. */
export function Film({ name }) {
  const { t } = useWords();
  const video = useRef(null);
  const [wanted, want] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches && !navigator.connection?.saveData);
  const [playing, setPlaying] = useState(false);
  const [broken, setBroken] = useState(false);
  const [src] = useState(() => media(name + (innerWidth <= 820 ? "-720.mp4" : "-1080.mp4")));
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    // React does not write the muted attribute, which some phones need before they allow autoplay.
    v.muted = true;
    if (wanted) v.play()?.catch(() => {});
    else v.pause();
  }, [wanted]);
  return (
    <>
      <picture>
        <source media="(max-width: 820px)" srcSet={media(name + "-960.webp")} />
        <img className="site-film" src={media(name + "-1920.webp")} alt="" width="1920" height="1080" fetchPriority="high" />
      </picture>
      {!broken && (
        <video
          ref={video}
          className="site-film"
          data-on={playing || undefined}
          src={src}
          muted
          loop
          playsInline
          preload={wanted ? "auto" : "none"}
          aria-hidden="true"
          tabIndex={-1}
          onPlaying={() => setPlaying(true)}
          onPause={() => document.hidden || want(false)}
          onError={() => setBroken(true)}
        />
      )}
      <div className="site-film-shade" />
      {!broken && (
        <button type="button" className="site-film-key" onClick={() => want(!(wanted && playing) || !wanted)}>
          {t(wanted && playing ? "Pause background video" : "Play background video")}
        </button>
      )}
    </>
  );
}

// The panel takes this much of the right side: its width and the margin beside it, as in auth.css. Registering needs more room.
const between = (low, x, high) => Math.min(high, Math.max(low, x));
const taken = (view) => (view === "register" ? between(440, innerWidth * 0.54, 720) : 440) + between(28, innerWidth * 0.05, 96);

/** The style that puts the words (`text` holds them) beside the panel showing `split`, or nothing while no panel is open. */
export function useAside(split, text, lang) {
  const [place, setPlace] = useState(null);
  // While somebody signs in, the opening moves to the middle of the space left of the panel, a little smaller where that is narrow.
  useLayoutEffect(() => {
    if (!split) return setPlace(null);
    const measure = () => {
      if (innerWidth < 900) return setPlace(null);
      const all = text.current.clientWidth;
      const room = all - taken(split);
      const wide = Math.max(...[...text.current.children].map((x) => x.offsetWidth));
      setPlace({ transform: `translateX(${Math.round((room - all) / 2)}px) scale(${Math.min(1, (room - 56) / wide).toFixed(3)})` });
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [split, lang]);
  return place || undefined;
}
