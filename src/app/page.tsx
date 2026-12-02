import Link from "next/link";
import { ArrowRight } from "lucide-react";

const responseSteps = [
  { number: "01", title: "Report", detail: "Describe the fault and identify the water point." },
  { number: "02", title: "Assess", detail: "Review the issue, urgency and local service context." },
  { number: "03", title: "Repair", detail: "Assign a technician and keep work updates with the report." },
  { number: "04", title: "Confirm", detail: "Record whether service has been restored." },
];

const roles = [
  { title: "Community members", detail: "Report a problem and follow what happens next." },
  { title: "Water operators", detail: "Maintain the registry, assess faults and coordinate repairs." },
  { title: "Technicians", detail: "Manage assigned jobs and record work completed in the field." },
];

export default function HomePage() {
  return (
    <div className="landing">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="landing-hero-copy">
          <p className="landing-kicker">Community water service <span className="landing-kicker-place">Kenya</span></p>
          <h1 id="landing-title">When a water point fails, the next step should be clear.</h1>
          <p className="landing-lead">MajiFix gives communities, water operators and technicians one shared place to report faults, coordinate repairs and confirm when service returns.</p>
          <div className="landing-actions">
            <Link className="btn landing-primary" href="/register">Get started <ArrowRight size={16} /></Link>
            <Link className="landing-login" href="/login">Sign in to your workspace</Link>
          </div>
        </div>
        <div className="landing-route" aria-label="The four steps in a MajiFix service response">
          <div className="landing-route-heading"><span>The response</span><span>01 — 04</span></div>
          <ol>
            {responseSteps.map(({ number, title, detail }) => (
              <li key={number}><span className="landing-route-number">{number}</span><div><h2>{title}</h2><p>{detail}</p></div><span className="landing-route-rule" /></li>
            ))}
          </ol>
          <p className="landing-route-note">One report follows the work through each handover.</p>
        </div>
        <a className="landing-scroll" href="#how-it-works">Explore the service <span aria-hidden="true">↓</span></a>
      </section>

      <div className="landing-statement"><span className="landing-statement-label">Why MajiFix</span><p>Reliable water service depends on more than a repair. <strong>People need a clear record of the problem, the response and the result.</strong></p></div>

      <section className="landing-section landing-process" id="how-it-works" aria-labelledby="process-title">
        <div className="landing-section-intro"><h2 id="process-title">From the first report to a verified result.</h2><p>Keep the details and ownership connected as a fault moves from the community to the people responsible for fixing it.</p></div>
        <ol className="landing-step-list">
          {responseSteps.map(({ number, title, detail }) => <li key={number}><span className="landing-step-number">{number}</span><h3>{title}</h3><p>{detail}</p></li>)}
        </ol>
      </section>

      <section className="landing-roles" id="for-teams" aria-labelledby="roles-title">
        <div className="landing-roles-intro"><h2 id="roles-title">One service. A team with clear roles.</h2><p>Each person can focus on the part of the response they are responsible for, while the repair history stays together.</p></div>
        <div className="landing-role-list">{roles.map(({ title, detail }, index) => <article className="landing-role" key={title}><span className="landing-role-index">0{index + 1}</span><div><h3>{title}</h3><p>{detail}</p></div></article>)}</div>
      </section>

      <section className="landing-platform" id="platform" aria-labelledby="platform-title">
        <div className="landing-platform-heading"><h2 id="platform-title">Keep service details close to the work.</h2><p>Use the registry to understand what is in service, then follow faults and repairs as they happen.</p></div>
        <div className="landing-platform-list">
          <article><span>01</span><div><h3>Water-point registry</h3><p>Maintain a structured record of infrastructure, location and service status.</p></div></article>
          <article><span>02</span><div><h3>Fault and repair tracking</h3><p>Follow priority, assignment and field updates from one report.</p></div></article>
          <article><span>03</span><div><h3>Clear accountability</h3><p>Keep a reviewable history of key actions and restoration confirmation.</p></div></article>
        </div>
      </section>

      <section className="landing-close" aria-labelledby="landing-close-title">
        <div><h2 id="landing-close-title">Make the next repair easier to follow.</h2><p>Bring your community, service team and field work into one place.</p></div>
        <div className="landing-close-actions"><Link className="btn landing-close-button" href="/register">Create an account <ArrowRight size={16} /></Link><Link href="/login">Already registered? Sign in</Link></div>
      </section>
      <p className="landing-note">Water-point and repair information should be verified by authorised teams in the field.</p>
    </div>
  );
}
