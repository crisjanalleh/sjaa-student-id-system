import { redirect } from "next/navigation";
import { ClipboardCheck, Printer, ShieldCheck } from "lucide-react";
import { getAdminContext } from "@/lib/auth";
import { SCHOOL } from "@/lib/config";
import LoginForm from "./login-form";
import SjaaLogo from "@/components/sjaa-logo";
import DeviceTheme from "./device-theme";
import styles from "./login-page.module.css";

export const dynamic = "force-dynamic";

export const metadata = { title: "Administrator Sign In" };

const HIGHLIGHTS = [
  { Icon: ClipboardCheck, text: "Review and approve student applications" },
  { Icon: Printer, text: "Prepare ID batches and track printing" },
  { Icon: ShieldCheck, text: "Every action is recorded in the audit log" },
];

export default async function AdminLoginPage() {
  const ctx = await getAdminContext();
  if (ctx) redirect("/admin");

  return (
    <div className={styles.page}>
      <DeviceTheme />
      <main className={styles.main}>
        <div className={styles.card}>
          <aside className={styles.brand} aria-label="School information">
            <div>
              <SjaaLogo className={styles.brandLogo} priority />
              <p className={styles.eyebrow}>Administration</p>
              <h1 className={styles.schoolName}>{SCHOOL.name}</h1>
              <ul className={styles.highlights}>
                {HIGHLIGHTS.map(({ Icon, text }) => (
                  <li key={text} className={styles.highlight}>
                    <Icon className={styles.highlightIcon} aria-hidden />
                    <span>{text}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className={styles.brandFooter}>
              <p className={styles.motto}>{SCHOOL.motto}</p>
              <p>{SCHOOL.address}</p>
            </div>
          </aside>

          <section className={styles.loginPanel} aria-labelledby="admin-login-title">
            <div className={styles.loginContent}>
              <div className={styles.mobileBrand}>
                <SjaaLogo className={styles.mobileLogo} />
                <p>{SCHOOL.name}</p>
              </div>
              <h2 className={styles.title} id="admin-login-title">Administrator sign in</h2>
              <p className={styles.subtitle}>Enter your account details</p>
              <LoginForm />
              <p className={styles.securityNote}>
                Authorized personnel only. Sign-in activity is rate-limited and recorded.
              </p>
            </div>
          </section>
        </div>
      </main>
      <footer className={styles.siteFooter}>
        <span>{SCHOOL.name}</span>
        <span className={styles.separator} aria-hidden="true">|</span>
        <span>{SCHOOL.address}</span>
        <span className={styles.separator} aria-hidden="true">|</span>
        <span>{new Date().getFullYear()}</span>
      </footer>
    </div>
  );
}
