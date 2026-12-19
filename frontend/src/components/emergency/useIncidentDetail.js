import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchAccidentDetail, fetchAccidentHospitals } from '../../services/api';

/**
 * Detail for the one selected incident: timeline, call request, images.
 * Polls every 2.5 s only while `polling` is true (the incident is ACTIVE), then once more
 * when it stops. The state keeps the id it belongs to so a slow answer for a previously
 * selected incident can never be shown for the current one.
 */
export function useIncidentDetail(id, polling) {
  const [state, setState] = useState({ id: null, data: null, failed: false, at: 0 });
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (id == null) return null;
    const mine = ++seq.current;
    try {
      const data = await fetchAccidentDetail(id);
      if (seq.current === mine) setState({ id, data, failed: false, at: Date.now() });
      return data;
    } catch {
      if (seq.current === mine) setState((s) => ({ ...s, id: s.id === id ? s.id : id, data: s.id === id ? s.data : null, failed: true }));
      return null;
    }
  }, [id]);

  useEffect(() => {
    if (id == null) return undefined;
    const first = setTimeout(load, 0);
    const timer = polling ? setInterval(load, 2500) : null;
    return () => { clearTimeout(first); if (timer) clearInterval(timer); };
  }, [id, polling, load]);

  const mine = state.id === id;
  return { detail: mine ? state.data : null, failed: mine && state.failed, loadedAt: mine ? state.at : 0, reload: load };
}

/** Nearby facilities (hospitals, trauma clinics, or police stations) for the selected incident. */
export function useHospitals(id, facilityType = null) {
  const [state, setState] = useState({ id: null, type: null, data: null, loading: false });
  const seq = useRef(0);

  const load = useCallback(async (force = false, overrideType = undefined) => {
    if (id == null) return;
    const reqType = overrideType !== undefined ? overrideType : facilityType;
    const mine = ++seq.current;
    setState((s) => ({
      id,
      type: reqType,
      data: s.id === id && s.type === reqType ? s.data : null,
      loading: true
    }));
    try {
      const data = await fetchAccidentHospitals(id, force, reqType);
      if (seq.current === mine) setState({ id, type: reqType, data, loading: false });
    } catch (err) {
      if (seq.current === mine) {
        setState({
          id,
          type: reqType,
          data: { available: false, facility_type: reqType || 'hospital', hospitals: [], error: err.message || 'Facility lookup failed.' },
          loading: false
        });
      }
    }
  }, [id, facilityType]);

  useEffect(() => {
    const t = setTimeout(() => load(false), 0);
    return () => { clearTimeout(t); seq.current += 1; };
  }, [load]);

  const mine = state.id === id;
  return {
    data: mine ? state.data : null,
    loading: mine ? state.loading : true,
    reload: (overrideType) => load(true, overrideType)
  };
}
