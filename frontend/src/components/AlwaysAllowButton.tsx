import { useCallback, useEffect, useState } from 'react';
import { Shield, Square } from 'lucide-react';
import { authHeaders } from '../lib/api';
import { hub } from '../lib/phone';
import { AlwaysAllowModal } from './AlwaysAllowModal';

const post = (path: string, body: object) =>
  fetch(`${hub()}${path}`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

export function AlwaysAllowButton() {
  const [on, setOn] = useState(false);
  const [asking, setAsking] = useState(false);

  // The server owns the switch: after a restart it reports OFF again.
  const sync = useCallback(() => {
    fetch(`${hub()}/v1/ultron/alwaysallow`, { headers: authHeaders() })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setOn(d.on === true))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    sync();
    const timer = setInterval(sync, 5000);
    return () => clearInterval(timer);
  }, [sync]);

  const set = (next: boolean) => {
    setAsking(false);
    post('/v1/ultron/alwaysallow', { on: next }).finally(sync);
  };

  return (
    <>
      <button
        type="button"
        className="jv-icon"
        style={on ? { width: 'auto', padding: '0 12px', background: '#dc2626', borderColor: '#dc2626', color: '#fff', display: 'flex', gap: 6 } : { width: 'auto', padding: '0 12px', display: 'flex', gap: 6 }}
        onClick={() => (on ? set(false) : setAsking(true))}
        aria-pressed={on}
      >
        <Shield size={18} />
        {on ? 'Always Allow: ON' : 'Always Allow'}
      </button>
      {on && (
        <button type="button" className="jv-icon" aria-label="Stop actions" title="Stop actions" onClick={() => void post('/v1/ultron/stop', {})}>
          <Square size={18} />
        </button>
      )}
      <AlwaysAllowModal isOpen={asking} onClose={() => setAsking(false)} onEnable={() => set(true)} />
    </>
  );
}
