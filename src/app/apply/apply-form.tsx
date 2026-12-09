"use client";

import {
  Camera,
  CheckCircle2,
  Copy,
  ImageUp,
  Loader2,
  Mail,
  PenLine,
  Phone,
  Printer,
  QrCode,
  RefreshCw,
  ShieldCheck,
  TimerReset,
  TriangleAlert,
  UserRound,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import { GRADE_LEVELS, TRACK_STRANDS } from "@/lib/fields";
import { checkEmail, checkPhMobile, formatPhMobile } from "@/lib/format-check";
import SelectField from "@/components/select-field";
import { DialogFrame } from "@/components/modal";
import SignatureField from "./signature-field";

type FieldErrors = Record<string, string>;

const MAX_PHOTO_MB = 5;
const IDLE_LIMIT_MS = 30 * 60 * 1000;
const IDLE_WARNING_MS = 27 * 60 * 1000;
const PING_EVERY_MS = 60 * 1000;
const CROP_W = 300;
const CROP_H = 400;

function SectionHeader({
  step,
  title,
  description,
  Icon,
  badge,
}: {
  step: number;
  title: string;
  description: string;
  Icon: typeof UserRound;
  badge?: string;
}) {
  return (
    <div className="mb-4 flex items-start gap-3 border-b pb-4" style={{ borderColor: "var(--line)" }}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-[var(--bg)] text-muted" style={{ borderColor: "var(--line)" }}>
        <Icon className="h-4 w-4" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-[var(--academic-blue)]">Step {step} of 4</p>
        <h2 className="text-base font-semibold text-[var(--ink)]">{title}</h2>
        <p className="text-muted mt-1 text-sm leading-5">{description}</p>
      </div>
      {badge && (
        <span
          className="shrink-0 rounded-md border px-2 py-1 text-xs font-medium"
          style={{ borderColor: "var(--danger)", color: "var(--danger)" }}
        >
          {badge}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Canvas crop editor (native Canvas only — zero extra dependencies)
// ---------------------------------------------------------------------------
function CropModal({
  src,
  onConfirm,
  onCancel,
}: {
  src: string;
  onConfirm: (blob: Blob, previewUrl: string) => void;
  onCancel: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [scale, setScale] = useState(1);
  const [minScale, setMinScale] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinch = useRef<{
    initialDist: number;
    initialScale: number;
    startPos: { x: number; y: number };
    center: { x: number; y: number };
  } | null>(null);
  const drag = useRef<{ startPos: { x: number; y: number }; startPointer: { x: number; y: number } } | null>(null);

  const canvasPos = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect) return { x: clientX, y: clientY };
      return { x: clientX - rect.left, y: clientY - rect.top };
    },
    [],
  );

  const clampScale = useCallback(
    (s: number) => Math.max(minScale, Math.min(minScale * 4, s)),
    [minScale],
  );

  const clamp = useCallback(
    (p: { x: number; y: number }, s: number) => {
      const img = imgRef.current;
      if (!img) return p;
      const w = img.naturalWidth * s;
      const h = img.naturalHeight * s;
      return {
        x: Math.min(0, Math.max(CROP_W - w, p.x)),
        y: Math.min(0, Math.max(CROP_H - h, p.y)),
      };
    },
    [],
  );

  // Zooms around canvas point (cx, cy) so that point stays pinned under the finger/cursor.
  const zoomAround = useCallback(
    (startPos: { x: number; y: number }, startScale: number, cx: number, cy: number, nextScale: number) => {
      return {
        x: cx - (nextScale / startScale) * (cx - startPos.x),
        y: cy - (nextScale / startScale) * (cy - startPos.y),
      };
    },
    [],
  );

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      const cover = Math.max(CROP_W / img.naturalWidth, CROP_H / img.naturalHeight);
      setScale(cover);
      setMinScale(cover);
      setPos({
        x: (CROP_W - img.naturalWidth * cover) / 2,
        y: (CROP_H - img.naturalHeight * cover) / 2,
      });
    };
    img.src = src;
  }, [src]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, CROP_W, CROP_H);
    ctx.drawImage(img, pos.x, pos.y, img.naturalWidth * scale, img.naturalHeight * scale);
    ctx.strokeStyle = "rgba(229,168,35,.9)";
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, CROP_W - 2, CROP_H - 2);
  }, [scale, pos]);

  const confirm = () => {
    const img = imgRef.current;
    if (!img) return;
    const factor = 2;
    const out = document.createElement("canvas");
    out.width = CROP_W * factor;
    out.height = CROP_H * factor;
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(
      img,
      clamp(pos, scale).x * factor,
      clamp(pos, scale).y * factor,
      img.naturalWidth * scale * factor,
      img.naturalHeight * scale * factor,
    );
    out.toBlob(
      (blob) => {
        if (!blob) return;
        onConfirm(blob, URL.createObjectURL(blob));
      },
      "image/jpeg",
      0.92,
    );
  };

  return (
    <DialogFrame label="Crop photo" onClose={onCancel} panelClassName="p-5">
      {(requestClose) => (
        <>
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-sm font-bold">Adjust Photo</h3>
            <button type="button" className="btn-ghost btn btn-sm" onClick={requestClose} aria-label="Cancel crop">
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-muted mb-3 text-xs">
          Drag to position and use the slider to zoom. The photo is cropped to a
          3×4 ID portrait.
        </p>
        <div className="flex justify-center">
          <canvas
            ref={canvasRef}
            width={CROP_W}
            height={CROP_H}
            className="rounded-md"
            style={{ cursor: "grab", maxWidth: "100%", touchAction: "none" }}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              const p = canvasPos(e.clientX, e.clientY);
              pointers.current.set(e.pointerId, { x: p.x, y: p.y });
              if (pointers.current.size === 2) {
                // Two distinct pointers down -> start pinch. (Decide from the
                // size *after* inserting: a reused pointerId, e.g. the desktop
                // mouse, overwrites instead of growing the map.)
                const ids = Array.from(pointers.current.values());
                const a = ids[0];
                const b = ids[1];
                if (a && b) {
                  drag.current = null;
                  pinch.current = {
                    initialDist: Math.hypot(b.x - a.x, b.y - a.y),
                    initialScale: scale,
                    startPos: pos,
                    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
                  };
                }
              } else if (pointers.current.size === 1) {
                // Single pointer -> start drag
                pinch.current = null;
                drag.current = { startPos: pos, startPointer: p };
              }
            }}
            onPointerMove={(e) => {
              const p = canvasPos(e.clientX, e.clientY);
              pointers.current.set(e.pointerId, { x: p.x, y: p.y });
              if (pinch.current) {
                // Pinch zoom
                const ids = Array.from(pointers.current.values());
                const a = ids[0];
                const b = ids[1];
                if (a && b) {
                  const dist = Math.hypot(b.x - a.x, b.y - a.y);
                  if (dist > 0 && pinch.current.initialDist > 0) {
                    const nextScale = clampScale(
                      pinch.current.initialScale * (dist / pinch.current.initialDist),
                    );
                    setScale(nextScale);
                    setPos(
                      zoomAround(
                        pinch.current.startPos,
                        pinch.current.initialScale,
                        pinch.current.center.x,
                        pinch.current.center.y,
                        nextScale,
                      ),
                    );
                  }
                }
              } else if (drag.current) {
                // Drag/pan
                setPos(
                  clamp(
                    {
                      x: drag.current.startPos.x + (p.x - drag.current.startPointer.x),
                      y: drag.current.startPos.y + (p.y - drag.current.startPointer.y),
                    },
                    scale,
                  ),
                );
              }
            }}
            onPointerUp={(e) => {
              pointers.current.delete(e.pointerId);
              if (pointers.current.size < 2) {
                pinch.current = null;
                // Hand off to a single-pointer drag with the finger still down.
                const remaining = Array.from(pointers.current.values())[0];
                drag.current = remaining ? { startPos: pos, startPointer: remaining } : null;
              }
            }}
            onPointerCancel={(e) => {
              pointers.current.delete(e.pointerId);
              if (pointers.current.size < 2) {
                pinch.current = null;
                const remaining = Array.from(pointers.current.values())[0];
                drag.current = remaining ? { startPos: pos, startPointer: remaining } : null;
              }
            }}
            onWheel={(e) => {
              e.preventDefault();
              const p = canvasPos(e.clientX, e.clientY);
              const factor = e.deltaY < 0 ? 1.1 : 0.9;
              const nextScale = clampScale(scale * factor);
              if (nextScale !== scale) {
                setScale(nextScale);
                setPos(zoomAround(pos, scale, p.x, p.y, nextScale));
              }
            }}
          />
        </div>
        <p className="mt-3 text-center text-xs" style={{ color: "var(--muted)" }}>
          Pinch to zoom · Drag to move · Scroll wheel to zoom (desktop)
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-outline" onClick={requestClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={confirm}>
            Use this photo
          </button>
        </div>
        </>
      )}
    </DialogFrame>
  );
}

// ---------------------------------------------------------------------------
// Webcam capture
// ---------------------------------------------------------------------------
function CameraModal({
  onCaptured,
  onCancel,
}: {
  onCaptured: (dataUrl: string) => void;
  onCancel: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setError("Camera capture is not supported by this browser. Please use file upload instead.");
          return;
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
      } catch {
        if (!cancelled) {
          setError("Camera access was denied or is unavailable. You may upload a photo file instead.");
        }
      }
    })();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const capture = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0);
    onCaptured(canvas.toDataURL("image/jpeg", 0.95));
  };

  return (
    <DialogFrame label="Take photo" onClose={onCancel} panelClassName="p-5">
      {(requestClose) => (
        <>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-sm font-bold">Take Photo</h3>
          <button type="button" className="btn-ghost btn btn-sm" onClick={requestClose} aria-label="Close camera">
            <X className="h-4 w-4" />
          </button>
        </div>
        {error ? (
          <p className="rounded-md border p-3 text-sm" style={{ borderColor: "var(--line-strong)", color: "var(--danger)" }}>
            {error}
          </p>
        ) : (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="w-full rounded-md bg-black"
              aria-label="Camera preview"
            />
            <p className="text-muted mt-2 text-xs">
              Use a plain, well-lit background. Face the camera straight on — no filters,
              hats, or sunglasses.
            </p>
          </>
        )}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" className="btn btn-outline" onClick={requestClose}>
            Cancel
          </button>
          {!error && (
            <button type="button" className="btn btn-primary" onClick={capture}>
              <Camera className="h-4 w-4" aria-hidden /> Capture
            </button>
          )}
        </div>
        </>
      )}
    </DialogFrame>
  );
}

// ---------------------------------------------------------------------------
// Main application form
// ---------------------------------------------------------------------------
const EMPTY_VALUES: Record<string, string> = {
  studentIdNumber: "",
  firstName: "",
  middleName: "",
  lastName: "",
  suffix: "",
  address: "",
  gradeLevel: "",
  trackStrand: "",
  email: "",
  contactNumber: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
  consent: "",
};

export default function ApplyForm({
  csrfToken,
  tokenLabel,
  privacyNotice,
  schoolName,
}: {
  csrfToken: string;
  tokenLabel: string;
  privacyNotice: string;
  schoolName: string;
}) {
  const draftKey = "sjaa_apply_draft:" + csrfToken;
  const [values, setValues] = useState<Record<string, string>>(() => {
    try {
      const raw = sessionStorage.getItem(draftKey);
      if (raw) {
        const draft = JSON.parse(raw);
        if (draft && typeof draft === "object" && !Array.isArray(draft)) {
          return { ...EMPTY_VALUES, ...draft };
        }
      }
    } catch {
      /* ignore malformed draft */
    }
    return EMPTY_VALUES;
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState("");
  const [successCode, setSuccessCode] = useState("");
  const [successDate, setSuccessDate] = useState("");
  const [receiptMessage, setReceiptMessage] = useState("");
  const [photoBlob, setPhotoBlob] = useState<Blob | null>(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [signature, setSignature] = useState("");
  const [cropSrc, setCropSrc] = useState("");
  const [cameraOpen, setCameraOpen] = useState(false);
  const [formError, setFormError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrls = useRef(new Set<string>());
  const submissionInFlight = useRef(false);
  const [idleState, setIdleState] = useState<"active" | "warning" | "expired">("active");
  const lastActive = useRef(0);
  const lastPing = useRef(0);

  // Idle protection: the form only stays on this phone while the student keeps using it.
  useEffect(() => {
    if (successCode) return;
    const now = () => Date.now();
    lastActive.current = now();
    lastPing.current = now();
    const markActive = () => {
      lastActive.current = now();
    };
    const events = ["pointerdown", "keydown", "touchstart", "scroll", "input"] as const;
    events.forEach((name) => window.addEventListener(name, markActive, { passive: true, capture: true }));

    async function tick() {
      const idle = now() - lastActive.current;
      if (idle >= IDLE_LIMIT_MS) {
        setIdleState("expired");
        return;
      }
      setIdleState(idle >= IDLE_WARNING_MS ? "warning" : "active");
      if (lastActive.current > lastPing.current && now() - lastPing.current >= PING_EVERY_MS) {
        lastPing.current = now();
        try {
          const res = await fetch("/api/apply/keepalive", { method: "POST", headers: { "x-csrf-token": csrfToken } });
          if (res.status === 401) setIdleState("expired");
        } catch {
          /* offline: the next tick retries */
        }
      }
    }
    const timer = window.setInterval(() => void tick(), 10_000);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      events.forEach((name) => window.removeEventListener(name, markActive, { capture: true }));
    };
  }, [csrfToken, successCode]);

  useEffect(() => () => {
    previewUrls.current.forEach((url) => URL.revokeObjectURL(url));
    previewUrls.current.clear();
  }, []);

  const releasePreviewUrl = (url: string) => {
    if (url.startsWith("blob:") && previewUrls.current.delete(url)) {
      URL.revokeObjectURL(url);
    }
  };

  const isShs = values.gradeLevel === "Grade 11" || values.gradeLevel === "Grade 12";

  // Persist values as the student types (debounced). Cleared on submit/expiry.
  useEffect(() => {
    if (successCode) return;
    const id = setTimeout(() => {
      try {
        sessionStorage.setItem(draftKey, JSON.stringify(values));
      } catch {
        /* quota full: draft simply isn't persisted this tick */
      }
    }, 800);
    return () => clearTimeout(id);
  }, [values, draftKey, successCode]);

  useEffect(() => {
    if (idleState === "expired") {
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
    }
  }, [idleState, draftKey]);

  const set = (name: string) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    const value = e.target.value;
    setValues((v) =>
      name === "gradeLevel" && value !== "Grade 11" && value !== "Grade 12"
        ? { ...v, gradeLevel: value, trackStrand: "" }
        : { ...v, [name]: value },
    );
    setErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      if (name === "gradeLevel") delete next.trackStrand;
      return next;
    });
    if (formError) setFormError("");
  };

  const pickFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setPhotoError("Only JPG or PNG images are allowed.");
      e.target.value = "";
      return;
    }
    if (file.size > MAX_PHOTO_MB * 1024 * 1024) {
      setPhotoError(`Photo must be ${MAX_PHOTO_MB} MB or smaller.`);
      e.target.value = "";
      return;
    }
    setPhotoError("");
    const previewUrl = URL.createObjectURL(file);
    previewUrls.current.add(previewUrl);
    setCropSrc(previewUrl);
    e.target.value = "";
  };

  const setPhotoError = (message: string) =>
    setErrors((prev) => ({ ...prev, photo: message }));

  const applyCropped = (blob: Blob, previewUrl: string) => {
    setPhotoBlob(blob);
    if (photoUrl) releasePreviewUrl(photoUrl);
    if (cropSrc) releasePreviewUrl(cropSrc);
    previewUrls.current.add(previewUrl);
    setPhotoUrl(previewUrl);
    setCropSrc("");
    setErrors((prev) => {
      const next = { ...prev };
      delete next.photo;
      return next;
    });
  };

  const clearPhoto = () => {
    setPhotoBlob(null);
    if (photoUrl) releasePreviewUrl(photoUrl);
    setPhotoUrl("");
  };

  const closeCrop = () => {
    if (cropSrc) releasePreviewUrl(cropSrc);
    setCropSrc("");
  };

  const resetAll = () => {
    setValues(EMPTY_VALUES);
    setErrors({});
    setServerError("");
    setFormError("");
    setSuccessCode("");
    setSuccessDate("");
    setReceiptMessage("");
    clearPhoto();
    closeCrop();
    clearStudentSignature();
    try {
      sessionStorage.removeItem(draftKey);
    } catch {
      /* ignore */
    }
  };

  const clearStudentSignature = () => {
    setSignature("");
    setErrors((current) => {
      const next = { ...current };
      delete next.studentSignature;
      return next;
    });
  };

  const printReceipt = () => {
    const clearPrintMode = () => {
      delete document.documentElement.dataset.printReceipt;
    };
    document.documentElement.dataset.printReceipt = "true";
    window.addEventListener("afterprint", clearPrintMode, { once: true });
    window.print();
  };

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting || submissionInFlight.current) return;
    setServerError("");
    setErrors({});
    setFormError("");

    // One message for the whole form when required fields are still empty,
    // instead of per-field warning texts.
    const REQUIRED: (keyof typeof EMPTY_VALUES)[] = [
      "studentIdNumber",
      "firstName",
      "lastName",
      "address",
      "gradeLevel",
      "email",
      "emergencyContactName",
      "emergencyContactPhone",
      "consent",
    ] as const;
    const missing = REQUIRED.find((name) => !String(values[name] ?? "").trim());
    if (missing) {
      setFormError("Please complete all the required fields before you submit.");
      document.getElementById(`f_${missing}`)?.focus();
      return;
    }

    const formatErrors: FieldErrors = {};
    for (const name of ["email", "contactNumber", "emergencyContactPhone"] as const) {
      if (name === "contactNumber" && !values[name].trim()) continue;
      const problem = formatCheckFor(name, values[name]);
      if (problem) formatErrors[name] = problem;
    }
    const firstBad = Object.keys(formatErrors)[0];
    if (firstBad) {
      setErrors(formatErrors);
      document.getElementById(`f_${firstBad}`)?.focus();
      return;
    }
    if (!photoBlob) {
      setPhotoError("An ID photo is required to submit your application.");
      document.getElementById("photo_upload")?.focus();
      return;
    }
    if (!signature) {
      setErrors((current) => ({
        ...current,
        studentSignature: "Please add your signature — sign manually or upload an e-signature.",
      }));
      document.getElementById("student_signature")?.focus();
      return;
    }

    submissionInFlight.current = true;
    const fd = new FormData();
    for (const [k, v] of Object.entries(values)) fd.set(k, v);
    fd.set("consent", values.consent ? "true" : "");
    if (photoBlob) fd.set("photo", photoBlob, "photo.jpg");
    fd.set("studentSignature", signature);
    setSubmitting(true);
    try {
      const res = await fetch("/api/apply", {
        method: "POST",
        headers: { "x-csrf-token": csrfToken },
        body: fd,
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; applicationCode: string; submittedAt: string }
        | { ok: false; error: string; errors?: FieldErrors }
        | null;

      if (!data) {
        setServerError("An unexpected error occurred. Please try again.");
        return;
      }
      if (res.status === 201 && data.ok) {
        setSuccessCode(data.applicationCode);
        setSuccessDate(data.submittedAt);
        try {
          sessionStorage.removeItem(draftKey);
        } catch {
          /* ignore */
        }
        return;
      }
      if ("errors" in data && data.errors) {
        setErrors(data.errors);
        const first = Object.keys(data.errors)[0];
        if (first) {
          const fieldId =
            first === "studentSignature"
              ? "student_signature"
              : first === "photo"
                ? "photo_upload"
                : `f_${first}`;
          document.getElementById(fieldId)?.focus();
        }
      }
      setServerError("error" in data ? data.error : "Submission failed. Please review the form.");
    } catch {
      setServerError("Network error. Please check your connection and try again.");
    } finally {
      submissionInFlight.current = false;
      setSubmitting(false);
    }
  }

  const formatCheckFor = (name: string, value: string): string | null => {
    if (name === "email") return checkEmail(value);
    if (name === "contactNumber") return checkPhMobile(value, "contact number");
    if (name === "emergencyContactPhone")
      return value.trim() ? checkPhMobile(value, "emergency number") : "Emergency contact phone is required.";
    return null;
  };

  const onFieldBlur = (name: keyof typeof EMPTY_VALUES) => {
    if (name !== "email" && name !== "contactNumber" && name !== "emergencyContactPhone") return;
    let value = values[name];
    if (name !== "email" && !checkPhMobile(value)) {
      const formatted = formatPhMobile(value);
      if (formatted !== value) {
        value = formatted;
        setValues((v) => ({ ...v, [name]: formatted }));
      }
    }
    if (!value.trim() && name !== "emergencyContactPhone") return;
    const problem = formatCheckFor(name, value);
    setErrors((prev) => {
      const next = { ...prev };
      if (problem) next[name] = problem;
      else delete next[name];
      return next;
    });
  };

  const isFormatValid = (name: keyof typeof EMPTY_VALUES) =>
    Boolean(values[name].trim()) && !errors[name] && !formatCheckFor(name, values[name]);

  const field = (
    name: keyof typeof EMPTY_VALUES,
    label: string,
    opts: {
      type?: string;
      required?: boolean;
      placeholder?: string;
      autoComplete?: string;
      inputMode?: "text" | "tel" | "email" | "numeric";
      hint?: string;
      half?: boolean;
      Icon?: typeof Mail;
      validate?: boolean;
    } = {},
  ) => {
    const Icon = opts.Icon;
    const showValid = opts.validate && isFormatValid(name);
    return (
      <div className={opts.half ? "" : "sm:col-span-2"}>
        <label className="lbl" htmlFor={`f_${name}`}>
          {label}
          {opts.required && <span style={{ color: "var(--danger)" }}> *</span>}
        </label>
        <div className="field-wrap">
          {Icon && <Icon className="field-icon" aria-hidden />}
          <input
            id={`f_${name}`}
            name={name}
            type={opts.type || "text"}
            className={`inp ${Icon ? "inp-icon" : ""} ${showValid ? "inp-valid" : ""}`}
            required={opts.required}
            value={values[name]}
            onChange={set(name)}
            onBlur={opts.validate ? () => onFieldBlur(name) : undefined}
            placeholder={opts.placeholder}
            autoComplete={opts.autoComplete}
            inputMode={opts.inputMode}
            aria-invalid={Boolean(errors[name])}
            aria-describedby={errors[name] ? `e_${name}` : opts.hint ? `h_${name}` : undefined}
          />
          {showValid && <CheckCircle2 className="field-ok" aria-label="Looks good" />}
        </div>
        {opts.hint && !errors[name] && (
          <p id={`h_${name}`} className="field-hint">
            {opts.hint}
          </p>
        )}
        {errors[name] && (
          <p id={`e_${name}`} className="field-error field-error-box" role="alert">
            <TriangleAlert aria-hidden />
            <span>{errors[name]}</span>
          </p>
        )}
      </div>
    );
  };

  if (idleState === "expired" && !successCode) {
    return (
      <div className="card mx-auto max-w-xl p-8 text-center" role="alert">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full" style={{ background: "var(--bg)" }}>
          <TimerReset className="h-6 w-6" style={{ color: "var(--danger)" }} aria-hidden />
        </div>
        <h1 className="text-lg font-semibold">Your form timed out</h1>
        <p className="text-muted mt-2 text-sm leading-relaxed">
          To protect your information, the form closes after 30 minutes without activity, and what you typed has been cleared.
          Please scan the school&apos;s official application QR code again to start fresh — it only takes a few minutes.
        </p>
        <p className="text-muted mt-4 flex items-center justify-center gap-2 text-xs">
          <QrCode className="h-4 w-4" aria-hidden /> Tip: have your details and photo ready before you scan.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="application-form">
      {idleState === "warning" && !successCode && (
        <div
          className="sticky top-2 z-30 mb-4 flex items-start gap-2 rounded-md border px-4 py-3 text-sm shadow-md"
          style={{ borderColor: "var(--accent-fill)", background: "var(--card)" }}
          role="status"
        >
          <TimerReset className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            <strong>Still there?</strong> This form will close in about 3 minutes because of inactivity. Tap or type anything to keep going.
          </span>
        </div>
      )}
      <div className="mb-6">
        <div className="card overflow-hidden">
          <div className="h-1" style={{ background: "var(--accent-gold)" }} />
          <div className="p-5 sm:p-6">
            <p className="mb-2 text-xs font-medium" style={{ color: "var(--academic-blue)" }}>
              San Jose Adventist Academy · Student Services
            </p>
            <h1 className="text-2xl font-semibold">Student ID Application</h1>
            <p className="text-muted mt-2 max-w-2xl text-sm leading-relaxed">
              Complete the details below to request your official school ID. Your
              application will be reviewed by the Administration Office.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-muted">Application campaign</span>
              <span
                className="inline-flex max-w-full items-center rounded-full border px-3 py-1 font-semibold"
                style={{ borderColor: "var(--line-strong)", color: "var(--academic-blue)" }}
              >
                <span className="truncate">{tokenLabel}</span>
              </span>
            </div>
          </div>
        </div>
        <section className="mt-4 rounded-xl border px-4 py-4" style={{ borderColor: "var(--line)", background: "var(--card)" }} aria-label="What to prepare">
          <h2 className="text-sm font-semibold">Before you begin, have these ready</h2>
          <ol className="mt-3 grid gap-3 text-xs leading-relaxed sm:grid-cols-3">
            {[
              "Your Student ID / LRN, grade level and an email address you can open.",
              "A recent, clear JPG or PNG photo (up to 5 MB) with a plain background.",
              "About 5 minutes. The form closes after 30 minutes of no activity.",
            ].map((text, i) => (
              <li key={text} className="flex items-start gap-2.5">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--academic-blue)]/12 text-[11px] font-medium text-[var(--academic-blue)]">
                  {i + 1}
                </span>
                <span className="text-muted">{text}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      {formError && (
        <div
          className="mb-5 flex items-start gap-2 rounded-md border px-4 py-3 text-sm"
          style={{ borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger) 8%, var(--card))" }}
          role="alert"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--danger)" }} aria-hidden />
          <span>{formError}</span>
        </div>
      )}

      {serverError && (
        <div
          className="mb-5 flex items-start gap-2 rounded-md border px-4 py-3 text-sm"
          style={{ borderColor: "var(--danger)", background: "color-mix(in srgb, var(--danger) 8%, var(--card))" }}
          role="alert"
        >
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--danger)" }} aria-hidden />
          <span>{serverError}</span>
        </div>
      )}

      {/* --- Student information --- */}
      <section className="card mb-5 p-5 sm:p-6">
        <SectionHeader
          step={1}
          Icon={UserRound}
          title="Student information"
          description="Tell us who you are exactly as it appears on your school records."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {field("studentIdNumber", "Student ID / LRN Number", {
            required: true,
            placeholder: "e.g. 123456789012",
            autoComplete: "off",
            inputMode: "numeric",
            hint: "Type it exactly as shown on your school records or report card.",
          })}
          {field("firstName", "First Name", { required: true, autoComplete: "given-name", placeholder: "e.g. Maria", half: true })}
          {field("middleName", "Middle Name (optional)", { autoComplete: "additional-name", placeholder: "e.g. Santos", half: true })}
          {field("lastName", "Last Name", { required: true, autoComplete: "family-name", placeholder: "e.g. Dela Cruz", half: true })}
          {field("suffix", "Suffix (optional)", { placeholder: "e.g. Jr., III (leave blank if none)", half: true })}
          <div className="sm:col-span-2">
            <label className="lbl" htmlFor="f_address">
              Address <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <textarea
              id="f_address"
              className="inp"
              rows={2}
              value={values.address}
              onChange={set("address")}
              placeholder="House/Lot no., Street, Barangay, Municipality, Province"
              autoComplete="street-address"
              aria-invalid={Boolean(errors.address)}
            />
            {errors.address && (
              <p className="field-error" role="alert">
                {errors.address}
              </p>
            )}
          </div>
        </div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="lbl" htmlFor="f_gradeLevelSel">
              Grade Level <span style={{ color: "var(--danger)" }}>*</span>
            </label>
            <SelectField
              id="f_gradeLevelSel"
              className="inp"
              value={values.gradeLevel}
              onChange={set("gradeLevel")}
              aria-invalid={Boolean(errors.gradeLevel)}
            >
              <option value="">Select grade level…</option>
              {GRADE_LEVELS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </SelectField>
            {errors.gradeLevel && (
              <p className="field-error" role="alert">
                {errors.gradeLevel}
              </p>
            )}
          </div>
          <div>
            <label className="lbl" htmlFor="f_trackStrand">
              Track / Strand {isShs ? <span style={{ color: "var(--danger)" }}>*</span> : <span className="normal-case">(available for Grade 11–12)</span>}
            </label>
            <SelectField
              id="f_trackStrand"
              className="inp"
              value={values.trackStrand}
              onChange={set("trackStrand")}
              disabled={!isShs}
              aria-invalid={Boolean(errors.trackStrand)}
            >
              <option value="">{isShs ? "Select track / strand…" : "Select Grade 11 or 12 first"}</option>
              {TRACK_STRANDS.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </SelectField>
            {errors.trackStrand && (
              <p className="field-error" role="alert">
                {errors.trackStrand}
              </p>
            )}
          </div>
        </div>
      </section>

      {/* --- Contact & emergency --- */}
      <section className="card mb-5 p-5 sm:p-6">
        <SectionHeader
          step={2}
          Icon={Phone}
          title="Contact & emergency details"
          description="We use your email for updates and the emergency contact is printed on the back of your ID."
        />
        <div className="grid gap-4 sm:grid-cols-2">
          {field("email", "Student Email Address", {
            type: "text",
            required: true,
            autoComplete: "email",
            inputMode: "email",
            placeholder: "maria.delacruz@gmail.com",
            hint: "Use an email you check often — updates are sent here.",
            half: true,
            Icon: Mail,
            validate: true,
          })}
          {field("contactNumber", "Contact Number (optional)", {
            inputMode: "tel",
            autoComplete: "tel",
            placeholder: "09XX XXX XXXX",
            hint: "Starts with 09 or +63, 11 digits.",
            half: true,
            Icon: Phone,
            validate: true,
          })}
          {field("emergencyContactName", "Emergency Contact Person", {
            required: true,
            placeholder: "e.g. Juan Dela Cruz (parent or guardian)",
            half: true,
            Icon: UserRound,
          })}
          {field("emergencyContactPhone", "Emergency Contact Phone", {
            required: true,
            inputMode: "tel",
            placeholder: "09XX XXX XXXX",
            hint: "Printed on the back of your ID. Starts with 09 or +63, 11 digits.",
            half: true,
            Icon: Phone,
            validate: true,
          })}
        </div>
      </section>

      {/* --- Photo --- */}
      <section className="card mb-5 p-5 sm:p-6">
        <SectionHeader
          step={3}
          Icon={Camera}
          title="ID photo & signature"
          description="Both are printed on your ID."
          badge="Required"
        />
        <p className="text-muted mb-4 text-xs leading-relaxed">
          Use a recent photo with a plain background (JPG or PNG, up to {MAX_PHOTO_MB} MB). Take one with your camera or
          upload from your device, then crop it before submitting.
        </p>
        <div className="flex flex-col items-start gap-4 sm:flex-row">
          <div
            className="flex h-[200px] w-[150px] shrink-0 items-center justify-center overflow-hidden rounded-md border-2 border-dashed"
            style={{ borderColor: "var(--line-strong)", background: "var(--bg)" }}
          >
            {photoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={photoUrl} alt="Cropped ID photo preview" className="h-full w-full object-cover" />
            ) : (
              <Camera className="h-8 w-8" style={{ color: "var(--muted)" }} aria-hidden />
            )}
          </div>
          <div className="flex w-full flex-col gap-2">
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn btn-outline" onClick={() => setCameraOpen(true)}>
                <Camera className="h-4 w-4" aria-hidden /> Use Camera
              </button>
              <button
                id="photo_upload"
                type="button"
                className="btn btn-outline"
                onClick={() => fileInputRef.current?.click()}
                aria-describedby={errors.photo ? "e_photo" : undefined}
              >
                <ImageUp className="h-4 w-4" aria-hidden /> Upload Photo
              </button>
              {photoBlob && (
                <button type="button" className="btn btn-ghost" onClick={clearPhoto}>
                  <X className="h-4 w-4" aria-hidden /> Remove
                </button>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,.jpg,.jpeg,.png"
              className="hidden"
              onChange={pickFile}
              aria-label="Upload a photo file"
            />
            {photoBlob && (
              <p className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: "var(--success)" }}>
                <CheckCircle2 className="h-4 w-4" aria-hidden /> Photo ready — it will be attached to your application.
              </p>
            )}
            {errors.photo && (
              <p id="e_photo" className="field-error" role="alert">
                {errors.photo}
              </p>
            )}
          </div>
        </div>
        <div className="mt-6 border-t pt-5" style={{ borderColor: "var(--line)" }}>
          <SignatureField
            value={signature}
            onChange={(next) => {
              setSignature(next);
              if (next) {
                setErrors((current) => {
                  const rest = { ...current };
                  delete rest.studentSignature;
                  return rest;
                });
              }
            }}
            error={errors.studentSignature}
          />
        </div>
      </section>

      {/* --- Privacy & consent --- */}
      <section className="card mb-6 p-5 sm:p-6">
        <SectionHeader
          step={4}
          Icon={ShieldCheck}
          title="Privacy & confirmation"
          description="Read the notice, then confirm to submit."
        />
        <p className="text-muted text-xs leading-relaxed">{privacyNotice}</p>
        <label className="mt-4 flex cursor-pointer items-start gap-3 text-sm">
          <input
            id="f_consent"
            type="checkbox"
            className="mt-0.5 h-4 w-4 shrink-0"
            checked={Boolean(values.consent)}
            onChange={(e) => {
              setValues((v) => ({ ...v, consent: e.target.checked ? "on" : "" }));
              setErrors((prev) => {
                const next = { ...prev };
                delete next.consent;
                return next;
              });
            }}
            aria-invalid={Boolean(errors.consent)}
            aria-describedby={errors.consent ? "e_consent" : undefined}
          />
          <span>
            I have read and agree to the privacy notice above, and I confirm that the
            information I provided is true and correct.
          </span>
        </label>
        {errors.consent && (
          <p id="e_consent" className="field-error" role="alert">
            {errors.consent}
          </p>
        )}
      </section>

      <button type="submit" className="btn btn-gold w-full !py-3 text-base" disabled={submitting} aria-disabled={submitting}>
        {submitting ? (
          <>
            <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> Submitting…
          </>
        ) : (
          "Submit Application"
        )}
      </button>
      <p className="text-muted mt-3 text-center text-xs">
        Fields marked <span style={{ color: "var(--danger)" }}>*</span> are required. You
        will receive an Application Control Number after submitting — please save it.
      </p>

      {/* Modals */}
      {cameraOpen && (
        <CameraModal
          onCancel={() => setCameraOpen(false)}
          onCaptured={(dataUrl) => {
            setCameraOpen(false);
            setCropSrc(dataUrl);
          }}
        />
      )}
      {cropSrc && (
        <CropModal src={cropSrc} onCancel={closeCrop} onConfirm={applyCropped} />
      )}
      {successCode && (
        <DialogFrame label="Application submitted" panelClassName="p-6 text-center">
          {() => (
            <>
            <div
              className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full"
              style={{ background: "rgba(21,128,61,.12)" }}
            >
              <CheckCircle2 className="h-8 w-8" style={{ color: "var(--success)" }} aria-hidden />
            </div>
            <h3 className="text-lg font-semibold">Application Submitted</h3>
            <p className="text-muted mt-1 text-sm">
              Save your Application Control Number. The Administration Office will
              review your application and contact you using the email address you provided.
            </p>
            <div className="application-receipt-print rounded-xl border p-5 text-left" style={{ borderColor: "var(--line)" }}>
              <div className="text-center">
                <p className="text-xs font-medium" style={{ color: "var(--academic-blue)" }}>{schoolName}</p>
                <p className="text-muted mt-1 text-[11px]">Student ID Application Receipt</p>
                <p className="lbl mt-5">Application Control Number</p>
                <p
                  className="my-2 select-all rounded-md border-2 px-4 py-3 text-center font-mono text-xl font-bold tracking-widest"
                  style={{ borderColor: "var(--accent-gold)", background: "color-mix(in srgb, var(--accent-gold) 10%, var(--card))" }}
                >
                  {successCode}
                </p>
                <p className="text-muted text-xs">
                  Submitted {successDate}
                </p>
              </div>
              <p className="text-muted mt-4 text-xs leading-relaxed">
                Keep this receipt and present the control number to the school office when claiming your physical ID. The control number is a reference only; staff will verify your identity before releasing an ID.
              </p>
            </div>
            <p className="text-muted text-xs leading-relaxed">
              The Administration Office will review your photo and information, then email you when your ID is ready for collection.
            </p>
            {receiptMessage && <p className="mt-3 text-xs" role="status">{receiptMessage}</p>}
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(successCode);
                    setReceiptMessage("Control number copied.");
                  } catch {
                    setReceiptMessage("Copy was unavailable. Please select and copy the control number above.");
                  }
                }}
              >
                <Copy className="h-4 w-4" aria-hidden /> Copy number
              </button>
              <button type="button" className="btn btn-outline btn-sm" onClick={printReceipt}>
                <Printer className="h-4 w-4" aria-hidden /> Print receipt
              </button>
              <button type="button" className="btn btn-primary" onClick={resetAll}>
                <RefreshCw className="h-4 w-4" aria-hidden /> Submit another application
              </button>
            </div>
            </>
          )}
        </DialogFrame>
      )}
    </form>
  );
}
