import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Camera, RefreshCw, Trash2 } from "lucide-react";
import { Dialog, Status } from "./admin/ui";

export default function LiveSelfieCapture({
  value = "",
  onChange,
  disabled = false,
  required = true,
  existingDoc = null,
  verificationStatus = "",
  verificationRemarks = "",
  error = "",
}) {
  const { t } = useTranslation();
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const wanted = useRef(false);
  const [open, setOpen] = useState(false);
  const [streaming, setStreaming] = useState(false);
  const [draft, setDraft] = useState("");
  const [cameraError, setCameraError] = useState("");
  const [loadingCamera, setLoadingCamera] = useState(false);

  function stopTracks() {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore track cleanup errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      try {
        videoRef.current.srcObject = null;
      } catch {
        // ignore video cleanup errors
      }
    }
    setStreaming(false);
  }

  useEffect(() => {
    return () => ((wanted.current = false), stopTracks());
  }, []);

  useEffect(() => {
    if (!streaming || !videoRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    videoRef.current.play().catch(() => {});
  }, [streaming]);

  async function startCamera() {
    setCameraError("");
    setDraft("");
    stopTracks();
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        "Camera API is unavailable in this browser or context. Use a supported browser over HTTPS or localhost with a connected camera.",
      );
      return;
    }
    setLoadingCamera(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "user" }, width: { ideal: 640 }, height: { ideal: 480 } },
        audio: false,
      });
      if (!wanted.current) return stream.getTracks().forEach((track) => track.stop());
      streamRef.current = stream;
      setStreaming(true);
    } catch (err) {
      const name = err?.name || "";
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        setCameraError(
          "Camera permission was denied. Allow camera access in your browser site settings and click Retry camera.",
        );
      } else if (name === "NotFoundError" || name === "DevicesNotFoundError") {
        setCameraError(
          "No camera device was detected. Connect a webcam or front-facing camera and click Retry camera.",
        );
      } else {
        setCameraError(
          "Unable to open camera (" + (err?.message || "device error") + "). Ensure no other app is locking the camera.",
        );
      }
    } finally {
      setLoadingCamera(false);
    }
  }

  function openCaptureWindow() {
    wanted.current = true;
    setOpen(true);
    setTimeout(() => startCamera(), 0);
  }

  function closeCaptureWindow() {
    wanted.current = false;
    stopTracks();
    setDraft("");
    setCameraError("");
    setOpen(false);
  }

  function handleCapture() {
    const video = videoRef.current;
    if (!video) return;
    const width = video.videoWidth || 480;
    const height = video.videoHeight || 360;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    const dataUrl = canvas.toDataURL("image/png");
    const b64 = dataUrl.split(",")[1] || "";
    stopTracks();
    setDraft(b64);
  }

  function handleConfirm() {
    if (!draft) return;
    stopTracks();
    onChange?.(draft, "live_camera");
    setDraft("");
    setOpen(false);
  }

  const effectiveStatus = verificationStatus || existingDoc?.verificationStatus || existingDoc?.status || "";
  const effectiveRemarks = verificationRemarks || existingDoc?.remarks || "";

  return (
    <div className="ef-doc ef-upload" data-testid="live-selfie-box" data-invalid={error ? "" : undefined} data-ready={value || existingDoc ? "" : undefined}>
      <div className="ef-doc-head">
        <div className="min-w-0">
          <b>{t("Live Selfie")}</b>
          <div className="ef-doc-meta">{t("Taken with your camera now. Gallery photos are not accepted.")}</div>
        </div>
        {effectiveStatus ? <Status value={effectiveStatus} /> : <Status value={t(required ? "Required" : "Optional")} tone={required ? (value ? "success" : "warning") : "neutral"} />}
      </div>
      {effectiveRemarks && (
        <p className="ef-note" data-tone="warning">
          {t("Reviewer note")}: {effectiveRemarks}
        </p>
      )}
      {value ? (
        <div className="ef-upload-file">
          <img alt={t("Confirmed live selfie preview")} src={`data:image/png;base64,${value}`} />
          <span className="ef-upload-name">{t("Live selfie captured and confirmed.")}</span>
          <button type="button" className="ef-icon-btn" disabled={disabled} aria-label={t("Clear captured selfie")} onClick={() => onChange?.("", "")}>
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
      ) : (
        existingDoc && (
          <small>
            {t("Existing live selfie on file")} ({new Date((existingDoc.uploaded || 0) * 1000).toLocaleString()})
          </small>
        )
      )}
      {error && (
        <small className="ef-danger-text" role="alert">
          {t(error)}
        </small>
      )}
      <button type="button" className="ef-btn ef-btn-secondary ef-btn-sm ef-upload-pick" disabled={disabled} onClick={openCaptureWindow}>
        {value || existingDoc ? <RefreshCw size={15} aria-hidden="true" /> : <Camera size={15} aria-hidden="true" />} {t(value || existingDoc ? "Retake Live Selfie" : "Capture Live Selfie")}
      </button>

      {open && (
        <Dialog
          open
          size="sm"
          label="Live Selfie Camera"
          title={t("Live Selfie Camera")}
          onClose={closeCaptureWindow}
          footer={
            <>
              <button type="button" className="ef-btn ef-btn-secondary" onClick={closeCaptureWindow}>
                {t("Cancel")}
              </button>
              {draft ? (
                <>
                  <button type="button" className="ef-btn ef-btn-secondary" onClick={startCamera}>
                    {t("Retake")}
                  </button>
                  <button type="button" className="ef-btn ef-btn-primary" onClick={handleConfirm}>
                    {t("Confirm")}
                  </button>
                </>
              ) : (
                <button type="button" className="ef-btn ef-btn-primary" disabled={!streaming || loadingCamera} onClick={handleCapture}>
                  <Camera size={16} aria-hidden="true" /> {t("Capture")}
                </button>
              )}
            </>
          }
        >
          {loadingCamera && <p role="status">{t("Requesting camera permission...")}</p>}
          {cameraError && (
            <div role="alert" className="ef-note" data-tone="danger">
              <p>{t(cameraError)}</p>
              <button type="button" className="underline mt-1" onClick={startCamera}>
                {t("Retry camera")}
              </button>
            </div>
          )}
          {draft ? (
            <img alt={t("Captured selfie snapshot")} className="w-full max-h-72 object-contain rounded" src={`data:image/png;base64,${draft}`} />
          ) : (
            !cameraError && <video ref={videoRef} autoPlay playsInline muted className="w-full max-h-72 bg-black rounded" />
          )}
        </Dialog>
      )}
    </div>
  );
}
