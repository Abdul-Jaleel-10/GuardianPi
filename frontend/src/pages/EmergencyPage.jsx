import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ArrowDown, Siren } from 'lucide-react';
import { PageHeader } from '../components/kit';
import IncidentQueue from '../components/emergency/IncidentQueue';
import IncidentWorkspace from '../components/emergency/IncidentWorkspace';
import AllClear from '../components/emergency/AllClear';
import { matchesFilter, pickDefault } from '../components/emergency/model';
import { Skeleton } from '../components/kit';
import { priority } from '../utils/labels';
import './emergency.css';

/**
 * Emergency Response command centre: incident queue on the left, the selected incident's
 * intelligence workspace on the right. The user's own selection lives in ctx.selection and is
 * never changed by polling. Until they pick one, the highest-priority active incident is shown.
 */
export default function EmergencyPage({ ctx }) {
  const { accidents, loaded, selection } = ctx;
  const [filter, setFilter] = useState('active');
  const [sort, setSort] = useState('attention');
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState({});
  const searchRef = useRef(null);
  const workRef = useRef(null);
  const [auto, setAuto] = useState(null);

  // Default selection that stays put: keep the incident being shown while it is still active,
  // and only move when something more urgent (an open cancel window, a new unseen crash) appears.
  const best = useMemo(() => pickDefault(accidents), [accidents]);
  const autoAcc = accidents.find((a) => a.id === auto && a.status === 'ACTIVE') || null;
  const defaultAcc = autoAcc && (!best || priority(autoAcc) <= priority(best)) ? autoAcc : best;
  const defaultId = defaultAcc?.id ?? null;
  if (defaultId !== auto) setAuto(defaultId);

  const pinned = selection.emergencyId != null ? accidents.find((a) => a.id === selection.emergencyId) || null : null;
  const selected = pinned || defaultAcc || null;

  const hiddenSelection = Boolean(selected && !matchesFilter(selected, filter));

  const select = useCallback((id) => {
    selection.setEmergencyId(id);
    // When the layout is stacked the workspace sits above the queue; bring it into view.
    if (window.matchMedia?.('(max-width: 1180px)').matches) {
      requestAnimationFrame(() => workRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
    }
  }, [selection]);

  const browse = useCallback(() => {
    setFilter('all');
    setQuery('');
    requestAnimationFrame(() => searchRef.current?.focus());
  }, []);

  const setNote = useCallback((id, text) => setNotes((n) => ({ ...n, [id]: text })), []);

  return (
    <div className="em">
      <PageHeader
        icon={Siren}
        eyebrow="Workspace"
        title="Emergency Response"
        description="Incident queue and response workspace"
        actions={<a className="em-jump" href="#em-queue">Incident queue <ArrowDown size={13} aria-hidden="true" /></a>}
      />

      <div className="em-split">
        <IncidentQueue
          accidents={accidents}
          selectedId={selected?.id ?? null}
          nowMs={ctx.nowMs}
          filter={filter}
          onFilter={setFilter}
          sort={sort}
          onSort={setSort}
          query={query}
          onQuery={setQuery}
          onSelect={select}
          searchRef={searchRef}
          hiddenSelection={hiddenSelection}
        />

        <section className="em-work" ref={workRef} aria-label="Incident workspace" tabIndex={-1}>
          {!loaded ? (
            <div className="em-loading" aria-busy="true">
              <Skeleton height={120} /><Skeleton height={96} /><Skeleton height={220} />
            </div>
          ) : selected ? (
            <IncidentWorkspace
              key={selected.id}
              acc={selected}
              ctx={ctx}
              note={notes[selected.id] || ''}
              onNote={(text) => setNote(selected.id, text)}
            />
          ) : (
            <AllClear ctx={ctx} accidents={accidents} onSelect={select} onBrowse={browse} />
          )}
        </section>
      </div>
    </div>
  );
}
