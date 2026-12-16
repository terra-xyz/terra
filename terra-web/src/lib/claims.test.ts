import { describe, expect, it } from 'vitest'
import {
  claimEvidenceManifestPda,
  claimPda,
  claimReviewPda,
  claimStatusLabel,
  evidenceArtifactPda,
  evidencePda,
  evidenceTypeForFile,
  explorerAddressUrl,
  explorerTxUrl,
  isClaimOpen,
  prepareClaimDraft,
  regionFromBytes,
  regionToBytes,
  shortAddress,
  validateClaimRing,
} from './claims'
import { PublicKey } from '@solana/web3.js'

const SQUARE: [number, number][] = [
  [11.501, 3.847],
  [11.502, 3.847],
  [11.502, 3.848],
  [11.501, 3.848],
]

describe('claims board helpers', () => {
  it('encodes and decodes two-letter regions', () => {
    expect(regionToBytes('cm')).toEqual([67, 77])
    expect(regionToBytes('C')).toEqual([67, 0])
    expect(regionFromBytes([67, 77])).toBe('CM')
    expect(regionFromBytes([0, 0])).toBe('')
  })

  it('labels claim statuses and defines open statuses', () => {
    expect(claimStatusLabel(0)).toBe('Pending review')
    expect(claimStatusLabel(1)).toBe('Pending quorum')
    expect(claimStatusLabel(2)).toBe('Verified')
    expect(claimStatusLabel(3)).toBe('Rejected')
    expect(isClaimOpen(0)).toBe(true)
    expect(isClaimOpen(1)).toBe(true)
    expect(isClaimOpen(2)).toBe(false)
  })

  it('validates parcel polygons and rejects too few points', () => {
    expect(validateClaimRing(SQUARE)).toEqual({ ok: true })
    expect(validateClaimRing(SQUARE.slice(0, 2)).ok).toBe(false)
  })

  it('derives deterministic claim drafts, PDAs and statement hashes', async () => {
    const a = await prepareClaimDraft({
      label: 'Soa Plot 1',
      region: 'CM',
      ring: SQUARE,
      now: 1_700_000_000_000,
    })
    const b = await prepareClaimDraft({
      label: 'Soa Plot 1',
      region: 'CM',
      ring: SQUARE,
      now: 1_700_000_000_000,
    })
    expect(a.claimAddress).toBe(b.claimAddress)
    expect(a.parcelAddress).toBe(b.parcelAddress)
    expect(a.statementHashHex).toBe(b.statementHashHex)
    expect(a.region).toBe('CM')
    expect(a.parcelName).toBe('Soa Plot 1 · CM')
    expect(a.claimAddress).toBe(claimPda(new PublicKey(a.parcelAddress), a.claimId).toBase58())
    expect(a.claimIdHex).toHaveLength(64)
    expect(a.geometryHashHex).toHaveLength(64)

    const later = await prepareClaimDraft({
      label: 'Soa Plot 1',
      region: 'CM',
      ring: SQUARE,
      now: 1_700_000_000_001,
    })
    expect(later.parcelAddress).toBe(a.parcelAddress)
    expect(later.claimAddress).not.toBe(a.claimAddress)
  })

  it('parts input and throws on invalid claim drafts', async () => {
    await expect(
      prepareClaimDraft({ label: '', region: 'CM', ring: SQUARE, now: 1 }),
    ).rejects.toThrow(/label/i)
    await expect(
      prepareClaimDraft({ label: 'X', region: 'CAM', ring: SQUARE, now: 1 }),
    ).rejects.toThrow(/region/i)
    await expect(
      prepareClaimDraft({ label: 'X', region: 'CM', ring: SQUARE.slice(0, 2), now: 1 }),
    ).rejects.toThrow(/corners/i)
  })

  it('maps evidence files, evidence PDAs, explorer links and short addresses', () => {
    expect(evidenceTypeForFile({ type: 'image/jpeg', name: 'photo.jpg' })).toBe(1)
    expect(evidenceTypeForFile({ type: 'application/pdf', name: 'deed.pdf' })).toBe(3)
    const claim = new PublicKey(new Uint8Array(32).fill(7))
    expect(claimReviewPda(claim, claim).toBase58()).toBe(claimReviewPda(claim, claim).toBase58())
    const other = new PublicKey(new Uint8Array(32).fill(8))
    expect(claimReviewPda(claim, other).toBase58()).not.toBe(claimReviewPda(claim, claim).toBase58())
    expect(evidencePda(claim, 0).toBase58()).toBe(evidencePda(claim, 0).toBase58())
    expect(evidencePda(claim, 1).toBase58()).not.toBe(evidencePda(claim, 0).toBase58())
    const manifest = claimEvidenceManifestPda(claim, claim, 0)
    expect(manifest.toBase58()).toBe(claimEvidenceManifestPda(claim, claim, 0).toBase58())
    expect(claimEvidenceManifestPda(claim, claim, 1).toBase58()).not.toBe(manifest.toBase58())
    expect(claimEvidenceManifestPda(claim, other, 0).toBase58()).not.toBe(manifest.toBase58())
    expect(evidenceArtifactPda(manifest, 0).toBase58()).toBe(evidenceArtifactPda(manifest, 0).toBase58())
    expect(evidenceArtifactPda(manifest, 1).toBase58()).not.toBe(evidenceArtifactPda(manifest, 0).toBase58())
    expect(explorerAddressUrl('11111111111111111111111111111111')).toContain('explorer.solana.com/address/')
    expect(explorerTxUrl('sig')).toBe('https://explorer.solana.com/tx/sig?cluster=devnet')
    expect(shortAddress('abcdefghijklmnopqrstuvwxyz', 4, 4)).toBe('abcd…wxyz')
  })
})
