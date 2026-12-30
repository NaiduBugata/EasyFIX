// Shared document parts: cards, category tabs, viewer, upload and review actions.
// Files are fetched only on Preview or Download, because the server records every document access.
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Download, Eye, FileText, Image as ImageIcon, Lock, RotateCcw, RotateCw, Upload, ZoomIn, ZoomOut } from "lucide-react";
import { api } from "../../services/api";
import { Confirm, DetailHeader, Dialog, Empty, Fields, Section, Status, Tabs, callSaved, cardOpen, titleCase, when } from "./ui";

export const fileSize = (bytes) => (!bytes ? "" : bytes < 1048576 ? Math.max(1, Math.round(bytes / 1024)) + " KB" : (bytes / 1048576).toFixed(1) + " MB");
const isPdf = (doc) => /pdf/i.test(doc.format || doc.mimeType || "");
export const docName = (doc) => (doc.label || "Document") + (doc.subtype && !(doc.label || "").includes(doc.subtype) ? " (" + doc.subtype + ")" : "");
// Shown name, translated around a certificate number or the document type in brackets.
export const docTitle = (t, doc) => {
  const [, base, rest] = docName(doc).match(/^(.*?)((?: #\d+)?(?: \((?!Front|Back)[^)]*\))?)$/);
  return t(base) + rest;
};
export const isIdentity = (doc) => ["identity", "pan", "aadhaar_front", "aadhaar_back", "alt_identity"].includes(doc.kind);

export const LABELS = {
  pan: "PAN Card",
  aadhaar_front: "Aadhaar Card (Front)",
  alt_identity: "Alternative Identity Document",
  address: "Address Proof",
  selfie: "Live Selfie",
  profile: "Profile Photograph",
  certificate: "Business / Professional Licence",
  verification: "Verification visit photo",
  problem: "Problem photo",
  completion: "Completion photo",
  dispute: "Evidence",
};
const CATEGORIES = [
  ["profile", "Profile Documents", ["profile"]],
  ["identity", "Identity Documents", ["identity", "pan", "aadhaar_front", "aadhaar_back", "alt_identity"]],
  ["address", "Address Proof", ["address"]],
  ["certificate", "Professional Certificates", ["certificate"]],
  ["verification", "Verification Documents", ["verification"]],
  ["selfie", "Registration Selfie", ["selfie"]],
];
const categoryOf = (doc) => CATEGORIES.find(([, , kinds]) => kinds.includes(doc.kind));

// Review state shown for a document. Profile and visit photos are not part of the verification checklist until someone reviews them.
export function docStatus(doc) {
  if (doc.archived) return "Archived";
  const s = doc.verificationStatus || doc.status;
  if (s && s !== "Pending") return s;
  if (["profile", "verification"].includes(doc.kind)) return "Not applicable";
  return s ? "Pending Review" : "";
}
export function DocStatus({ value }) {
  if (!value) return null;
  return <Status value={value} tone={value === "Not submitted" ? "warning" : undefined} />;
}

async function fetchFile(doc) {
  if (!doc.primary) {
    const blob = await api.get("/attachment/" + doc._id, { responseType: "blob" });
    return { url: URL.createObjectURL(blob), pdf: blob.type === "application/pdf" || isPdf(doc) };
  }
  const b64 = await api.get("/document/" + doc._id);
  const type = b64.startsWith("JVBER") ? "application/pdf" : b64.startsWith("/9j/") ? "image/jpeg" : "image/png";
  const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });
  return { url: URL.createObjectURL(blob), pdf: type === "application/pdf" };
}
function saveAs(url, doc, pdf) {
  const a = document.createElement("a");
  a.href = url;
  a.download = docName(doc).replace(/[^\w() -]+/g, " ").trim() + "." + (pdf ? "pdf" : /jpe?g/i.test(doc.format || "") ? "jpg" : "png");
  a.click();
}

// Worker's profile photo for window headers; fetched once per photo.
const photos = new Map();
export function useProfilePhoto(docs) {
  const id = docs.find((x) => x.kind === "profile" && !x.archived)?._id;
  const [, refresh] = useState(0);
  useEffect(() => {
    if (!id || photos.has(id)) return;
    photos.set(id, "");
    api.get("/attachment/" + id, { responseType: "blob" }).then(
      (blob) => {
        photos.set(id, URL.createObjectURL(blob));
        refresh((n) => n + 1);
      },
      () => {},
    );
  }, [id]);
  return (id && photos.get(id)) || "";
}

// The picture turned a quarter to the right, as a new file.
async function turned(url) {
  const picture = await createImageBitmap(await (await fetch(url)).blob());
  const canvas = document.createElement("canvas");
  canvas.width = picture.height;
  canvas.height = picture.width;
  const pen = canvas.getContext("2d");
  pen.translate(picture.height, 0);
  pen.rotate(Math.PI / 2);
  pen.drawImage(picture, 0, 0);
  return URL.createObjectURL(await new Promise((done) => canvas.toBlob(done, "image/png")));
}
export function DocumentViewer({ doc, onClose, onLoaded, actions, turnable }) {
  const { t } = useTranslation();
  const [file, setFile] = useState(null);
  const [error, setError] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [fit, setFit] = useState(0);
  const [view, setView] = useState(""); // the turned picture; a download is always the original
  const img = useRef(null);
  useEffect(() => {
    let live = true;
    let made = "";
    setFile(null);
    setError(false);
    setZoom(1);
    setFit(0);
    setView("");
    fetchFile(doc).then(
      (f) => {
        made = f.url;
        if (!live) return URL.revokeObjectURL(made);
        setFile(f);
        onLoaded?.(doc, true);
      },
      () => {
        if (!live) return;
        setError(true);
        onLoaded?.(doc, false);
      },
    );
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [doc._id]);
  useEffect(() => {
    if (view) return () => URL.revokeObjectURL(view);
  }, [view]);
  const turn = () => turned(view || file.url).then((url) => (setZoom(1), setFit(0), setView(url)), () => {});
  const change = (next) => {
    if (!fit) setFit(img.current?.clientWidth || 0);
    setZoom(Math.min(4, Math.max(0.5, next)));
  };
  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      label={docName(doc)}
      header={
        <DetailHeader
          icon={isPdf(doc) ? FileText : ImageIcon}
          title={docTitle(t, doc)}
          status={<DocStatus value={docStatus(doc)} />}
          meta={turnable ? [] : [doc.format, fileSize(doc.size), doc.uploaded && t("Uploaded") + " " + when(doc.uploaded)]}
        />
      }
      footer={
        <>
          <div className="ef-foot-sep">
            <div className="ef-btn-row">
              {file && !file.pdf && (
                <>
                  <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" aria-label={t("Zoom out")} title={t("Zoom out")} disabled={zoom <= 0.5} onClick={() => change(zoom - 0.25)}>
                    <ZoomOut size={14} />
                  </button>
                  <span className="ef-muted" aria-live="polite">{Math.round(zoom * 100)}%</span>
                  <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" aria-label={t("Zoom in")} title={t("Zoom in")} disabled={zoom >= 4} onClick={() => change(zoom + 0.25)}>
                    <ZoomIn size={14} />
                  </button>
                  <button type="button" className="ef-btn ef-btn-ghost ef-btn-sm" aria-label={t("Reset zoom")} title={t("Reset zoom")} disabled={zoom === 1} onClick={() => setZoom(1)}>
                    <RotateCcw size={14} />
                  </button>
                  {turnable && (
                    <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={turn}>
                      <RotateCw size={14} /> {t("Rotate")}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
          {actions}
          <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={!file} onClick={() => saveAs(file.url, doc, file.pdf)}>
            <Download size={14} /> {t("Download")}
          </button>
          <button type="button" className={"ef-btn ef-btn-sm " + (actions ? "ef-btn-secondary" : "ef-btn-primary")} onClick={onClose}>
            {t("Close")}
          </button>
        </>
      }
    >
      {doc.remarks && (
        <p className="ef-note" data-tone={docStatus(doc) === "Verified" ? undefined : "warning"}>
          {t("Remarks")}: {doc.remarks}
        </p>
      )}
      {error ? (
        <p className="ef-note" data-tone="danger" role="alert">{t("The document could not be loaded.")}</p>
      ) : !file ? (
        <p className="ef-muted" role="status">{t("Loading…")}</p>
      ) : file.pdf ? (
        <iframe title={docName(doc)} src={file.url} className="ef-viewer-frame" />
      ) : (
        <img ref={img} src={view || file.url} alt={docName(doc)} className="ef-viewer-image" style={zoom !== 1 && fit ? { width: fit * zoom, maxWidth: "none", maxHeight: "none" } : undefined} />
      )}
      {turnable && (
        <Section title="Document information" icon={FileText}>
          <Fields columns={3} missing="Not recorded" items={[["Uploaded", doc.uploaded && when(doc.uploaded)], ["File type", doc.format], ["File size", fileSize(doc.size)]]} />
        </Section>
      )}
    </Dialog>
  );
}

function DocumentCard({ doc, onOpen, showCategory }) {
  const { t } = useTranslation();
  const [state, setState] = useState("");
  const Icon = isPdf(doc) ? FileText : ImageIcon;
  const status = docStatus(doc);
  async function download() {
    setState("busy");
    try {
      const f = await fetchFile(doc);
      saveAs(f.url, doc, f.pdf);
      setTimeout(() => URL.revokeObjectURL(f.url), 10000);
      setState("");
    } catch {
      setState("error");
    }
  }
  return (
    <article className="ef-doc ef-row-click" role="listitem" {...cardOpen(onOpen, t("Preview") + " " + docName(doc))}>
      <div className="ef-doc-head">
        <Icon size={17} aria-hidden="true" />
        <div className="ef-cell-main">
          <b>{docTitle(t, doc)}</b>
          {showCategory && <span>{t(categoryOf(doc)?.[1] || "")}</span>}
        </div>
        {status && <DocStatus value={status} />}
      </div>
      <dl className="ef-card-meta">
        <div>
          <dt>{t("Format")}</dt>
          <dd>{[doc.format, fileSize(doc.size)].filter(Boolean).join(", ") || "—"}</dd>
        </div>
        <div>
          <dt>{t("Uploaded")}</dt>
          <dd>{when(doc.uploaded)}</dd>
        </div>
        {doc.kind === "selfie" && (
          <div>
            <dt>{t("Capture")}</dt>
            <dd>{t(!doc.captureMode || doc.captureMode === "live_camera" ? "Live camera" : titleCase(doc.captureMode.replace(/_/g, " ")))}</dd>
          </div>
        )}
      </dl>
      {doc.remarks && doc.remarks !== status && (
        <p className="ef-muted ef-clamp" title={doc.remarks}>
          {t("Remarks")}: {doc.remarks}
        </p>
      )}
      {state === "error" && <p className="ef-note" data-tone="danger" role="alert">{t("The document could not be loaded.")}</p>}
      <div className="ef-doc-foot">
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={onOpen}>
          <Eye size={14} /> {t("Preview")}
        </button>
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" disabled={state === "busy"} aria-label={t("Download") + " " + docName(doc)} onClick={download}>
          <Download size={14} /> {t("Download")}
        </button>
      </div>
    </article>
  );
}

// Finalized documents, for an Agent: what was checked, when and by whom. The server does not hand out the files.
export function FinalDocuments({ docs }) {
  const { t } = useTranslation();
  if (!docs.length) return null;
  return (
    <ul className="doc-final" aria-label={t("Finalized documents")}>
      {docs.map((doc) => (
        <li key={doc._id}>
          <Lock size={17} aria-hidden="true" />
          <div>
            <b>{docTitle(t, doc)}</b>
            <small>{doc.verifiedAt ? t("Checked on") + " " + when(doc.verifiedAt) : t("Check date not recorded")}{doc.verifiedByName ? ". " + t("Checked by") + " " + doc.verifiedByName : ""}</small>
          </div>
          <DocStatus value={docStatus(doc)} />
        </li>
      ))}
    </ul>
  );
}

// Equal-size cards for a set of documents; a card or its Preview button opens the viewer.
export function DocumentGrid({ docs: all, showCategory, onLoaded, actions, label = "Documents" }) {
  const docs = all.filter((x) => !x.final);
  const [openId, setOpenId] = useState(null);
  const open = docs.find((x) => x._id === openId);
  return (
    <>
      <FinalDocuments docs={all.filter((x) => x.final)} />
      <div className="ef-doc-grid" role="list" aria-label={label} hidden={!docs.length}>
        {docs.map((doc) => (
          <DocumentCard key={doc._id} doc={doc} showCategory={showCategory} onOpen={() => setOpenId(doc._id)} />
        ))}
      </div>
      {open && <DocumentViewer doc={open} onClose={() => setOpenId(null)} onLoaded={onLoaded} actions={actions?.(open, () => setOpenId(null))} />}
    </>
  );
}

// One button that opens a single document in the viewer.
export function PreviewButton({ doc, label = "Preview", onLoaded, iconOnly, primary, actions }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={"ef-btn ef-btn-sm " + (primary ? "ef-btn-primary" : "ef-btn-secondary")} aria-label={iconOnly || primary ? t(label) + " " + docName(doc) : undefined} title={iconOnly ? t(label) : undefined} onClick={() => setOpen(true)}>
        <Eye size={14} /> {!iconOnly && t(label)}
      </button>
      {open && <DocumentViewer doc={doc} onClose={() => setOpen(false)} onLoaded={onLoaded} actions={actions?.(doc, () => setOpen(false))} />}
    </>
  );
}

function UploadButton({ kind, id, onDone, label = "Upload photo" }) {
  const { t } = useTranslation();
  const [msg, setMsg] = useState(null);
  const input = useRef(null);
  async function pick(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (file.size > 1100000) return setMsg({ tone: "danger", text: "Use a PNG or JPEG below 1.1 MB." });
    setMsg({ text: "Uploading…" });
    try {
      const image = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      await api.post("/files/" + kind + "/" + id, { image });
      setMsg({ tone: "success", text: "Uploaded" });
      onDone();
    } catch {
      setMsg({ tone: "danger", text: "Upload failed. Check the image and try again." });
    }
  }
  return (
    <div className="ef-btn-row">
      {msg && <span role="status" className="ef-note" data-tone={msg.tone}>{t(msg.text)}</span>}
      <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => input.current.click()}>
        <Upload size={14} /> {t(label)}
      </button>
      <input ref={input} type="file" hidden aria-label={kind + " image"} accept="image/png,image/jpeg" onChange={pick} />
    </div>
  );
}

const named = (rows, kind) =>
  rows.map((x, i) => ({ ...x, kind, label: LABELS[kind] + (rows.length > 1 ? " " + (rows.length - i) : "") }));

// Files stored against a booking, dispute, profile or verification visit.
export function StoredFiles({ kind, id, title, description, write = false, icon, hideEmpty = false, final }) {
  const { t } = useTranslation();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const load = () =>
    api.get("/files/" + kind + "/" + id).then(
      (r) => (setRows(r || []), setError("")),
      (e) => setError(e?.response?.status === 403 ? "Your role cannot view these files." : "Files could not be loaded."),
    );
  useEffect(() => {
    setRows(null);
    load();
  }, [kind, id]);
  if (hideEmpty && !rows?.length) return null;
  return (
    <Section
      icon={icon}
      description={description}
      title={<>{t(title)}{rows?.length ? <span className="ef-tab-badge">{rows.length}</span> : null}</>}
      actions={write && <UploadButton kind={kind} id={id} onDone={load} />}
    >
      {error ? (
        <p className="ef-muted">{t(error)}</p>
      ) : !rows ? (
        <p className="ef-muted">{t("Loading…")}</p>
      ) : !rows.length ? (
        <p className="ef-muted">{t("No files uploaded.")}</p>
      ) : (
        <DocumentGrid docs={named(rows, kind).map((x) => (final ? { ...x, ...final, final: true } : x))} label={title} />
      )}
    </Section>
  );
}

// Every document of one worker, once each, including the older single identity proof.
export function workerDocuments(w, docs, app) {
  const list = (docs || []).map((x) => (x._id === w._id ? { ...x, primary: true } : x));
  if (!w.hasTypedDocs && !list.some((x) => x.primary || (x.kind === "identity" && !x.archived)))
    list.unshift({ _id: w._id, primary: true, kind: "identity", label: "Identity Proof", verificationStatus: app?.documentStatus || w.documentStatus || "Pending", uploaded: w.submittedAt });
  const order = CATEGORIES.flatMap(([, , kinds]) => kinds);
  return list.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || (x.uploaded || 0) - (y.uploaded || 0));
}
// Mandatory kinds follow the server's checklist: PAN, Aadhaar front (or its alternative), address proof and live selfie.
export function missingDocuments(w, docs) {
  if (!w.hasTypedDocs) return [];
  return ["pan", w.aadhaarAlternative ? "alt_identity" : "aadhaar_front", "address", "selfie"].filter((k) => !docs.some((x) => x.kind === k && !x.archived));
}

// Worker documents organised by category, with real counts and missing mandatory documents.
export function WorkerDocuments({ w, docs, uploads = [], actions }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState("all");
  const [extra, setExtra] = useState({});
  const load = (kind) => api.get("/files/" + kind + "/" + w._id).then((r) => setExtra((x) => ({ ...x, [kind]: r || [] })), () => setExtra((x) => ({ ...x, [kind]: null })));
  useEffect(() => {
    setExtra({});
    load("verification");
  }, [w._id]);
  const known = new Set(docs.map((x) => x._id));
  const added = Object.entries(extra).flatMap(([kind, rows]) => named((rows || []).filter((x) => !known.has(x._id)), kind));
  const all = [...docs, ...added];
  const order = (x) => CATEGORIES.findIndex(([, , kinds]) => kinds.includes(x.kind));
  const active = all.filter((x) => !x.archived).sort((a, b) => order(a) - order(b));
  const archived = all.filter((x) => x.archived).sort((a, b) => (b.uploaded || 0) - (a.uploaded || 0));
  const missing = missingDocuments(w, docs);
  const view = (id, rows, lost, empty) => {
    const alternative = id === "identity" && w.hasTypedDocs && w.aadhaarAlternative;
    return (
      <>
        {(lost.length > 0 || alternative) && (
          <ul className="ef-list" aria-label={t("Missing documents")}>
            {lost.map((k) => (
              <li key={k} className="ef-list-item">
                <div className="ef-cell-main">
                  <b>{t(LABELS[k])}</b>
                  <span>{t("Mandatory document")}</span>
                </div>
                <DocStatus value="Not submitted" />
              </li>
            ))}
            {alternative && (
              <li className="ef-list-item">
                <div className="ef-cell-main">
                  <b>{t("Aadhaar Card")}</b>
                  <span>{t("An alternative identity document is used.")}</span>
                </div>
                <DocStatus value="Not applicable" />
              </li>
            )}
          </ul>
        )}
        {uploads.includes(id) && <UploadButton kind={id} id={w._id} onDone={() => load(id)} />}
        {id === "verification" && extra.verification === null && <p className="ef-note" data-tone="danger">{t("Files could not be loaded.")}</p>}
        {rows.length ? <DocumentGrid docs={rows} showCategory={id === "all"} actions={actions} /> : !lost.length && <Empty title={t(empty)} />}
      </>
    );
  };
  const tabs = [
    { id: "all", label: "All Documents", badge: String(active.length), render: () => view("all", active, missing, "No documents submitted") },
    ...CATEGORIES.map(([id, label, kinds]) => {
      const rows = active.filter((x) => kinds.includes(x.kind));
      return { id, label, badge: String(rows.length), render: () => view(id, rows, missing.filter((k) => kinds.includes(k)), "No files uploaded.") };
    }),
    archived.length > 0 && { id: "archived", label: "Previous Versions", badge: String(archived.length), render: () => view("archived", archived, [], "No files uploaded.") },
  ].filter(Boolean);
  return <Tabs tabs={tabs} value={tab} onChange={setTab} label="Document categories" />;
}

// One decision for a document: verify or reject, or change the decision while the verification is still open.
export function ReviewActions({ doc, w, send, onDone }) {
  const { t } = useTranslation();
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const status = doc.verificationStatus || doc.status || "Pending";
  // The buttons stay disabled until the refreshed record has arrived, so a quick second action is never dropped.
  const save = (value, remarks = "") => {
    setBusy(true);
    return callSaved(send, `verify/${w._id}/document/${doc._id}`, { status: value, remarks }).finally(() => setBusy(false));
  };
  const decided = status !== "Pending";
  const next = status === "Verified" || !decided ? "Rejected" : "Verified";
  return (
    <div className="ef-btn-row">
      {decided ? (
        <button type="button" disabled={busy} className="ef-btn ef-btn-secondary ef-btn-sm" onClick={() => setAsk(next)}>
          {t("Change Decision")}
        </button>
      ) : (
        <>
          <button type="button" disabled={busy} className="ef-btn ef-btn-danger-outline ef-btn-sm" onClick={() => setAsk("Rejected")}>
            {t("Reject")}
          </button>
          <button type="button" disabled={busy} className="ef-btn ef-btn-primary ef-btn-sm" onClick={() => save("Verified").then(onDone, () => {})}>
            <Check size={14} /> {t(busy ? "Saving…" : "Approve")}
          </button>
        </>
      )}
      <Confirm
        open={!!ask}
        onClose={() => setAsk(null)}
        title={t(ask === "Rejected" ? "Reject this document?" : "Approve this document?")}
        message={docTitle(t, doc) + ". " + t(ask === "Rejected" ? "The worker is told your reason and can send a new document." : "The earlier rejection stays in the history.")}
        tone={ask === "Rejected" ? "danger" : "primary"}
        reason={ask === "Rejected"}
        reasonLabel={t("Reason")}
        confirmLabel={t(ask === "Rejected" ? "Reject" : "Approve")}
        onConfirm={(reason) => save(ask, reason).then(() => onDone && setTimeout(onDone))}
      />
    </div>
  );
}
