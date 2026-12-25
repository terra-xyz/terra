import { describe, expect, it } from 'vitest'
import { evaluateEvidenceAccess, type EvidenceAccessRequest } from './evidenceAccess'

function request(overrides: Partial<EvidenceAccessRequest> = {}): EvidenceAccessRequest {
  return {
    sensitivity: 'personal',
    purpose: 'public-participation',
    requesterKind: 'anonymous',
    consent: false,
    original: true,
    ...overrides,
  }
}

describe('evidence access policy', () => {
  it('never lets anonymous public participation read original uploads', () => {
    const decision = evaluateEvidenceAccess(request())
    expect(decision.allowed).toBe(false)
    expect(decision.disclosure).toBe('tier0-attribute-proof')
    expect(decision.reasons.join(' ')).toMatch(/never grants access to original/i)

    const publicOriginal = evaluateEvidenceAccess(
      request({ sensitivity: 'public', consent: true }),
    )
    expect(publicOriginal.allowed).toBe(false)
    expect(publicOriginal.disclosure).toBe('tier0-attribute-proof')
  })

  it('requires explicit consent and a legitimate purpose for original access', () => {
    const noConsent = evaluateEvidenceAccess(
      request({ requesterKind: 'validator', purpose: 'validation', consent: false }),
    )
    expect(noConsent.allowed).toBe(false)
    expect(noConsent.disclosure).toBe('tier0-attribute-proof')
    expect(noConsent.reasons.join(' ')).toMatch(/requires explicit consent/i)

    const granted = evaluateEvidenceAccess(
      request({ requesterKind: 'validator', purpose: 'validation', consent: true }),
    )
    expect(granted.allowed).toBe(true)
    expect(granted.disclosure).toBe('original')
  })

  it('lets owners manage their own original even without separate consent', () => {
    const owner = evaluateEvidenceAccess(
      request({ requesterKind: 'owner', purpose: 'owner-management', consent: false }),
    )
    expect(owner.allowed).toBe(true)
    expect(owner.disclosure).toBe('original')

    const impersonator = evaluateEvidenceAccess(
      request({ requesterKind: 'contributor', purpose: 'owner-management' }),
    )
    expect(impersonator.allowed).toBe(false)
    expect(impersonator.disclosure).toBe('none')
  })

  it('restricts sensitive and restricted originals to legitimate broad requesters', () => {
    const sensitiveContributor = evaluateEvidenceAccess(
      request({
        requesterKind: 'contributor',
        purpose: 'validation',
        consent: true,
        sensitivity: 'sensitive',
      }),
    )
    expect(sensitiveContributor.allowed).toBe(false)
    expect(sensitiveContributor.disclosure).toBe('tier0-attribute-proof')

    const restrictedValidator = evaluateEvidenceAccess(
      request({
        requesterKind: 'validator',
        purpose: 'validation',
        consent: true,
        sensitivity: 'restricted',
      }),
    )
    expect(restrictedValidator.allowed).toBe(false)

    const restrictedAuthority = evaluateEvidenceAccess(
      request({
        requesterKind: 'authority',
        purpose: 'dispute',
        consent: true,
        sensitivity: 'restricted',
      }),
    )
    expect(restrictedAuthority.allowed).toBe(true)
    expect(restrictedAuthority.disclosure).toBe('original')
  })

  it('denies unrelated purposes and defaults derived renditions to Tier 0 for non-public sensitivity', () => {
    const unrelated = evaluateEvidenceAccess(
      request({ requesterKind: 'validator', purpose: 'unrelated', consent: true }),
    )
    expect(unrelated.allowed).toBe(false)
    expect(unrelated.disclosure).toBe('none')

    const publicDerived = evaluateEvidenceAccess(
      request({ sensitivity: 'public', original: false }),
    )
    expect(publicDerived.allowed).toBe(true)
    expect(publicDerived.disclosure).toBe('derived-rendition')

    const personalDerived = evaluateEvidenceAccess(request({ original: false }))
    expect(personalDerived.allowed).toBe(true)
    expect(personalDerived.disclosure).toBe('tier0-attribute-proof')
  })
})
