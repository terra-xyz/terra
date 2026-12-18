import { describe, expect, it } from 'vitest'
import { verifyOfflineCredential, verifyOfflinePresentation } from './offlineBundle'
import {
  createOfflineDemoPresentation,
  mergeOfflineQueueJson,
  offlineConflictExample,
  offlineSyncItemsToInputs,
  parseOfflinePresentationJson,
  parseOfflineSyncQueueJson,
} from './offlineWorkspace'

describe('offline identity workspace helpers', () => {
  it('builds a verifiable local credential and presentation with JSON round-trip', async () => {
    const demo = await createOfflineDemoPresentation({
      nowSeconds: 1_800_000_000,
      issuer: 'Test Issuer',
      domain: 'campus',
      jurisdiction: 'CM',
      assurance: 'A2',
      expiresInHours: 24,
    })
    expect(demo.presentationHashHex).toHaveLength(64)
    expect(verifyOfflineCredential(demo.presentation.credential, demo.issuerPublicKeyHex)).toBe(true)
    expect(
      verifyOfflinePresentation(demo.presentation, {
        nowSeconds: 1_800_000_010,
        sensitivity: 'high',
      }).valid,
    ).toBe(true)
    const parsed = parseOfflinePresentationJson(demo.presentationJson)
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.credential.claims.issuer).toBe('Test Issuer')
    }
  })

  it('rejects malformed presentation JSON and missing fields', () => {
    expect(parseOfflinePresentationJson('').ok).toBe(false)
    expect(parseOfflinePresentationJson('{bad').ok).toBe(false)
    expect(parseOfflinePresentationJson('{"version":1}').ok).toBe(false)
    expect(parseOfflinePresentationJson(JSON.stringify({ version: 2 })).ok).toBe(false)
  })

  it('parses sync queues and reports nonce mismatch + double-enrollment without overwrite', () => {
    const example = offlineConflictExample()
    expect(parseOfflineSyncQueueJson(example.localJson).ok).toBe(true)
    expect(parseOfflineSyncQueueJson('{}').ok).toBe(false)
    const result = mergeOfflineQueueJson(example.localJson, example.remoteJson)
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect(result.value.conflictsDetected).toBeGreaterThanOrEqual(2)
      expect(result.value.conflicts.length).toBeGreaterThanOrEqual(2)
      expect(result.value.conflicts.some((item) => item.conflictReason?.includes('nonce'))).toBe(true)
      expect(
        result.value.conflicts.some((item) => item.conflictReason?.includes('double-enrollment')),
      ).toBe(true)
      // Both conflicting nonce variants remain represented (append-only, no overwrite).
      const wallets = new Set(result.value.merged.map((item) => item.id))
      expect(wallets.has('local-1')).toBe(true)
      expect(wallets.has('remote-2')).toBe(true)
      const inputs = offlineSyncItemsToInputs(result.value.merged)
      expect(inputs).toHaveLength(result.value.merged.length)
      expect(inputs[0]).not.toHaveProperty('id')
      expect(inputs[0]).not.toHaveProperty('status')
    }
    expect(mergeOfflineQueueJson('[]', 'not-json').ok).toBe(false)
  })
})
