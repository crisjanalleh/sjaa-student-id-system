"use client";

import {
  BadgeCheck,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  IdCard,
  ImageUp,
  Loader2,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useRouter } from "next/navigation";
import HelpTip from "@/components/help-tip";
import QuickTip from "@/components/quick-tip";
import { useRef, useState, type ChangeEvent } from "react";

type Props = {
  id: number;
  status: string;
  csrfToken: string;
  hasPhoto: boolean;
  applicationCode: string;
  studentName: string;
  studentIdNumber: string;
  batchQueued: boolean;
  batchCode: string | null;
  canCorrectPhoto: boolean;
};

export default function ApplicationActions({ id, status, csrfToken, hasPhoto, applicationCode, studentName, studentIdNumber, batchQueued, batchCode, canCorrectPhoto }: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [claimOpen, setClaimOpen] = useState(false);
  const [handoverConfirmed, setHandoverConfirmed] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [photoReason, setPhotoReason] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const requestInFlight = useRef(false);

  async function post(url: string, body: Record<string, unknown>, busyKey: string) {
    if (requestInFlight.current) return false;
    requestInFlight.current = true;
    setBusy(busyKey);
    setError("");
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (res.ok && data?.ok) {
        router.refresh();
        return true;
      }
      setError(data?.error || "Action failed. Please try again.");
      return false;
    } catch {
      setError("Network error. Please try again.");
      return false;
    } finally {
      requestInFlight.current = false;
      setBusy("");
    }
  }

  const approve = () =>
    post(`/api/admin/applications/${id}/transition`, { action: "approve" }, "approve");

  const reject = async () => {
    const ok = await post(
      `/api/admin/applications/${id}/transition`,
      { action: "reject", reason },
      "reject",
    );
    if (ok) {
      setRejectOpen(false);
      setReason("");
    }
  };

  const claim = async () => {
    if (!handoverConfirmed) return;
    const ok = await post(
      `/api/admin/applications/${id}/transition`,
      { action: "claim", confirmedHandover: true },
      "claim",
    );
    if (ok) {
      setClaimOpen(false);
      setHandoverConfirmed(false);
    }
  };

  const doDelete = async () => {
    if (requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy("delete");
    setError("");
    try {
      const res = await fetch(`/api/admin/applications/${id}`, {
        method: "DELETE",
        headers: { "x-csrf-token": csrfToken },
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (res.ok && data?.ok) {
        router.push("/admin/applications");
        router.refresh();
        return;
      }
      setError(data?.error || "Delete failed.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      requestInFlight.current = false;
      setBusy("");
    }
  };

  const replacePhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || requestInFlight.current) return;
    setError("");
    setWarning("");
    if (photoReason.trim().length < 8) {
      setError("Enter a correction reason of at least 8 characters before selecting a photo.");
      return;
    }
    if (!["image/jpeg", "image/png"].includes(file.type)) {
      setError("Only JPG or PNG images are allowed.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Photo must be 5 MB or smaller.");
      return;
    }
    const fd = new FormData();
    fd.set("photo", file, file.name);
    fd.set("reason", photoReason.trim());
    requestInFlight.current = true;
    setBusy("replace");
    try {
      const res = await fetch(`/api/admin/applications/${id}/photo`, {
        method: "PUT",
        headers: { "x-csrf-token": csrfToken },
        body: fd,
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; warning?: string | null } | null;
      if (res.ok && data?.ok) {
        setWarning(data.warning || "");
        setPhotoOpen(false);
        setPhotoReason("");
        router.refresh();
      } else {
        setError(data?.error || "Replacement failed. Please try again.");
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      requestInFlight.current = false;
      setBusy("");
    }
  };

  return (
    <section className="card flex flex-wrap items-center gap-x-6 gap-y-3 p-4" aria-label="Application actions">
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--academic-blue)]/12 text-[var(--academic-blue)]">
          <ClipboardCheck className="h-4 w-4" aria-hidden />
        </span>
        Actions
      </h2>

      {error && (
        <div className="flex basis-full items-start gap-2 rounded-md border px-3 py-2 text-xs" style={{ borderColor: "var(--danger)" }} role="alert">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" style={{ color: "var(--danger)" }} aria-hidden />
          <span>{error}</span>
        </div>
      )}
      {warning && (
        <div className="flex basis-full items-start gap-2 rounded-md border px-3 py-2 text-xs" style={{ borderColor: "var(--accent-gold)", background: "color-mix(in srgb, var(--accent-gold) 14%, var(--card))", color: "var(--ink)" }} role="status">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>{warning}</span>
        </div>
      )}

      <div className="flex flex-1 flex-wrap items-center gap-2 sm:justify-end">
        {status === "claimed" && (
          <span className="text-muted inline-flex items-center gap-1.5 text-xs" role="status">
            <CheckCircle2 className="h-4 w-4" style={{ color: "var(--success)" }} aria-hidden />
            No action needed — the student ID has been collected.
          </span>
        )}
        {!canCorrectPhoto && (status === "printed" || status === "claimed") && (
          <span className="text-muted basis-full text-xs leading-relaxed">
            Direct identity or photo correction is blocked after printing or collection. Preserve this issuance history and use a separate reissue process.
          </span>
        )}
        {status === "pending" && (
          <>
            <button type="button" className="btn btn-primary btn-sm" onClick={approve} disabled={Boolean(busy)}>
              {busy === "approve" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <BadgeCheck className="h-4 w-4" aria-hidden />}
              Approve
            </button>
            <button type="button" className="btn btn-danger btn-sm" onClick={() => setRejectOpen(true)} disabled={Boolean(busy)}>
              <Ban className="h-4 w-4" aria-hidden /> Reject
            </button>
          </>
        )}

        {canCorrectPhoto && (
          <button
            type="button"
            className="btn btn-gold btn-sm"
            onClick={() => {
              if (status === "approved" && !window.confirm("Correcting this approved photo will return the application to Pending for a fresh review. Continue?")) return;
              setPhotoOpen(true);
            }}
            disabled={Boolean(busy)}
          >
            {busy === "replace" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <ImageUp className="h-4 w-4" aria-hidden />}
            {status === "rejected" ? "Replace Photo (Office Upload)" : "Correct Photo"}
          </button>
        )}

        {status === "printed" && (
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setClaimOpen(true)} disabled={Boolean(busy)}>
            <IdCard className="h-4 w-4" aria-hidden />
            Mark ID as Claimed
          </button>
        )}

        {status !== "claimed" && !batchCode && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => setDeleteOpen(true)} disabled={Boolean(busy)}>
            <Trash2 className="h-4 w-4" aria-hidden /> Delete
          </button>
        )}

        {status !== "claimed" && batchCode && (
          <span className="text-muted inline-flex items-center gap-1.5 text-xs" role="status">
            <CheckCircle2 className="h-4 w-4" style={{ color: "var(--academic-blue)" }} aria-hidden />
            {status === "approved"
              ? `Reserved in batch ${batchCode}; correction is blocked while this print job is active.`
              : `Record retained in print batch ${batchCode}; direct correction is blocked.`}
          </span>
        )}

        {status === "approved" && !batchQueued && (
          <span className="text-muted inline-flex items-center gap-1.5 text-xs">
            <CheckCircle2 className="h-4 w-4" style={{ color: "var(--success)" }} aria-hidden />
            Eligible for batch printing
          </span>
        )}
      </div>

      <input
        ref={fileRef}
        type="file"
        className="hidden"
        accept="image/jpeg,image/png,.jpg,.jpeg,.png"
        onChange={replacePhoto}
        aria-label="Upload replacement photo"
      />
      {canCorrectPhoto && (
        <p className="text-muted basis-full text-xs leading-relaxed">
          Photo corrections require an administrator reason and return this application to <strong>Pending</strong> for re-review.
          {!hasPhoto && " (No photo is currently on file.)"}
        </p>
      )}

      {photoOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Correct student photo">
          <div className="modal-panel p-5">
            <h3 className="mb-2 text-sm font-bold">{status === "rejected" ? "Replace Rejected Photo" : "Correct Student Photo"}</h3>
            <p className="text-muted mb-3 text-xs leading-relaxed">
              This administrator-only upload will be reviewed again. The original image is retained until the database update succeeds.
            </p>
            <label className="lbl" htmlFor="photo_correction_reason">Correction reason (required)</label>
            <textarea
              id="photo_correction_reason"
              className="inp"
              rows={3}
              minLength={8}
              maxLength={500}
              value={photoReason}
              onChange={(event) => setPhotoReason(event.target.value)}
              placeholder="e.g. Replacement photo provided at the Administration Office."
              required
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn btn-outline" onClick={() => { setPhotoOpen(false); setPhotoReason(""); }} disabled={busy === "replace"}>Cancel</button>
              <button type="button" className="btn btn-primary" onClick={() => fileRef.current?.click()} disabled={busy === "replace" || photoReason.trim().length < 8}>
                <ImageUp className="h-4 w-4" aria-hidden /> Choose JPG/PNG
              </button>
            </div>
          </div>
        </div>
      )}

      {claimOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Confirm physical ID handover">
          <div className="modal-panel p-5">
            <h3 className="mb-2 text-sm font-bold">Confirm Physical ID Handover</h3>
            <QuickTip
              className="mt-3"
              items={[
                "Confirm only after the card has been handed to the student.",
                "This is recorded in the audit trail and cannot be undone.",
                "The control number is only a lookup reference. Verify identity as the school requires.",
              ]}
            />
            <dl className="my-4 grid grid-cols-2 gap-3 rounded-md border p-3 text-xs" style={{ borderColor: "var(--line)" }}>
              <div><dt className="lbl !mb-0.5">Control Number</dt><dd className="font-mono font-bold">{applicationCode}</dd></div>
              <div><dt className="lbl !mb-0.5">Student ID / LRN</dt><dd className="font-mono">{studentIdNumber}</dd></div>
              <div className="col-span-2"><dt className="lbl !mb-0.5">Applicant</dt><dd className="font-semibold">{studentName}</dd></div>
            </dl>
            <label className="flex items-start gap-2 text-xs leading-relaxed">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={handoverConfirmed}
                onChange={(event) => setHandoverConfirmed(event.target.checked)}
              />
              <span>I verified the student according to school procedure and have handed over this physical ID.</span>
            </label>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn btn-outline" onClick={() => { setClaimOpen(false); setHandoverConfirmed(false); }} disabled={busy === "claim"}>
                Cancel
              </button>
              <button type="button" className="btn btn-primary" onClick={claim} disabled={!handoverConfirmed || busy === "claim"}>
                {busy === "claim" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <IdCard className="h-4 w-4" aria-hidden />}
                Confirm Handover
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Reject dialog */}
      {rejectOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Reject application">
          <div className="modal-panel p-5">
            <h3 className="mb-2 text-sm font-bold">Reject Application</h3>
            <p className="text-muted mb-3 text-xs leading-relaxed">
              A rejection reason is required. The student will be emailed this reason and
              instructed to bring a replacement photo to the Administration Office.
            </p>
            <label className="lbl flex items-center gap-1" htmlFor="reject_reason">
              Rejection Reason
              <HelpTip label="writing a rejection reason" align="start">
                Be specific so the student knows exactly what to fix, e.g. &ldquo;Photo is blurry; retake against a plain background.&rdquo;
              </HelpTip>
            </label>
            <textarea
              id="reject_reason"
              className="inp"
              rows={3}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Photo is blurry and the background is not plain."
              autoFocus
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn btn-outline" onClick={() => setRejectOpen(false)} disabled={busy === "reject"}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={reject} disabled={busy === "reject" || reason.trim().length < 4}>
                {busy === "reject" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Ban className="h-4 w-4" aria-hidden />}
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation */}
      {deleteOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Delete application">
          <div className="modal-panel p-5">
            <h3 className="mb-2 text-sm font-bold">Delete Application</h3>
            <p className="text-muted text-xs leading-relaxed">
              This performs a soft delete: the record is hidden from all queues while its
              audit history is preserved. Records in a print batch or already claimed cannot be deleted.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="btn btn-outline" onClick={() => setDeleteOpen(false)} disabled={busy === "delete"}>
                Cancel
              </button>
              <button type="button" className="btn btn-danger" onClick={doDelete} disabled={busy === "delete"}>
                {busy === "delete" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Trash2 className="h-4 w-4" aria-hidden />}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
