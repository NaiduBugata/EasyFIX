import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Eye, FileText, RefreshCw, Trash2, Upload } from "lucide-react";
import { PreviewButton } from "./admin/Documents";
import { Dialog, Status } from "./admin/ui";
import { fitted } from "../services/upload";

const ALLOWED_MIMES = ["application/pdf", "image/png", "image/jpeg"];

async function readDocFile(chosen, maxBytes, onProgress, imagesOnly) {
  if (!chosen) return null;
  const file = await fitted(chosen);
  if (!file.size) return Promise.reject(new Error("This file is empty. Choose another file."));
  const type = file.type || "";
  const lower = (file.name || "").toLowerCase();
  const mimeOk =
    ALLOWED_MIMES.includes(type) ||
    lower.endsWith(".pdf") ||
    lower.endsWith(".png") ||
    lower.endsWith(".jpg") ||
    lower.endsWith(".jpeg");
  if (!mimeOk) {
    return Promise.reject(new Error("Upload a valid PDF, PNG, JPG, or JPEG file."));
  }
  if (imagesOnly && (type === "application/pdf" || lower.endsWith(".pdf"))) {
    return Promise.reject(new Error("Upload a PNG or JPG photograph."));
  }
  if (file.size > maxBytes) {
    return Promise.reject(
      new Error(`File "${file.name}" exceeds the ${Math.round(maxBytes / 1024)} KB limit.`),
    );
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onprogress = (ev) => {
      if (ev.lengthComputable && onProgress) {
        onProgress(Math.round((ev.loaded / ev.total) * 100));
      }
    };
    reader.onload = () => {
      onProgress?.(100);
      const dataUrl = String(reader.result || "");
      const base64 = dataUrl.split(",")[1] || "";
      const mimeType =
        type ||
        (lower.endsWith(".pdf")
          ? "application/pdf"
          : lower.endsWith(".png")
            ? "image/png"
            : "image/jpeg");
      resolve({
        name: file.name,
        size: file.size,
        mimeType,
        base64,
        dataUrl,
      });
    };
    reader.onerror = () => reject(new Error("Failed to read file."));
    reader.readAsDataURL(file);
  });
}

export const StoredDocPreview = ({ doc }) => <PreviewButton doc={doc} />;

export default function DocumentUploadField({
  label,
  ariaLabel,
  description = "",
  required = false,
  multiple = false,
  maxBytes = 2097152,
  value = null,
  values = [],
  onChange,
  onChangeMultiple,
  existingDocs = [],
  onRemoveExisting,
  removedIds = [],
  disabled = false,
  subtypeOptions = null,
  subtypeValue = "",
  onSubtypeChange,
  subtypeAriaLabel,
  imagesOnly = false,
  error: missing = "",
  children,
}) {
  const { t } = useTranslation();
  const input = useRef(null);
  const [progress, setProgress] = useState(0);
  const [failed, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const error = failed || missing;

  const visibleExisting = (existingDocs || []).filter(
    (d) => !removedIds.includes(d._id) && !removedIds.includes(`${d.kind}:${d._id}`),
  );
  const latestDoc = visibleExisting[0] || null;
  const statusText = latestDoc?.verificationStatus || latestDoc?.status || "";
  const statusRemarks = latestDoc?.remarks || "";

  async function handleFiles(fileList) {
    setError("");
    setProgress(0);
    if (!fileList || !fileList.length) return;
    try {
      if (multiple) {
        const parsed = [];
        for (const f of [...fileList].slice(0, 10)) {
          parsed.push(await readDocFile(f, maxBytes, setProgress, imagesOnly));
        }
        onChangeMultiple?.([...(values || []), ...parsed].slice(0, 10));
      } else {
        const parsed = await readDocFile(fileList[0], maxBytes, setProgress, imagesOnly);
        onChange?.(parsed);
      }
    } catch (err) {
      setError(err.message || "Invalid file.");
      setProgress(0);
    }
  }

  function removeLocal(index = null) {
    setError("");
    setProgress(0);
    if (multiple && index !== null) {
      onChangeMultiple?.((values || []).filter((_, i) => i !== index));
    } else {
      onChange?.(null);
    }
  }

  const staged = multiple ? values || [] : value ? [value] : [];
  const has = staged.length > 0 || visibleExisting.length > 0;
  return (
    <div className="ef-doc ef-upload" data-invalid={error ? "" : undefined} data-ready={has ? "" : undefined}>
      <div className="ef-doc-head">
        <div className="min-w-0">
          <b>{t(label)}</b>
          <div className="ef-doc-meta">
            {t(imagesOnly ? "PNG or JPG" : "PDF, PNG or JPG")}, {t("up to {{kb}} KB", { kb: Math.round(maxBytes / 1024) })}
          </div>
        </div>
        {statusText ? <Status value={statusText} /> : <Status value={t(required ? "Required" : "Optional")} tone={required ? (has ? "success" : "warning") : "neutral"} />}
      </div>
      {description && <small>{t(description)}</small>}
      {statusRemarks && (
        <p className="ef-note" data-tone="warning">
          {t("Reviewer reason")}: {statusRemarks}
        </p>
      )}

      {subtypeOptions && (
        <select aria-label={subtypeAriaLabel || `${label} Type`} value={subtypeValue} disabled={disabled} onChange={(e) => onSubtypeChange?.(e.target.value)}>
          {subtypeOptions.map((opt) => (
            <option key={opt} value={opt}>
              {t(opt)}
            </option>
          ))}
        </select>
      )}

      {visibleExisting.map((doc) => (
        <div key={doc._id} className="ef-upload-file">
          <FileText size={18} aria-hidden="true" />
          <span className="ef-upload-name">
            {doc.label}
            {doc.subtype ? ` (${doc.subtype})` : ""}
            <small>
              {doc.format}, {new Date((doc.uploaded || 0) * 1000).toLocaleString()}
            </small>
          </span>
          <StoredDocPreview doc={doc} />
          {onRemoveExisting && !required && (
            <button type="button" className="ef-icon-btn" disabled={disabled} aria-label={`${t("Remove")} ${doc.label}`} onClick={() => onRemoveExisting(doc)}>
              <Trash2 size={16} aria-hidden="true" />
            </button>
          )}
        </div>
      ))}

      {staged.map((item, i) => (
        <div key={item.name + i} className="ef-upload-file">
          {item.mimeType === "application/pdf" ? <FileText size={18} aria-hidden="true" /> : <img alt="" src={item.dataUrl} />}
          <span className="ef-upload-name">
            {item.name}
            <small>{Math.max(1, Math.round(item.size / 1024))} KB</small>
          </span>
          <button type="button" className="ef-icon-btn" aria-label={`${t("Preview")} ${item.name}`} onClick={() => setPreview(item)}>
            <Eye size={16} aria-hidden="true" />
          </button>
          <button type="button" className="ef-icon-btn" disabled={disabled} aria-label={`${t("Remove")} ${item.name}`} onClick={() => removeLocal(multiple ? i : null)}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      ))}

      {progress > 0 && progress < 100 && (
        <div className="ef-progress-track" role="progressbar" aria-label={t("Reading the file")} aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
          <div className="ef-progress-fill" style={{ width: progress + "%" }} />
        </div>
      )}
      {error && (
        <small className="ef-danger-text" role="alert">
          {t(error)}
        </small>
      )}
      {children}

      <input
        ref={input}
        type="file"
        className="sr-only"
        tabIndex={-1}
        aria-label={ariaLabel || label}
        multiple={multiple}
        disabled={disabled}
        accept={imagesOnly ? "image/png,image/jpeg,.png,.jpg,.jpeg" : "application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"}
        onChange={async (e) => {
          const field = e.target;
          await handleFiles(field.files);
          field.value = ""; // the same file can be chosen again after it was removed
        }}
      />
      {(!multiple || staged.length < 10) && (
        <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm ef-upload-pick" disabled={disabled} aria-label={`${t(multiple ? "Add file" : has ? "Replace" : "Choose file")}: ${t(label)}`} onClick={() => input.current?.click()}>
          {has && !multiple ? <RefreshCw size={15} aria-hidden="true" /> : <Upload size={15} aria-hidden="true" />} {t(multiple ? "Add file" : has ? "Replace" : "Choose file")}
        </button>
      )}
      {preview && (
        <Dialog open size="md" title={preview.name} onClose={() => setPreview(null)}>
          {preview.mimeType === "application/pdf" ? <iframe title={preview.name} src={preview.dataUrl} className="w-full h-[60vh] border rounded" /> : <img alt={preview.name} src={preview.dataUrl} className="max-h-[60vh] mx-auto rounded" />}
        </Dialog>
      )}
    </div>
  );
}
