// The phone on the landing page. Its screen is the Customer portal itself (Preview.jsx) in a small frame, so it always looks like the current one.
import { useEffect, useRef, useState } from "react";
import { useWords } from "./data";

const WIDTH = 390;
export default function PhonePreview() {
  const { t } = useWords();
  const screen = useRef(null);
  const [near, setNear] = useState(false);
  const [ready, setReady] = useState(false);
  const [scale, setScale] = useState(0.7);
  useEffect(() => {
    const seen = new IntersectionObserver(([e]) => e.isIntersecting && (setNear(true), seen.disconnect()), { rootMargin: "500px" });
    seen.observe(screen.current);
    const sized = new ResizeObserver(() => screen.current && setScale(screen.current.clientWidth / WIDTH));
    sized.observe(screen.current);
    return () => (seen.disconnect(), sized.disconnect());
  }, []);
  return (
    <div className="site-phone">
      <div className="site-phone-screen" ref={screen} role="img" aria-label={t("The EasyFIX app on a phone")}>
        {near && <iframe src="/app-preview" title={t("The EasyFIX app on a phone")} tabIndex={-1} aria-hidden="true" inert data-ready={ready || undefined} onLoad={() => setReady(true)} style={{ transform: `scale(${scale})` }} />}
      </div>
    </div>
  );
}
