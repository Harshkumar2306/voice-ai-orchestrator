import { useEffect, useRef, useState } from 'react';
import { PhoneForwarded, ShieldCheck } from 'lucide-react';
import { setCallPermission } from '../api';

export function PermissionPanel({ contact, onRefresh }) {
  const [reference, setReference] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (contact.do_not_call) return null;

  async function save(permitted) {
    if (!permitted && !window.confirm('Block this number for the whole workspace, including future imports?')) return;
    setBusy(true);
    setError('');
    try {
      await setCallPermission(contact._id, permitted, reference.trim());
      await onRefresh();
    } catch (err) {
      setError(err.response?.data?.detail || 'Could not update calling permission.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="p-3 rounded-xl border v-border text-xs space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-semibold flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4 text-blue-500" /> Calling permission
        </h4>
        <button type="button" disabled={busy} onClick={() => save(false)}
          className="text-rose-600 font-medium hover:underline">Do not call</button>
      </div>
      {contact.call_permission ? (
        <p className="v-text-secondary break-words">Consent record · {contact.call_permission.reference}</p>
      ) : (
        <>
          <p className="v-text-secondary">Only record permission if this person has agreed to automated calls. Use a reference to the original consent record.</p>
          <div className="flex gap-2 flex-wrap">
            <input value={reference} maxLength={160} onChange={e => setReference(e.target.value)}
              aria-label="Consent record reference" placeholder="Consent record ID"
              className="v-input flex-1 min-w-28 rounded-lg py-2 px-2.5"/>
            <button type="button" onClick={() => save(true)} disabled={busy || !reference.trim()}
              className="rounded-lg px-3 py-2 bg-blue-600 text-white font-semibold disabled:opacity-50">Record consent</button>
          </div>
        </>
      )}
      {error && <p role="alert" className="text-rose-600">{error}</p>}
    </section>
  );
}

export default function CampaignReview({ company, pending, onCancel, onLaunch, selectedCampaigns }) {
  const dialog = useRef(null);
  const [confirmed, setConfirmed] = useState(false);
  const permitted = pending.filter(c => c.call_permission && !c.do_not_call);
  const audience = permitted.slice(0, 500);
  const blocked = pending.filter(c => c.do_not_call).length;
  const missing = pending.length - permitted.length - blocked;
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);

  // Legacy Render builds only support a workspace-wide launch. Never show a
  // list of selected recipients when the server cannot honor that selection.
  if (!selectedCampaigns) {
    return (
      <dialog ref={dialog} onCancel={onCancel} aria-labelledby="workspace-calls"
        className="m-auto w-[min(94vw,30rem)] max-h-[90dvh] overflow-y-auto rounded-2xl v-surface-elevated backdrop:bg-slate-950/55 p-5 space-y-4">
        <div>
          <p className="font-semibold text-blue-600 text-xs break-words">{company}</p>
          <h2 id="workspace-calls" className="font-display font-semibold text-xl">Review workspace calls</h2>
        </div>
        <p className="text-sm v-text-secondary">
          The current server calls up to 500 pending leads across this workspace.
          It chooses the recipients at launch, including any newly added leads.
          Filters cannot restrict this campaign.
        </p>
        <label className="flex items-start gap-2 text-sm v-surface-muted rounded-xl p-3">
          <input type="checkbox" className="accent-blue-600 !min-h-0 mt-1" checked={confirmed}
            onChange={e => setConfirmed(e.target.checked)} />
          I verified consent, opt-outs and local calling hours for all pending contacts. These are real, billable calls.
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          <button onClick={onCancel} className="px-4 py-2 v-surface-muted text-sm rounded-xl">Cancel</button>
          <button disabled={!confirmed} onClick={() => onLaunch(null)}
            className="rounded-xl px-4 py-2 text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">
            Launch workspace calls
          </button>
        </div>
      </dialog>
    );
  }

  return (
    <dialog ref={dialog} onCancel={onCancel} aria-labelledby="audience-heading"
      className="m-auto w-[min(94vw,32rem)] max-h-[90dvh] overflow-y-auto rounded-2xl v-surface-elevated backdrop:bg-slate-950/55 p-5 space-y-4">
      <div>
        <p className="font-semibold text-blue-600 text-xs break-words">{company}</p>
        <h2 id="audience-heading" className="font-display font-semibold text-xl">Review outbound calls</h2>
        <p className="text-xs v-text-secondary mt-1">Only pending leads in your current results are considered. Each number is checked again before dialing.</p>
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs v-text-secondary text-center">
        {[[audience.length, 'Ready'], [missing, 'No consent'], [blocked, 'Blocked']].map(([count, label]) =>
          <div key={label} className="v-surface-muted p-2 rounded-xl">
            <strong className="block v-text-primary text-xl">{count}</strong>{label}
          </div>
        )}
      </div>
      {permitted.length > 500 && <p className="text-xs">{permitted.length - 500} additional contacts are outside this batch.</p>}
      {audience.length ? (
        <>
          <ul className="overflow-y-auto max-h-[30dvh] text-xs divide-y v-border">
            {audience.map(c => <li className="flex gap-3 justify-between py-2" key={c._id}>
              <span className="truncate font-medium">{c.name}</span>
              <span className="font-mono">{c.phone_number}</span>
            </li>)}
          </ul>
          <label className="flex items-start gap-2 text-xs v-text-secondary">
            <input type="checkbox" className="accent-blue-600 !min-h-0 mt-0.5" checked={confirmed}
              onChange={e => setConfirmed(e.target.checked)} />
            I checked consent and local calling hours for these contacts. These are real phone calls and may incur charges.
          </label>
        </>
      ) : (
        <p className="text-sm v-text-secondary">No contacts are eligible. Open Inspect on a pending lead to record existing permission.</p>
      )}
      <div className="flex justify-end gap-2">
        <button onClick={onCancel} className="px-4 py-2 v-surface-muted text-sm rounded-xl">Cancel</button>
        <button disabled={!confirmed || !audience.length} onClick={() => onLaunch(audience.map(c => c._id))}
          className="inline-flex gap-2 items-center rounded-xl px-4 py-2 text-sm font-semibold bg-blue-600 text-white disabled:opacity-50">
          <PhoneForwarded size={15} /> Call {audience.length} {audience.length === 1 ? 'lead' : 'leads'}
        </button>
      </div>
    </dialog>
  );
}
