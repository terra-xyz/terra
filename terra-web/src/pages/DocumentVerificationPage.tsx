import { useState } from 'react'
import { Link } from 'react-router-dom'

export default function DocumentVerificationPage() {
  const [docType, setDocType] = useState('passport')

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Document Verification</h1>
        <p className="text-xs text-muted">Upload documents for validator review</p>
      </header>
      <div className="dm-panel">
        <label className="text-xs text-muted">Document type</label>
        <select className="dm-input" value={docType} onChange={(e) => setDocType(e.target.value)}>
          <option value="passport">Passport</option>
          <option value="id_card">ID Card</option>
          <option value="birth_certificate">Birth Certificate</option>
        </select>
        <p className="text-xs text-muted mt-2">
          Upload passport, ID card, birth certificate with evidence intake.
          Validator review queue: approve/reject, attestation signing.
        </p>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/identity/validators">Validator Queue →</Link>
    </div>
  )
}
