// Choosing, cropping and replacing a catalog photo. The server checks the file again and stores it as WebP.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import CatalogImage from "../CatalogImage";
import { Dialog, call } from "./ui";
import { fitted } from "../../services/upload";

const LIMIT = 8 * 1024 * 1024;
const SMALLEST = [640, 480];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function Cropper({ src, send, onDone, onClose }) {
  const { t } = useTranslation();
  const frame = useRef(null);
  const grab = useRef(null);
  const { width: iw, height: ih } = src;
  // The largest 4:3 part of the photo; zooming in makes it smaller, down to the least the catalog accepts.
  const widest = Math.min(iw, (ih * 4) / 3);
  const most = Math.max(1, widest / SMALLEST[0]);
  const [zoom, setZoom] = useState(1);
  const [at, setAt] = useState([0.5, 0.5]); // centre of the crop, as a share of the photo
  const [busy, setBusy] = useState(0);
  const [err, setErr] = useState("");
  const w = widest / zoom / iw, h = (widest * 0.75) / zoom / ih;
  const x = clamp(at[0] - w / 2, 0, 1 - w), y = clamp(at[1] - h / 2, 0, 1 - h);
  const move = (dx, dy) => setAt([clamp(x + w / 2 + dx, w / 2, 1 - w / 2), clamp(y + h / 2 + dy, h / 2, 1 - h / 2)]);
  async function save() {
    setBusy(1);
    setErr("");
    try {
      const r = await call(send, "admin/catalog/media", { data: src.data, crop: { x, y, w, h } });
      onDone(r.id);
    } catch (e) {
      setErr(e.message);
      setBusy(0);
    }
  }
  return (
    <Dialog
      open
      size="md"
      icon={ImagePlus}
      title={t("Crop the photo")}
      subtitle={t("Drag to position. The same 4:3 frame is used everywhere in EasyFIX.")}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="ef-btn ef-btn-secondary" onClick={onClose}>{t("Cancel")}</button>
          <button type="button" className="ef-btn ef-btn-primary" disabled={!!busy} onClick={save}>{t(busy ? "Uploading..." : "Use this photo")}</button>
        </>
      }
    >
      {err && <p className="ef-note" data-tone="danger" role="alert">{t(err)}</p>}
      <div
        ref={frame}
        className="ef-crop"
        tabIndex={0}
        role="group"
        aria-label={t("Photo position. Use the arrow keys to move it.")}
        onKeyDown={(e) => {
          const step = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key];
          if (step) e.preventDefault(), move(...step);
        }}
        onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), (grab.current = [e.clientX, e.clientY]))}
        onPointerMove={(e) => {
          if (!grab.current) return;
          const box = frame.current.getBoundingClientRect();
          move(((grab.current[0] - e.clientX) / box.width) * w, ((grab.current[1] - e.clientY) / box.height) * h);
          grab.current = [e.clientX, e.clientY];
        }}
        onPointerUp={() => (grab.current = null)}
        onPointerCancel={() => (grab.current = null)}
      >
        <img alt="" draggable={false} src={src.url} style={{ width: 100 / w + "%", height: 100 / h + "%", left: (-x / w) * 100 + "%", top: (-y / h) * 100 + "%" }} />
      </div>
      <label className="ef-label">
        {t("Zoom")}
        <input type="range" min={1} max={most} step={0.01} value={zoom} disabled={most < 1.02} onChange={(e) => setZoom(Number(e.target.value))} />
      </label>
    </Dialog>
  );
}

export default function ImageField({ value, alt, onChange, onAlt, send }) {
  const { t } = useTranslation();
  const input = useRef(null);
  const [src, setSrc] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => () => src && URL.revokeObjectURL(src.url), [src]);
  async function choose(chosen) {
    setErr("");
    if (!chosen) return;
    const file = await fitted(chosen, 2600);
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return setErr("Upload a valid JPEG, PNG or WebP photo.");
    if (file.size > LIMIT) return setErr("The image is larger than 8 MB.");
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (Math.min(image.naturalWidth, (image.naturalHeight * 4) / 3) < SMALLEST[0]) throw new Error("The photo must be at least 640 by 480 pixels.");
      const data = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1]);
        reader.onerror = () => reject(new Error("The photo could not be read."));
        reader.readAsDataURL(file);
      });
      setSrc({ url, data, width: image.naturalWidth, height: image.naturalHeight });
    } catch (e) {
      URL.revokeObjectURL(url);
      setErr(e.name === "EncodingError" ? "Upload a valid JPEG, PNG or WebP photo." : e.message);
    }
  }
  return (
    <div className="ef-image-field ef-span">
      <CatalogImage id={value} alt={alt} />
      <div className="ef-image-tools">
        <span className="ef-label">{t("Image")}</span>
        <small className="ef-muted">{t("JPEG, PNG or WebP, up to 8 MB, at least 640 by 480 pixels.")}</small>
        <input
          ref={input}
          type="file"
          className="sr-only"
          tabIndex={-1}
          aria-label={t("Catalog image")}
          accept="image/jpeg,image/png,image/webp"
          onChange={async (e) => {
            const field = e.target;
            await choose(field.files[0]);
            field.value = "";
          }}
        />
        <div className="ef-btn-row">
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => input.current?.click()}>
            {value ? <RefreshCw size={15} aria-hidden="true" /> : <ImagePlus size={15} aria-hidden="true" />} {t(value ? "Replace image" : "Upload image")}
          </button>
          {value && (
            <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" onClick={() => onChange("")}>
              <Trash2 size={15} aria-hidden="true" /> {t("Remove image")}
            </button>
          )}
        </div>
        {err && <small className="ef-danger-text" role="alert">{t(err)}</small>}
        <label className="ef-label">
          {t("Image description for screen readers")}
          <input maxLength={160} value={alt} onChange={(e) => onAlt(e.target.value)} />
        </label>
      </div>
      {src && <Cropper src={src} send={send} onClose={() => setSrc(null)} onDone={(id) => (setSrc(null), onChange(id))} />}
    </div>
  );
}
