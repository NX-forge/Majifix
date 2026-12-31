import Link from "next/link";
import { Droplet } from "lucide-react";
import { getSession } from "@/lib/auth-guard";
import { prisma } from "@/lib/prisma";
import { AppNavigation } from "@/components/app-navigation";
import { FaultReportSync } from "@/components/fault-report-sync";

export async function AppShell({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const signedInUser = session?.user ? session.user as typeof session.user & { id: string; role?: string } : null;
  const unreadNotifications = signedInUser
    ? await prisma.notification.count({ where: { userId: signedInUser.id, readAt: null, inAppVisible: true } })
    : 0;

  return (
    <>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <header className="topbar">
        <div className="topbar-inner container">
          <Link href={signedInUser ? "/dashboard" : "/"} className="brand" aria-label="MajiFix home">
            <span className="brand-mark"><Droplet size={20} strokeWidth={2.5} /></span>
            <span className="brand-name">MajiFix</span>
          </Link>
          <AppNavigation role={signedInUser?.role ?? null} userName={signedInUser?.name ?? null} unreadNotifications={unreadNotifications} />
        </div>
      </header>
      <main id="main-content" className="shell" tabIndex={-1}>
        <div className="container">
          {signedInUser && <FaultReportSync key={signedInUser.id} owner={signedInUser.id} />}
          {children}
        </div>
      </main>
      <footer className="site-footer">
        <div className="container footer-wrap">
          <div className="footer-main">
            <div className="footer-about">
              <Link href={signedInUser ? "/dashboard" : "/"} className="footer-brand" aria-label="MajiFix home">
                <span className="brand-mark"><Droplet size={18} strokeWidth={2.5} /></span>
                <span>MajiFix</span>
              </Link>
              <p>Clearer water-point records. Better-coordinated repairs. A response communities can follow.</p>
            </div>
            <nav className="footer-column" aria-label="Workspace links">
              <span className="footer-label">Workspace</span>
              <Link href={signedInUser ? "/water-points" : "/login"}>Water-point registry</Link>
              <Link href={signedInUser ? "/faults" : "/register"}>Fault reports</Link>
              <Link href={signedInUser ? "/dashboard" : "/register"}>{signedInUser ? "Open dashboard" : "Create an account"}</Link>
            </nav>
            <nav className="footer-column" aria-label="About MajiFix">
              <span className="footer-label">About</span>
              <Link href="/privacy">Privacy and data handling</Link>
              <span>Built for water services in Kenya</span>
            </nav>
          </div>
          <div className="footer-bottom">
            <span>© {new Date().getFullYear()} MajiFix</span>
            <span>Supporting the people who keep water flowing.</span>
          </div>
        </div>
      </footer>
    </>
  );
}
