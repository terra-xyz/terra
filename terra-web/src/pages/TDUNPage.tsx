import { Link } from 'react-router-dom'
import FederationLab from '../components/identity/FederationLab'
import RecoveryLab from '../components/identity/RecoveryLab'
import ReenrollmentLab from '../components/identity/ReenrollmentLab'
import UndocumentedLab from '../components/identity/UndocumentedLab'

export default function TDUNPage() {
  return (
    <div className="st-page space-y-4">
      <header className="land-head">
        <h1 className="land-title">TDUN Identity</h1>
        <p className="text-xs text-muted">
          Federated uniqueness, threshold recovery and undocumented-person assurance
        </p>
      </header>

      <div className="dm-panel text-xs text-muted space-y-2">
        <p>
          Terra provides persistent identity and increasing personhood assurance. It
          does not claim mathematically perfect one-human-one-identity enforcement or
          make government documents mandatory: <strong>A0 existence is unconditional</strong>.
        </p>
        <p>
          Issuers (passport NFC, national ID, birth-certificate OCR, institutional
          credentials, community attestations) verify evidence and sign attestations;
          they never control the holder’s wallet or identity keys. OCR extracts
          attributes, never decides personhood. Biometrics stay out of the uniqueness
          preimage and there is no centralized biometric database.
        </p>
        <div className="flex flex-wrap gap-2 pt-1">
          <Link className="btn btn-secondary px-3 py-1.5 text-xs" to="/identity/verify">
            Document intake →
          </Link>
          <Link className="btn btn-ghost px-3 py-1.5 text-xs" to="/identity/validators">
            Validator queue →
          </Link>
        </div>
      </div>

      <FederationLab />
      <RecoveryLab />
      <ReenrollmentLab />
      <UndocumentedLab />
    </div>
  )
}
