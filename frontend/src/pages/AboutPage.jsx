import React, { useEffect, useState } from 'react';
import { ArrowRight, ArrowDown, Check, Camera } from 'lucide-react';
import MotorcycleArt from '../components/art/MotorcycleArt';
import ArchitectureDiagram from '../components/art/ArchitectureDiagram';
import {
  SECTIONS, HERO_FACTS, PROBLEM_MAP, CAPABILITIES, INTEGRATION, WORKFLOW, RECORD_FIELDS,
  REMOTE_LAYERS, REMOTE_POINTS, STACK, LIMITATIONS, FUTURE, FUTURE_PROPOSED
} from '../components/about/content';
import './about.css';

/** True below the given width: the illustration drops its callout labels where they would be unreadable. */
function useNarrow(maxWidth) {
  const query = `(max-width: ${maxWidth}px)`;
  const [narrow, setNarrow] = useState(() => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false));
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return narrow;
}

function scrollToSection(e, id) {
  e.preventDefault();
  const el = document.getElementById(id);
  if (!el) return;
  const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  el.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  el.focus({ preventScroll: true });
}

function Heading({ id, eyebrow, title, children, tag }) {
  return (
    <header className="ab-head">
      <div className="ab-eyebrow-row">
        <p className="ab-eyebrow">{eyebrow}</p>
        {tag}
      </div>
      <h2 className="ab-h2" id={`${id}-title`}>{title}</h2>
      {children && <p className="ab-lede">{children}</p>}
    </header>
  );
}

const Implemented = () => <span className="ab-tag impl"><Check size={12} aria-hidden="true" /> Implemented</span>;
const NotImplemented = () => <span className="ab-tag future">Not implemented</span>;

export default function AboutPage({ ctx } = {}) {
  const narrow = useNarrow(620);
  const proposed = ctx?.stats?.prototype_info?.proposed_final_product || FUTURE_PROPOSED;

  return (
    <article className="ab page-enter">
      {/* Hero */}
      <section className="ab-hero instrument" aria-labelledby="ab-hero-title">
        <div className="ab-hero-grid">
          <div className="ab-hero-copy">
            <p className="ab-hero-kicker">Product overview</p>
            <h1 id="ab-hero-title" className="ab-display">GuardianPi <span>2.0</span></h1>
            <p className="ab-subtitle">Intelligent Motorcycle Safety &amp; Emergency Response</p>
            <p className="ab-tagline">Every Ride. Protected.</p>
            <p className="ab-hero-text">
              GuardianPi notices when a motorcycle crashes, gives the rider a short window to cancel a false alarm, then alerts an emergency contact with the position, photos and sensor evidence they need to act.
            </p>
            <div className="ab-hero-meta">
              <span className="ab-chip">Working hardware prototype</span>
              <span className="ab-chip">IIT Madras Road Safety Hackathon 2027 · Theme 03</span>
            </div>
          </div>
          <div className="ab-hero-art">
            <MotorcycleArt tone="dark" callouts={!narrow} title="Side view of a motorcycle with the GuardianPi unit and the rider's phone marked" />
          </div>
        </div>
        <dl className="ab-facts">
          {HERO_FACTS.map((f) => (
            <div key={f.label} className="ab-fact">
              <dt>{f.value}</dt>
              <dd>{f.label}</dd>
            </div>
          ))}
        </dl>
      </section>

      <nav className="ab-nav" aria-label="On this page">
        {SECTIONS.map((s) => (
          <a key={s.id} href={`#${s.id}`} onClick={(e) => scrollToSection(e, s.id)}>{s.label}</a>
        ))}
      </nav>

      {/* Problem, solution, vision */}
      <section id="problem" tabIndex={-1} className="ab-section" aria-labelledby="problem-title">
        <div className="ab-split">
          <div>
            <Heading id="problem" eyebrow="The problem" title="A rider who is hurt may not be able to call for help.">
              Motorcycle accidents can leave riders unable to request assistance, resulting in delayed emergency notification and limited accident evidence.
            </Heading>
            <div className="ab-vision">
              <p className="ab-eyebrow">Vision</p>
              <p>A motorcycle that can ask for help when its rider cannot, and leave behind a record that is easy to understand.</p>
            </div>
          </div>
          <div className="ab-solution">
            <p className="ab-eyebrow">Our solution</p>
            <p className="ab-solution-text">GuardianPi automatically detects potential accidents, captures evidence, notifies configured emergency contacts and provides an emergency response dashboard.</p>
            <ul className="ab-map">
              {PROBLEM_MAP.map((row) => (
                <li key={row.problem}>
                  <span className="ab-map-problem">{row.problem}</span>
                  <ArrowRight size={16} aria-hidden="true" className="ab-map-arrow" />
                  <span className="ab-map-answer">{row.answer}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section id="capabilities" tabIndex={-1} className="ab-section" aria-labelledby="capabilities-title">
        <Heading id="capabilities" eyebrow="Core capabilities" title="What the working prototype does today." tag={<Implemented />}>
          Every item below runs in the current prototype. Anything that does not is listed separately under future scope.
        </Heading>
        <ul className="ab-caps">
          {CAPABILITIES.map(({ icon: Icon, title, text }) => (
            <li key={title}>
              <span className="ab-cap-icon" aria-hidden="true"><Icon size={19} strokeWidth={1.7} /></span>
              <div>
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* Architecture */}
      <section id="architecture" tabIndex={-1} className="ab-section ab-dark instrument" aria-labelledby="architecture-title">
        <Heading id="architecture" eyebrow="System architecture" title="Three devices, one incident record." tag={<Implemented />}>
          The motorcycle unit, the rider&apos;s phone and the server share a single incident. Remote viewing is a separate, restricted path.
        </Heading>
        <ArchitectureDiagram />
        <div className="ab-integrate">
          {INTEGRATION.map((col) => (
            <div key={col.title}>
              <p className="ab-kicker">{col.kicker}</p>
              <h3>{col.title}</h3>
              <ul>
                {col.items.map((it) => <li key={it}>{it}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Workflow */}
      <section id="workflow" tabIndex={-1} className="ab-section" aria-labelledby="workflow-title">
        <div className="ab-split ab-split-flow">
          <Heading id="workflow" eyebrow="Emergency response workflow" title="From impact to responder, in sequence." tag={<Implemented />}>
            The order is fixed: nothing is sent until the cancellation window closes.
          </Heading>
          <ol className="ab-seq">
            {WORKFLOW.map((s, i) => (
              <li key={s.title}>
                <span className="ab-seq-n" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
                <div>
                  <h3>{s.title}</h3>
                  <p>{s.text}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Digital black box */}
      <section id="blackbox" tabIndex={-1} className="ab-section ab-dark instrument" aria-labelledby="blackbox-title">
        <div className="ab-split ab-split-bb">
          <div>
            <Heading id="blackbox" eyebrow="Digital black box" title="One record that keeps the whole incident together." tag={<Implemented />}>
              Like an aircraft recorder, the black box exists so that what happened can be reviewed afterwards. Sensors, photos, location and the response sit in a single SQLite record per incident.
            </Heading>
            <p className="ab-note">
              Evidence is informational and is not certified forensic evidence. Values that were not recorded are shown as not recorded, never filled in.
            </p>
          </div>
          <div className="ab-record" role="group" aria-label="What an incident record contains">
            <div className="ab-record-bar">
              <span>Incident record</span>
              <span className="mono">contents</span>
            </div>
            <div className="ab-frames" aria-label="Five post-impact frames">
              {[1, 2, 3, 4, 5].map((n) => (
                <span key={n} className="ab-frame"><i className="mono">{n}</i><Camera size={16} strokeWidth={1.5} aria-hidden="true" /></span>
              ))}
            </div>
            <dl className="ab-record-list">
              {RECORD_FIELDS.map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </section>

      {/* Secure remote access */}
      <section id="remote" tabIndex={-1} className="ab-section" aria-labelledby="remote-title">
        <div className="ab-split ab-split-remote">
          <div>
            <Heading id="remote" eyebrow="Secure remote access" title="Reachable remotely, narrow by design." tag={<Implemented />}>
              Riders and emergency contacts can reach GuardianPi without being at the computer that runs it. Remote traffic passes through a tunnel and a restricted gateway before it reaches the server.
            </Heading>
            <ul className="ab-points">
              {REMOTE_POINTS.map((p) => (
                <li key={p.title}>
                  <h3>{p.title}</h3>
                  <p>{p.text}</p>
                </li>
              ))}
            </ul>
          </div>
          <ol className="ab-layers" aria-label="Remote access path">
            {REMOTE_LAYERS.map((l, i) => (
              <li key={l.title}>
                <div className="ab-layer">
                  <h3>{l.title}</h3>
                  <p>{l.text}</p>
                </div>
                {i < REMOTE_LAYERS.length - 1 && <ArrowDown size={16} className="ab-layer-arrow" aria-hidden="true" />}
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Technology stack */}
      <section id="stack" tabIndex={-1} className="ab-section" aria-labelledby="stack-title">
        <Heading id="stack" eyebrow="Technology" title="The technology behind it.">
          Standard web, mobile and embedded tooling across the dashboard, the server, the phone and the motorcycle unit.
        </Heading>
        <div className="ab-stack">
          {STACK.map((g) => (
            <div key={g.group} className="ab-stack-group">
              <h3>{g.group}</h3>
              <p>{g.note}</p>
              <ul>
                {g.items.map((t) => <li key={t} className="ab-tech">{t}</li>)}
              </ul>
            </div>
          ))}
        </div>
      </section>

      {/* Project information */}
      <section id="project" tabIndex={-1} className="ab-section" aria-labelledby="project-title">
        <Heading id="project" eyebrow="Project information" title="Where this project comes from." />
        <dl className="ab-project">
          <div><dt>Event</dt><dd>IIT Madras Road Safety Hackathon 2027</dd></div>
          <div><dt>Theme</dt><dd>Theme 03</dd></div>
          <div><dt>Product</dt><dd>GuardianPi 2.0</dd></div>
          <div><dt>Stage</dt><dd>Working hardware prototype</dd></div>
        </dl>
      </section>

      {/* Limitations and future scope */}
      <section id="scope" tabIndex={-1} className="ab-section" aria-labelledby="scope-title">
        <Heading id="scope" eyebrow="Honest scope" title="What it cannot do yet, and where it goes next." />
        <div className="ab-scope">
          <div className="ab-scope-col">
            <div className="ab-scope-head">
              <h3>Current limitations</h3>
              <span className="ab-tag">Prototype</span>
            </div>
            <ul>
              {LIMITATIONS.map((l) => <li key={l}>{l}</li>)}
            </ul>
          </div>
          <div className="ab-scope-col future">
            <div className="ab-scope-head">
              <h3>Future scope</h3>
              <NotImplemented />
            </div>
            <p className="ab-scope-lede">{proposed}</p>
            <ul>
              {FUTURE.map((l) => <li key={l}>{l}</li>)}
            </ul>
            <p className="ab-scope-foot">
              These belong to the proposed production design and are not part of the current ESP32-CAM prototype.
            </p>
          </div>
        </div>
      </section>

      <footer className="ab-foot">
        <p>GuardianPi 2.0 is a prototype and is not certified safety equipment. Hospital information is not checked for availability.</p>
      </footer>
    </article>
  );
}
