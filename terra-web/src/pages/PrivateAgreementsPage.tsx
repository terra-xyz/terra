import { useState } from 'react'
import { Link } from 'react-router-dom'

export default function PrivateAgreementsPage() {
  const [mode, setMode] = useState<'create' | 'list'>('list')
  const [partyB, setPartyB] = useState('')
  const [agreementHash, setAgreementHash] = useState('')
  const [termsHash, setTermsHash] = useState('')
  const [scopeNotes, setScopeNotes] = useState('')
  const [status, setStatus] = useState<string | null>(null)

  const agreements = [
    {
      id: 'ag-001',
      partyA: '5Kg...x1Z',
      partyB: '8Jm...p4Q',
      status: 'ACCEPTED',
      createdAt: '2026-12-20',
      scope: 'Parcel lease terms',
    },
    {
      id: 'ag-002',
      partyA: '8Jm...p4Q',
      partyB: '3Pa...m9L',
      status: 'PROPOSED',
      createdAt: '2026-12-21',
      scope: 'Easement access',
    },
    {
      id: 'ag-003',
      partyA: '5Kg...x1Z',
      partyB: '2Rt...v7N',
      status: 'REVOKED',
      createdAt: '2026-12-18',
      scope: 'Boundary adjustment',
    },
  ]

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault()
    if (!partyB || !agreementHash || !termsHash) return
    setStatus('created')
    setMode('list')
  }

  const statusColor = (s: string) => {
    switch (s) {
      case 'ACCEPTED': return 'text-success'
      case 'PROPOSED': return 'text-warning'
      case 'REVOKED': return 'text-destructive'
      case 'EXECUTED': return 'text-primary'
      default: return 'text-muted'
    }
  }

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Private Agreements</h1>
        <p className="text-xs text-muted">
          Bilateral private agreements between identity holders. Only hashes
          anchored on-chain; terms and evidence stay off-chain.
        </p>
      </header>

      {mode === 'list' ? (
        <>
          <div className="dm-panel space-y-2">
            <p>
              Create, accept, revoke, or execute a private agreement. Either
              party may revoke before acceptance; both must sign to execute.
            </p>
            <button
              className="btn btn-primary px-3 py-1.5"
              onClick={() => setMode('create')}
            >
              + New Agreement
            </button>
          </div>

          <div className="dm-panel overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b">
                  <th className="text-left pb-1">ID</th>
                  <th className="text-left pb-1">Party A</th>
                  <th className="text-left pb-1">Party B</th>
                  <th className="text-left pb-1">Status</th>
                  <th className="text-left pb-1">Scope</th>
                  <th className="text-left pb-1">Created</th>
                </tr>
              </thead>
              <tbody>
                {agreements.map((a) => (
                  <tr key={a.id} className="border-b hover:bg-muted/20">
                    <td className="pb-1 font-mono">{a.id}</td>
                    <td className="pb-1 font-mono">{a.partyA}</td>
                    <td className="pb-1 font-mono">{a.partyB}</td>
                    <td className="pb-1">
                      <span className={`${statusColor(a.status)} font-medium`}>{a.status}</span>
                    </td>
                    <td className="pb-1">{a.scope}</td>
                    <td className="pb-1 font-mono">{a.createdAt}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <Link className="btn btn-secondary px-3 py-1.5 mb-3" to="/private-agreements">
            ← Back
          </Link>
          <form className="dm-panel space-y-3" onSubmit={handleCreate}>
            <div className="space-y-2">
              <label className="text-xs text-muted block">Counterparty wallet (Party B)</label>
              <input
                className="input w-full"
                placeholder="base58 pubkey"
                value={partyB}
                onChange={(e) => setPartyB(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-muted block">Agreement hash (off-chain)</label>
              <input
                className="input w-full"
                placeholder="sha-256 hex"
                value={agreementHash}
                onChange={(e) => setAgreementHash(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-muted block">Terms hash (off-chain)</label>
              <input
                className="input w-full"
                placeholder="sha-256 hex"
                value={termsHash}
                onChange={(e) => setTermsHash(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <label className="text-xs text-muted block">Scope notes</label>
              <input
                className="input w-full"
                placeholder="e.g. parcel lease, easement, boundary"
                value={scopeNotes}
                onChange={(e) => setScopeNotes(e.target.value)}
              />
            </div>
            <button
              className="btn btn-primary w-full"
              disabled={!partyB || !agreementHash || !termsHash}
            >
              Create Agreement
            </button>
            {status && (
              <p className="text-xs text-success">Agreement {status}. Anchor tx pending.</p>
            )}
          </form>
        </>
      )}
    </div>
  )
}
