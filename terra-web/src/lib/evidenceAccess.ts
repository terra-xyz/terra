// Evidence access policy: public participation never means unrestricted public
// access to every original upload. Access depends on consent, sensitivity and
// legitimate purpose. Default disclosure is Tier 0 attribute proofs only.
//
// This is a verifier-side reference policy, not a consensus rule or guarantee
// that an application enforces it; the Rust document-intake routes default to
// Tier 0 attribute commitments after distinct-validator confirmation.

export type EvidenceSensitivity = 'public' | 'personal' | 'sensitive' | 'restricted'

export type EvidencePurpose =
  | 'public-participation'
  | 'validation'
  | 'dispute'
  | 'research'
  | 'owner-management'
  | 'unrelated'

export type EvidenceRequesterKind =
  | 'anonymous'
  | 'contributor'
  | 'validator'
  | 'authority'
  | 'owner'

export type EvidenceDisclosure =
  | 'none'
  | 'tier0-attribute-proof'
  | 'derived-rendition'
  | 'original'

export interface EvidenceAccessRequest {
  sensitivity: EvidenceSensitivity
  purpose: EvidencePurpose
  requesterKind: EvidenceRequesterKind
  /** Explicit consent from the uploader/subject for broader access. */
  consent: boolean
  /** Whether the requested object is the original upload, not a derived rendition. */
  original: boolean
}

export interface EvidenceAccessDecision {
  allowed: boolean
  disclosure: EvidenceDisclosure
  reasons: string[]
}

const BROAD_REQUESTERS: readonly EvidenceRequesterKind[] = ['owner', 'validator', 'authority']

/**
 * Evaluate whether a requester may access evidence and at what disclosure
 * level. Originals are never granted to anonymous public participation, always
 * require explicit consent (except the owner managing their own upload), and
 * restricted sensitivity is limited to legitimate authority requests.
 */
export function evaluateEvidenceAccess(
  request: EvidenceAccessRequest,
): EvidenceAccessDecision {
  const reasons: string[] = []

  if (request.purpose === 'unrelated') {
    return { allowed: false, disclosure: 'none', reasons: ['No legitimate purpose declared.'] }
  }
  if (request.purpose === 'owner-management' && request.requesterKind !== 'owner') {
    return {
      allowed: false,
      disclosure: 'none',
      reasons: ['owner-management purpose requires the requester to be the owner.'],
    }
  }

  if (!request.original) {
    if (request.sensitivity === 'public') {
      return {
        allowed: true,
        disclosure: 'derived-rendition',
        reasons: ['Derived rendition of public-sensitivity evidence is available.'],
      }
    }
    if (BROAD_REQUESTERS.includes(request.requesterKind)) {
      return {
        allowed: true,
        disclosure: 'derived-rendition',
        reasons: ['Derived rendition granted for a legitimate purpose.'],
      }
    }
    reasons.push('Default disclosure is Tier 0 attribute proof only; originals stay restricted.')
    return { allowed: true, disclosure: 'tier0-attribute-proof', reasons }
  }

  // Original upload access.
  if (request.requesterKind === 'anonymous') {
    reasons.push('Anonymous public participation never grants access to original uploads.')
    reasons.push('Default disclosure is Tier 0 attribute proof only.')
    return { allowed: false, disclosure: 'tier0-attribute-proof', reasons }
  }
  if (request.purpose === 'owner-management') {
    return {
      allowed: true,
      disclosure: 'original',
      reasons: ['Owner may access their own original upload.'],
    }
  }
  if (!request.consent) {
    reasons.push('Original access requires explicit consent.')
    reasons.push('Default disclosure is Tier 0 attribute proof only.')
    return { allowed: false, disclosure: 'tier0-attribute-proof', reasons }
  }
  if (request.sensitivity === 'restricted' && request.requesterKind !== 'authority') {
    reasons.push('Restricted-sensitivity originals require a legitimate authority request.')
    return { allowed: false, disclosure: 'tier0-attribute-proof', reasons }
  }
  if (request.sensitivity === 'sensitive' && !BROAD_REQUESTERS.includes(request.requesterKind)) {
    reasons.push('Sensitive-sensitivity originals require owner, validator or authority access.')
    return { allowed: false, disclosure: 'tier0-attribute-proof', reasons }
  }
  if (
    request.purpose === 'public-participation' &&
    request.sensitivity !== 'public' &&
    request.requesterKind !== 'owner'
  ) {
    reasons.push(
      'Public participation cannot unlock non-public original uploads; use a validation, dispute or owner purpose.',
    )
    return { allowed: false, disclosure: 'tier0-attribute-proof', reasons }
  }
  return {
    allowed: true,
    disclosure: 'original',
    reasons: ['Original access granted with consent, legitimate purpose and sensitivity policy.'],
  }
}
