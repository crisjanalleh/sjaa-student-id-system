"use client";

import { Eye, EyeOff, Loader2, LockKeyhole, LogIn, TriangleAlert, User } from "lucide-react";
import { useState, type FormEvent } from "react";
import styles from "./login-form.module.css";

export default function LoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok: true; redirect: string }
        | { ok: false; error: string }
        | null;

      if (res.ok && data && "ok" in data && data.ok) {
        window.location.assign("redirect" in data ? data.redirect : "/admin");
        return;
      }
      setError(data && "error" in data ? data.error : "Sign-in failed. Please try again.");
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form className={styles.form} onSubmit={onSubmit} noValidate>
      {error && (
        <div className={styles.error} role="alert">
          <TriangleAlert className={styles.errorIcon} aria-hidden />
          <span>{error}</span>
        </div>
      )}

      <div className={styles.field}>
        <label className={`lbl ${styles.label}`} htmlFor="login_username">
          Username
        </label>
        <div className={styles.control}>
          <User className={styles.inputIcon} aria-hidden />
          <input
            id="login_username"
            className={`inp ${styles.input}`}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            autoFocus
            maxLength={64}
            placeholder="Enter your username"
          />
        </div>
      </div>
      <div className={styles.field}>
        <label className={`lbl ${styles.label}`} htmlFor="login_password">
          Password
        </label>
        <div className={styles.control}>
          <LockKeyhole className={styles.inputIcon} aria-hidden />
          <input
            id="login_password"
            type={showPassword ? "text" : "password"}
            className={`inp ${styles.input} ${styles.passwordInput}`}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            maxLength={128}
            placeholder="Enter your password"
          />
          <button
            type="button"
            className={styles.passwordToggle}
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? "Hide password" : "Show password"}
            aria-pressed={showPassword}
          >
            {showPassword ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
          </button>
        </div>
      </div>
      <button type="submit" className={`btn btn-primary ${styles.submit}`} disabled={submitting}>
        {submitting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Verifying…
          </>
        ) : (
          <>
            <LogIn className="h-4 w-4" aria-hidden /> Sign In
          </>
        )}
      </button>
    </form>
  );
}
