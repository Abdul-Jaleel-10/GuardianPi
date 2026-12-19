import React, { useMemo } from 'react';
import {
  Siren, Activity, Camera, MapPin, Timer, ShieldCheck, ShieldOff, MessageSquare, MailCheck, PhoneCall, PhoneOff,
  Eye, HandHelping, CheckCircle2, Hourglass, MinusCircle, Send, Smartphone, BellRing, FlaskConical
} from 'lucide-react';
import { Skeleton } from '../kit';
import { buildStages } from './stages';
import { clockSeconds, dayLabel, elapsedFrom } from './model';

function iconFor(stage) {
  const k = stage.key;
  if (k === 'detected') return stage.tone === 'demo' ? FlaskConical : Siren;
  if (k === 'telemetry') return Activity;
  if (k === 'evidence') return Camera;
  if (k === 'gps') return MapPin;
  if (k === 'window_start') return Timer;
  if (k === 'window_end') return stage.state === 'pending' ? Hourglass : stage.tone === 'info' ? ShieldOff : ShieldCheck;
  if (k === 'sms_attempt') return stage.state === 'bad' ? MessageSquare : Send;
  if (k === 'sms_outcome') return stage.state === 'pending' ? Hourglass : MailCheck;
  if (k === 'call_request') return stage.state === 'off' ? PhoneOff : PhoneCall;
  if (k.startsWith('call_progress')) {
    if (stage.state === 'bad') return PhoneOff;
    if (stage.title.includes('picked up')) return Smartphone;
    if (stage.title.includes('tap')) return BellRing;
    return PhoneCall;
  }
  if (k === 'ack') return Eye;
  if (k === 'assist') return HandHelping;
  if (k === 'resolved') return CheckCircle2;
  return MinusCircle;
}

/** Chronological record of what was actually recorded, with time since detection. */
export default function ResponseTimeline({ acc, timeline, images, loading }) {
  const stages = useMemo(() => buildStages(acc, timeline || [], images), [acc, timeline, images]);
  const detectTs = stages.find((s) => s.key === 'detected')?.ts || acc.timestamp;
  const detectDay = dayLabel(detectTs);

  return (
    <section className="em-sec em-sec-timeline" aria-labelledby="em-tl-title">
      <div className="em-sec-head">
        <h3 id="em-tl-title">Response timeline</h3>
        <span className="hint">Recorded events only</span>
      </div>
      {loading && !timeline ? (
        <div className="em-tl-skeleton" aria-hidden="true">
          <Skeleton height={44} /><Skeleton height={44} /><Skeleton height={44} />
        </div>
      ) : (
        <ol className="em-tl">
          {stages.map((s) => {
            const Icon = iconFor(s);
            const el = s.ts ? elapsedFrom(detectTs, s.ts) : null;
            const day = s.ts ? dayLabel(s.ts) : '';
            return (
              <li key={s.key} className={`em-tl-item ${s.state} ${s.tone || ''}`}>
                <span className="em-tl-node" aria-hidden="true"><Icon size={14} /></span>
                <div className="em-tl-body">
                  <div className="em-tl-title">{s.title}</div>
                  {s.detail && <div className="em-tl-detail">{s.detail}</div>}
                </div>
                <div className="em-tl-when">
                  {s.ts ? (
                    <>
                      <time className="em-tl-clock num" dateTime={s.ts}>{clockSeconds(s.ts)}</time>
                      <span className="em-tl-el num">{day !== detectDay ? `${day} · ` : ''}{el || ''}</span>
                    </>
                  ) : (
                    <span className="em-tl-el">{s.state === 'pending' ? 'Waiting' : 'Not recorded'}</span>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
