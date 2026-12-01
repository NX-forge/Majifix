import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  BellRing,
  Check,
  ClipboardCheck,
  ClipboardPlus,
  Droplets,
  MapPinned,
  ShieldCheck,
  UsersRound,
  Waves,
  Wrench,
} from "lucide-react";

const journey = [
  {
    number: "01",
    icon: ClipboardPlus,
    title: "Make the problem visible",
    description:
      "Record the water point, describe what has failed and set a clear level of urgency. Every report gets a reference people can follow.",
  },
  {
    number: "02",
    icon: Wrench,
    title: "Get the right people moving",
    description:
      "Operators review incoming faults, assign repair work and keep the technician and community informed as work progresses.",
  },
  {
    number: "03",
    icon: ClipboardCheck,
    title: "Close the loop in the field",
    description:
      "Capture repair updates and confirm service restoration, so a completed job reflects water flowing again—not just work marked done.",
  },
];

const roles = [
  {
    icon: UsersRound,
    title: "Communities",
    description:
      "Report a breakdown, share what people are experiencing and follow the response to your report.",
  },
  {
    icon: Waves,
    title: "Water operators",
    description:
      "Keep water-point records organised, assess incoming faults and coordinate work across your service area.",
  },
  {
    icon: Wrench,
    title: "Technicians",
    description:
      "See assigned repair jobs, record progress and hand back a clear account of the work completed.",
  },
];

const capabilities = [
  { icon: MapPinned, title: "A shared water-point registry", description: "Keep infrastructure, location and service information together for the people responsible for it." },
  { icon: BellRing, title: "Reports that stay visible", description: "Give each issue a priority, a responsible team and a status that can be followed." },
  { icon: ShieldCheck, title: "A response with accountability", description: "Use role-based access and a recorded activity trail to make decisions and handovers easier to review." },
];

export default function HomePage() {
  return (
    <div className="home-story">
      <section className="story-hero" aria-labelledby="home-title">
        <div className="story-hero-copy">
          <div className="story-kicker"><span className="story-kicker-mark"><Droplets size={14} /></span> COMMUNITY WATER SERVICE, CONNECTED</div>
          <h1 id="home-title">A water point is more than a pin on a map.</h1>
          <p className="story-hero-lead">When it stops working, people need to know what happened, who is responding and when water is flowing again. MajiFix brings that work into one shared service journey.</p>
          <div className="story-actions">
            <Link className="btn story-button-primary" href="/register">Create your account <ArrowRight size={16} /></Link>
            <Link className="story-text-link" href="/login">Sign in to MajiFix <ArrowRight size={15} /></Link>
          </div>
          <div className="story-hero-assurance"><ShieldCheck size={16} /><span>One clear record from first report to restoration confirmation</span></div>
        </div>

        <div className="story-visual" aria-label="Illustration of a water-point repair moving from report to restoration">
          <div className="story-visual-heading"><span className="story-visual-pulse" /> THE SERVICE JOURNEY <span className="story-visual-caption">Illustrative workflow</span></div>
          <div className="story-map-lines" aria-hidden="true"><span /><span /><span /><span /><span /><i className="map-pin map-pin-a"><Droplets size={14} /></i><i className="map-pin map-pin-b"><Waves size={14} /></i><i className="map-pin map-pin-c"><MapPinned size={14} /></i></div>
          <div className="story-ticket">
            <div className="story-ticket-top"><span className="story-ticket-icon"><Droplets size={18} /></span><span className="story-ticket-status"><span /> OPEN REPORT</span></div>
            <span className="story-ticket-overline">WATER POINT SERVICE</span>
            <strong>One report. A coordinated response.</strong>
            <div className="story-ticket-track"><span className="is-complete"><Check size={12} /></span><i /><span className="is-current"><Wrench size={12} /></span><i /><span><Check size={12} /></span></div>
            <div className="story-ticket-steps"><span>Reported</span><span>Repair</span><span>Restored</span></div>
          </div>
          <div className="story-float-note"><span className="story-float-icon"><ClipboardCheck size={15} /></span><span><strong>Progress stays together</strong><small>Updates, assignments and confirmation</small></span></div>
          <div className="story-visual-foot"><span>REPORT</span><span className="story-visual-dash" /><span>RESPOND</span><span className="story-visual-dash" /><span>RESTORE</span></div>
        </div>
        <a className="story-scroll-cue" href="#how-it-works"><span>See how MajiFix works</span><ArrowDown size={14} /></a>
      </section>

      <section className="story-purpose" aria-label="Why MajiFix exists">
        <div className="story-purpose-mark"><Droplets size={25} /></div>
        <p><strong>Reliable water service takes a team.</strong> MajiFix gives the community, operator and technician a shared way to move from a fault report to a verified response.</p>
        <Link href="/register" aria-label="Join MajiFix"><ArrowRight size={20} /></Link>
      </section>

      <section className="story-section" id="how-it-works" aria-labelledby="journey-title">
        <div className="story-section-heading">
          <div><span className="story-eyebrow">A practical workflow</span><h2 id="journey-title">From the first sign of trouble to water restored.</h2></div>
          <p>Each step adds the context and ownership needed for the next one. No more losing the thread between the report, the repair and the people waiting for service.</p>
        </div>
        <div className="story-journey-grid">
          {journey.map(({ number, icon: Icon, title, description }) => (
            <article className="story-journey-card" key={number}>
              <div className="story-journey-card-top"><span className="story-icon-box"><Icon size={20} /></span><span className="story-number">{number}</span></div>
              <h3>{title}</h3><p>{description}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="story-roles" aria-labelledby="roles-title">
        <div className="story-roles-intro"><span className="story-eyebrow story-eyebrow-light">Designed for the whole response</span><h2 id="roles-title">Different roles. One service picture.</h2><p>People see the work they need to do, while the report keeps its history as it moves through the response.</p><Link className="story-light-link" href="/register">Join the response <ArrowRight size={15} /></Link></div>
        <div className="story-role-list">
          {roles.map(({ icon: Icon, title, description }, index) => (
            <article className="story-role" key={title}><span className="story-role-number">0{index + 1}</span><span className="story-role-icon"><Icon size={19} /></span><div><h3>{title}</h3><p>{description}</p></div><ArrowRight className="story-role-arrow" size={16} /></article>
          ))}
        </div>
      </section>

      <section className="story-capabilities" aria-labelledby="capabilities-title">
        <div className="story-section-heading story-capabilities-heading"><div><span className="story-eyebrow">The MajiFix workspace</span><h2 id="capabilities-title">The useful details stay connected.</h2></div><p>Built to support day-to-day water-point service work, from knowing what exists to seeing what still needs attention.</p></div>
        <div className="story-capability-grid">
          {capabilities.map(({ icon: Icon, title, description }) => <article className="story-capability" key={title}><span className="story-capability-icon"><Icon size={19} /></span><h3>{title}</h3><p>{description}</p></article>)}
        </div>
      </section>

      <section className="story-close" aria-labelledby="close-title">
        <div className="story-close-decoration" aria-hidden="true"><span /><span /><span /></div>
        <div className="story-close-copy"><span className="story-eyebrow story-eyebrow-light">Keep the response moving</span><h2 id="close-title">A clearer repair journey starts with a better record.</h2><p>Bring your community, service team and field work into one place.</p></div>
        <div className="story-close-actions"><Link className="btn story-button-white" href="/register">Get started <ArrowRight size={16} /></Link><Link className="story-close-login" href="/login">Already have an account? Sign in</Link></div>
      </section>
      <p className="story-note">MajiFix supports service coordination. Water-point and repair information should be verified by authorised teams in the field.</p>
    </div>
  );
}
