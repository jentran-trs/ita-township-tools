"use client";

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Info, Loader2, RotateCcw, ShieldOff, Trash2, UserPlus, X } from 'lucide-react';
import { townshipLabel } from '@/lib/certificates/township';
import { AdminCertificateDownload } from '@/components/certificates/AdminCertificateDownload';

type Cert = {
  id: string;
  credential_id: string;
  attendee_first: string;
  attendee_last: string;
  attendee_email: string;
  attendee_township: string | null;
  attendee_county: string | null;
  status: 'active' | 'revoked' | 'reissued';
  issued_at: string;
  last_downloaded_at: string | null;
  revoke_reason?: string | null;
  revoked_at?: string | null;
};

const STATUS_BADGE: Record<Cert['status'], string> = {
  active: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300',
  revoked: 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300',
  reissued: 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-400',
};

export function AttendeesTable({ certificates, courseId }: { certificates: Cert[]; courseId: string }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'active' | 'revoked' | 'reissued'>('all');
  const [query, setQuery] = useState('');
  const [revokingCert, setRevokingCert] = useState<Cert | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [removingCert, setRemovingCert] = useState<Cert | null>(null);
  const [adding, setAdding] = useState(false);
  const [addSubmitting, setAddSubmitting] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkRevoking, setBulkRevoking] = useState(false);
  const [bulkRevokeReason, setBulkRevokeReason] = useState('');
  const [bulkRemoving, setBulkRemoving] = useState(false);

  const filtered = certificates.filter((c) => {
    if (filter !== 'all' && c.status !== filter) return false;
    if (!query) return true;
    const q = query.trim().toLowerCase();
    return (
      c.attendee_first.toLowerCase().includes(q) ||
      c.attendee_last.toLowerCase().includes(q) ||
      c.attendee_email.toLowerCase().includes(q) ||
      c.credential_id.toLowerCase().includes(q)
    );
  });

  // Bulk selection acts on whatever is selected (regardless of current filter),
  // but revoke/re-issue only apply where the status allows it.
  const selectedCerts = certificates.filter((c) => selected.has(c.id));
  const revokeTargets = selectedCerts.filter((c) => c.status === 'active');
  const reissueTargets = selectedCerts.filter((c) => c.status !== 'reissued');

  const allFilteredSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id));

  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleAllFiltered = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) filtered.forEach((c) => next.delete(c.id));
      else filtered.forEach((c) => next.add(c.id));
      return next;
    });
  };

  const clearSelection = () => setSelected(new Set());

  // Run an async op over a list of ids sequentially; collect failures.
  const runBulk = async (ids: string[], fn: (id: string) => Promise<Response>) => {
    let ok = 0;
    const failed: string[] = [];
    for (const id of ids) {
      try {
        const res = await fn(id);
        if (res.ok) ok++;
        else failed.push(id);
      } catch {
        failed.push(id);
      }
    }
    return { ok, failed };
  };

  const confirmBulkRevoke = async () => {
    const ids = revokeTargets.map((c) => c.id);
    if (!ids.length) return;
    setBulkBusy(true);
    setError(null);
    const { ok, failed } = await runBulk(ids, (id) =>
      fetch(`/api/admin/certificates/certificates/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'revoked', revoke_reason: bulkRevokeReason.trim() || null }),
      })
    );
    setBulkBusy(false);
    setBulkRevoking(false);
    setBulkRevokeReason('');
    if (failed.length) setError(`Revoked ${ok}, but ${failed.length} failed. Try those again.`);
    clearSelection();
    router.refresh();
  };

  const onBulkReissue = async () => {
    const ids = reissueTargets.map((c) => c.id);
    if (!ids.length) return;
    if (
      !confirm(
        `Re-issue ${ids.length} certificate${ids.length === 1 ? '' : 's'}? Each gets a new credential ID. Revoked ones will be reactivated.`
      )
    )
      return;
    setBulkBusy(true);
    setError(null);
    const { ok, failed } = await runBulk(ids, (id) =>
      fetch(`/api/admin/certificates/certificates/${id}/reissue`, { method: 'POST' })
    );
    setBulkBusy(false);
    if (failed.length) setError(`Re-issued ${ok}, but ${failed.length} failed. Try those again.`);
    clearSelection();
    router.refresh();
  };

  const confirmBulkRemove = async () => {
    const ids = selectedCerts.map((c) => c.id);
    if (!ids.length) return;
    setBulkBusy(true);
    setError(null);
    const { ok, failed } = await runBulk(ids, (id) =>
      fetch(`/api/admin/certificates/certificates/${id}`, { method: 'DELETE' })
    );
    setBulkBusy(false);
    setBulkRemoving(false);
    if (failed.length) setError(`Removed ${ok}, but ${failed.length} failed. Try those again.`);
    clearSelection();
    router.refresh();
  };

  const onRevoke = (cert: Cert) => {
    setRevokingCert(cert);
    setRevokeReason('');
    setError(null);
  };

  const confirmRevoke = async () => {
    if (!revokingCert) return;
    setBusyId(revokingCert.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/certificates/${revokingCert.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          status: 'revoked',
          revoke_reason: revokeReason.trim() || null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Revoke failed');
      setRevokingCert(null);
      setRevokeReason('');
      router.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const onReissue = async (cert: Cert) => {
    if (!confirm(`Re-issue ${cert.attendee_first} ${cert.attendee_last}'s certificate? A new credential ID will be generated.`)) return;
    setBusyId(cert.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/certificates/${cert.id}/reissue`, {
        method: 'POST',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Reissue failed');
      router.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const confirmRemove = async () => {
    if (!removingCert) return;
    setBusyId(removingCert.id);
    setError(null);
    try {
      const res = await fetch(`/api/admin/certificates/certificates/${removingCert.id}`, {
        method: 'DELETE',
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Remove failed');
      setRemovingCert(null);
      router.refresh();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusyId(null);
    }
  };

  const openAdd = () => {
    setAddError(null);
    setAdding(true);
  };

  const onAddSubmit = async (values: {
    first: string;
    last: string;
    email: string;
    township: string;
    county: string;
  }) => {
    setAddSubmitting(true);
    setAddError(null);
    try {
      const res = await fetch(`/api/admin/certificates/courses/${courseId}/attendees`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Add failed');
      setAdding(false);
      router.refresh();
    } catch (e: any) {
      setAddError(e.message || 'Add failed');
    } finally {
      setAddSubmitting(false);
    }
  };

  if (!certificates.length) {
    return (
      <>
        <div className="bg-white dark:bg-gray-900 border-2 border-dashed border-gray-200 dark:border-gray-800 rounded-xl p-10 text-center">
          <p className="text-sm text-gray-500">
            No attendees yet. Import an xlsx or CSV file to issue certificates, or add someone manually.
          </p>
          <button
            type="button"
            onClick={openAdd}
            className="mt-4 inline-flex items-center gap-1.5 px-3 py-2 text-sm font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600"
          >
            <UserPlus className="w-4 h-4" />
            Add participant
          </button>
        </div>
        {adding && (
          <AddParticipantModal
            onCancel={() => {
              if (addSubmitting) return;
              setAdding(false);
            }}
            onSubmit={onAddSubmit}
            submitting={addSubmitting}
            error={addError}
          />
        )}
      </>
    );
  }

  return (
    <div className="space-y-3">
      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm rounded-lg px-4 py-2">
          {error}
        </div>
      )}

      {selected.size > 0 && (
        <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 rounded-lg px-3 py-2">
          <span className="text-sm font-medium text-amber-900 dark:text-amber-200">
            {selected.size} selected
          </span>
          <button
            type="button"
            onClick={() => {
              setBulkRevokeReason('');
              setBulkRevoking(true);
              setError(null);
            }}
            disabled={bulkBusy || revokeTargets.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-red-700 dark:text-red-300 bg-white dark:bg-gray-900 border border-red-200 dark:border-red-900 rounded-md hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40"
            title={revokeTargets.length === 0 ? 'No active certificates selected' : undefined}
          >
            {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldOff className="w-3.5 h-3.5" />}
            Revoke ({revokeTargets.length})
          </button>
          <button
            type="button"
            onClick={onBulkReissue}
            disabled={bulkBusy || reissueTargets.length === 0}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300 bg-white dark:bg-gray-900 border border-amber-300 dark:border-amber-800 rounded-md hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-40"
            title={reissueTargets.length === 0 ? 'No re-issuable certificates selected' : undefined}
          >
            {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Re-issue ({reissueTargets.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setBulkRemoving(true);
              setError(null);
            }}
            disabled={bulkBusy}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-red-600 border border-red-600 rounded-md hover:bg-red-700 disabled:opacity-40"
            title="Permanently delete the selected attendees"
          >
            {bulkBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
            Remove ({selectedCerts.length})
          </button>
          <button
            type="button"
            onClick={clearSelection}
            disabled={bulkBusy}
            className="ml-auto inline-flex items-center gap-1 px-2 py-1 text-xs text-gray-600 dark:text-gray-400 hover:bg-white/60 dark:hover:bg-gray-800 rounded-md disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
            Clear
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-72">
          <input
            type="text"
            placeholder="Search name, email, credential ID…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full pl-3 pr-8 py-1.5 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute inset-y-0 right-1.5 my-auto h-6 w-6 inline-flex items-center justify-center rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="flex gap-1">
          {(['all', 'active', 'revoked', 'reissued'] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                filter === f
                  ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300'
                  : 'text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800'
              }`}
            >
              {f === 'all' ? 'All' : f.charAt(0).toUpperCase() + f.slice(1)}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600"
        >
          <UserPlus className="w-4 h-4" />
          Add participant
        </button>
        <div className="ml-auto text-xs text-gray-500">
          {filtered.length} of {certificates.length} shown
        </div>
      </div>

      <div className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl overflow-hidden">
        <div className="overflow-auto max-h-[70vh]">
          <table className="w-full">
            <thead className="bg-gray-50 dark:bg-gray-800/95 text-left text-xs uppercase tracking-wider text-gray-500 sticky top-0 z-10 backdrop-blur supports-[backdrop-filter]:bg-gray-50/95">
              <tr>
                <th className="px-3 py-2 w-9">
                  <input
                    type="checkbox"
                    checked={allFilteredSelected}
                    onChange={toggleAllFiltered}
                    aria-label="Select all shown"
                    className="align-middle cursor-pointer accent-amber-500"
                  />
                </th>
                <th className="px-3 py-2 font-semibold">Name</th>
                <th className="px-3 py-2 font-semibold">Email</th>
                <th className="px-3 py-2 font-semibold">Township / County</th>
                <th className="px-3 py-2 font-semibold">Credential ID</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">Last download</th>
                <th className="px-3 py-2 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
              {filtered.map((c) => (
                <tr
                  key={c.id}
                  className={`hover:bg-gray-50 dark:hover:bg-gray-800/40 ${
                    selected.has(c.id) ? 'bg-amber-50/60 dark:bg-amber-950/20' : ''
                  }`}
                >
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selected.has(c.id)}
                      onChange={() => toggleOne(c.id)}
                      aria-label={`Select ${c.attendee_first} ${c.attendee_last}`}
                      className="align-middle cursor-pointer accent-amber-500"
                    />
                  </td>
                  <td className="px-3 py-2">
                    {c.attendee_first} {c.attendee_last}
                  </td>
                  <td className="px-3 py-2 text-gray-700 dark:text-gray-300">{c.attendee_email}</td>
                  <td className="px-3 py-2 text-gray-600 dark:text-gray-400">
                    {[townshipLabel(c.attendee_township), c.attendee_county && `${c.attendee_county} County`]
                      .filter(Boolean)
                      .join(', ') || '—'}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{c.credential_id}</td>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <span className={`inline-block px-2 py-0.5 rounded text-xs font-medium ${STATUS_BADGE[c.status]}`}>
                        {c.status}
                      </span>
                      {c.status === 'revoked' && c.revoke_reason && (
                        <span
                          className="inline-flex items-center"
                          title={`Reason: ${c.revoke_reason}${
                            c.revoked_at ? ` (revoked ${new Date(c.revoked_at).toLocaleString()})` : ''
                          }`}
                        >
                          <Info className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                        </span>
                      )}
                    </div>
                    {c.status === 'revoked' && c.revoke_reason && (
                      <div className="text-xs text-gray-500 mt-0.5 max-w-[18rem] truncate" title={c.revoke_reason}>
                        {c.revoke_reason}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-gray-500 text-xs">
                    {c.last_downloaded_at ? new Date(c.last_downloaded_at).toLocaleString() : '—'}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <div className="inline-flex gap-1">
                      <AdminCertificateDownload certificateId={c.id} label="Download" />
                      {c.status === 'active' && (
                        <button
                          onClick={() => onRevoke(c)}
                          disabled={busyId === c.id}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-md disabled:opacity-50"
                          title="Revoke"
                        >
                          {busyId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <ShieldOff className="w-3 h-3" />}
                          Revoke
                        </button>
                      )}
                      {(c.status === 'active' || c.status === 'revoked') && (
                        <button
                          onClick={() => onReissue(c)}
                          disabled={busyId === c.id}
                          className="inline-flex items-center gap-1 px-2 py-1 text-xs text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 rounded-md disabled:opacity-50"
                          title="Re-issue with new credential ID"
                        >
                          {busyId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <RotateCcw className="w-3 h-3" />}
                          Re-issue
                        </button>
                      )}
                      <button
                        onClick={() => {
                          setRemovingCert(c);
                          setError(null);
                        }}
                        disabled={busyId === c.id}
                        className="inline-flex items-center gap-1 px-2 py-1 text-xs text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-md disabled:opacity-50"
                        title="Remove attendee (permanent)"
                      >
                        {busyId === c.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                        Remove
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {revokingCert && (
        <RevokeReasonModal
          cert={revokingCert}
          reason={revokeReason}
          onChangeReason={setRevokeReason}
          onCancel={() => {
            if (busyId) return;
            setRevokingCert(null);
            setRevokeReason('');
          }}
          onConfirm={confirmRevoke}
          submitting={!!busyId}
        />
      )}

      {removingCert && (
        <RemoveAttendeeModal
          cert={removingCert}
          onCancel={() => {
            if (busyId) return;
            setRemovingCert(null);
          }}
          onConfirm={confirmRemove}
          submitting={!!busyId}
        />
      )}

      {bulkRevoking && (
        <BulkRevokeModal
          count={revokeTargets.length}
          skipped={selectedCerts.length - revokeTargets.length}
          reason={bulkRevokeReason}
          onChangeReason={setBulkRevokeReason}
          onCancel={() => {
            if (bulkBusy) return;
            setBulkRevoking(false);
            setBulkRevokeReason('');
          }}
          onConfirm={confirmBulkRevoke}
          submitting={bulkBusy}
        />
      )}

      {bulkRemoving && (
        <BulkRemoveModal
          count={selectedCerts.length}
          onCancel={() => {
            if (bulkBusy) return;
            setBulkRemoving(false);
          }}
          onConfirm={confirmBulkRemove}
          submitting={bulkBusy}
        />
      )}

      {adding && (
        <AddParticipantModal
          onCancel={() => {
            if (addSubmitting) return;
            setAdding(false);
          }}
          onSubmit={onAddSubmit}
          submitting={addSubmitting}
          error={addError}
        />
      )}
    </div>
  );
}

function AddParticipantModal({
  onSubmit,
  onCancel,
  submitting,
  error,
}: {
  onSubmit: (values: {
    first: string;
    last: string;
    email: string;
    township: string;
    county: string;
  }) => void;
  onCancel: () => void;
  submitting: boolean;
  error: string | null;
}) {
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [email, setEmail] = useState('');
  const [township, setTownship] = useState('');
  const [county, setCounty] = useState('');

  const canSubmit = !!first.trim() && !!last.trim() && !!email.trim() && !submitting;

  const submit = () => {
    if (!canSubmit) return;
    onSubmit({ first, last, email, township, county });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl w-full max-w-md shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserPlus className="w-5 h-5 text-amber-600" />
            <h3 className="font-semibold">Add participant</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Manually issue a certificate for someone who wasn&apos;t in the imported roster. They&apos;ll
            be able to download it from the public lookup using the email below.
          </p>

          {error && (
            <div className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-300 text-sm rounded-lg px-4 py-2">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ModalField label="First name" required>
              <input
                type="text"
                value={first}
                onChange={(e) => setFirst(e.target.value)}
                disabled={submitting}
                className={modalInputCls}
              />
            </ModalField>
            <ModalField label="Last name" required>
              <input
                type="text"
                value={last}
                onChange={(e) => setLast(e.target.value)}
                disabled={submitting}
                className={modalInputCls}
              />
            </ModalField>
            <ModalField label="Email" required className="sm:col-span-2">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={submitting}
                placeholder="name@example.com"
                className={modalInputCls}
              />
            </ModalField>
            <ModalField label="Township">
              <input
                type="text"
                value={township}
                onChange={(e) => setTownship(e.target.value)}
                disabled={submitting}
                className={modalInputCls}
              />
            </ModalField>
            <ModalField label="County">
              <input
                type="text"
                value={county}
                onChange={(e) => setCounty(e.target.value)}
                disabled={submitting}
                placeholder="e.g. Hancock"
                className={modalInputCls}
              />
            </ModalField>
          </div>
        </div>

        <div className="px-5 py-3 bg-gray-50 dark:bg-gray-800/40 border-t border-gray-200 dark:border-gray-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={submit}
            disabled={!canSubmit}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-amber-500 text-white rounded-lg hover:bg-amber-600 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserPlus className="w-4 h-4" />}
            Add participant
          </button>
        </div>
      </div>
    </div>
  );
}

const modalInputCls =
  'w-full px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400';

function ModalField({
  label,
  required,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <label className="block text-sm font-medium mb-1.5">
        {label}
        {required && <span className="text-red-600 ml-0.5">*</span>}
      </label>
      {children}
    </div>
  );
}

function RevokeReasonModal({
  cert,
  reason,
  onChangeReason,
  onCancel,
  onConfirm,
  submitting,
}: {
  cert: Cert;
  reason: string;
  onChangeReason: (r: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
}) {
  const fullName = `${cert.attendee_first} ${cert.attendee_last}`.trim();
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl w-full max-w-md shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldOff className="w-5 h-5 text-red-600" />
            <h3 className="font-semibold">Revoke certificate</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Revoke <strong>{fullName}</strong>&apos;s certificate (<span className="font-mono">{cert.credential_id}</span>)?
            They&apos;ll no longer see it in their email lookup, and the verify page will show it as
            revoked.
          </p>

          <div>
            <label htmlFor="revoke-reason" className="block text-sm font-medium mb-1.5">
              Reason for revocation
            </label>
            <textarea
              id="revoke-reason"
              value={reason}
              onChange={(e) => onChangeReason(e.target.value)}
              disabled={submitting}
              placeholder="e.g. Attendee did not actually complete the training, issued by mistake, name spelled incorrectly…"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 min-h-[88px]"
            />
            <p className="mt-1 text-xs text-gray-500">
              Admin-only — never shown on the public verify page. Helps you remember why this was
              revoked later.
            </p>
          </div>
        </div>

        <div className="px-5 py-3 bg-gray-50 dark:bg-gray-800/40 border-t border-gray-200 dark:border-gray-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldOff className="w-4 h-4" />}
            Revoke certificate
          </button>
        </div>
      </div>
    </div>
  );
}

function RemoveAttendeeModal({
  cert,
  onCancel,
  onConfirm,
  submitting,
}: {
  cert: Cert;
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
}) {
  const fullName = `${cert.attendee_first} ${cert.attendee_last}`.trim();
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl w-full max-w-md shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-red-600" />
            <h3 className="font-semibold">Remove attendee</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Permanently remove <strong>{fullName}</strong> (
            <span className="font-mono">{cert.credential_id}</span>) from this course?
          </p>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            This deletes the record entirely — the credential ID will stop resolving and the
            attendee won&apos;t be able to download the certificate. This can&apos;t be undone. To
            keep the record but invalidate it instead, use <strong>Revoke</strong>.
          </p>
        </div>

        <div className="px-5 py-3 bg-gray-50 dark:bg-gray-800/40 border-t border-gray-200 dark:border-gray-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            Remove attendee
          </button>
        </div>
      </div>
    </div>
  );
}

function BulkRemoveModal({
  count,
  onCancel,
  onConfirm,
  submitting,
}: {
  count: number;
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl w-full max-w-md shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trash2 className="w-5 h-5 text-red-600" />
            <h3 className="font-semibold">Remove {count} attendee{count === 1 ? '' : 's'}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Permanently remove <strong>{count}</strong> selected attendee{count === 1 ? '' : 's'} from
            this course?
          </p>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            This deletes the records entirely — their credential IDs will stop resolving and they
            won&apos;t be able to download certificates. This can&apos;t be undone. You can re-import
            a corrected list afterward.
          </p>
        </div>

        <div className="px-5 py-3 bg-gray-50 dark:bg-gray-800/40 border-t border-gray-200 dark:border-gray-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting || count === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            Remove {count} attendee{count === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}

function BulkRevokeModal({
  count,
  skipped,
  reason,
  onChangeReason,
  onCancel,
  onConfirm,
  submitting,
}: {
  count: number;
  skipped: number;
  reason: string;
  onChangeReason: (r: string) => void;
  onCancel: () => void;
  onConfirm: () => void;
  submitting: boolean;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4"
      role="dialog"
      aria-modal="true"
      onClick={onCancel}
    >
      <div
        className="bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-xl w-full max-w-md shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-gray-200 dark:border-gray-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldOff className="w-5 h-5 text-red-600" />
            <h3 className="font-semibold">Revoke {count} certificate{count === 1 ? '' : 's'}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">
            Revoke <strong>{count}</strong> active certificate{count === 1 ? '' : 's'}. They&apos;ll
            no longer appear in the attendees&apos; email lookup, and the verify page will show them
            as revoked. You can Re-issue any of them later.
          </p>
          {skipped > 0 && (
            <p className="text-xs text-gray-500">
              {skipped} of your selected row{skipped === 1 ? ' is' : 's are'} already revoked or
              reissued and will be skipped.
            </p>
          )}

          <div>
            <label htmlFor="bulk-revoke-reason" className="block text-sm font-medium mb-1.5">
              Reason for revocation
            </label>
            <textarea
              id="bulk-revoke-reason"
              value={reason}
              onChange={(e) => onChangeReason(e.target.value)}
              disabled={submitting}
              placeholder="Applied to all selected — e.g. issued to the wrong roster, duplicate import…"
              className="w-full px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-400 min-h-[88px]"
            />
            <p className="mt-1 text-xs text-gray-500">
              Admin-only — the same reason is saved on every selected certificate.
            </p>
          </div>
        </div>

        <div className="px-5 py-3 bg-gray-50 dark:bg-gray-800/40 border-t border-gray-200 dark:border-gray-800 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={submitting}
            className="px-3 py-2 text-sm bg-white dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={submitting || count === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldOff className="w-4 h-4" />}
            Revoke {count} certificate{count === 1 ? '' : 's'}
          </button>
        </div>
      </div>
    </div>
  );
}
