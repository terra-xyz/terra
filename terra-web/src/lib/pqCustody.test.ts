import { describe, expect, it } from 'vitest'
import { x25519 } from '@noble/curves/ed25519'
import { bytesToHex } from './codec'
import {
  CUSTODIAN_SANITIZATION_STEPS,
  PQ_HYBRID_PUBLIC_KEY_BYTES,
  PQ_HYBRID_SECRET_BYTES,
  PQ_SHARD_THRESHOLD,
  PQ_SHARD_TOTAL,
  buildPqCustodyRegistrationPayload,
  decryptPqSecretFromRecovery,
  decryptPqSecretWithPrf,
  decryptShardFromGuardian,
  destroyPqCustodyRecord,
  encryptPqSecretForRecovery,
  encryptPqSecretWithPrf,
  encryptShardsForGuardians,
  generatePqHybridSecret,
  pqX25519PublicKey,
  reconstructPqSecretShamir,
  recoverPqHybridSecretFromGuardians,
  recoverPqHybridSecretFromRecovery,
  rewrapPqHybridSecret,
  splitPqHybridSecret,
  splitPqSecretShamir,
  unwrapPqHybridSecretFromPrf,
  wrapPqHybridSecret,
  zeroizePqSecret,
  type PqGuardianPublicKey,
  type PqGuardianSecretKey,
} from './pqCustody'

const prf = (fill: number) => new Uint8Array(32).fill(fill)

function makeRecipientPublicKeyHex(fill: number): string {
  return bytesToHex(new Uint8Array(PQ_HYBRID_PUBLIC_KEY_BYTES).fill(fill))
}

function makeGuardians(count = PQ_SHARD_TOTAL): {
  publicKeys: PqGuardianPublicKey[]
  secretKeys: PqGuardianSecretKey[]
} {
  const publicKeys: PqGuardianPublicKey[] = []
  const secretKeys: PqGuardianSecretKey[] = []
  for (let i = 0; i < count; i += 1) {
    const secretKey = new Uint8Array(x25519.utils.randomPrivateKey())
    const id = `guardian-${i + 1}`
    publicKeys.push({ id, publicKey: x25519.getPublicKey(secretKey) })
    secretKeys.push({ id, secretKey })
  }
  return { publicKeys, secretKeys }
}

describe('Q-037 PQ hybrid secret custody', () => {
  it('generates a 96-byte X25519MLKEM768 secret and rejects wrong lengths', () => {
    const a = generatePqHybridSecret()
    const b = generatePqHybridSecret()
    expect(PQ_HYBRID_SECRET_BYTES).toBe(96)
    expect(a).toHaveLength(96)
    expect(b).toHaveLength(96)
    expect(Array.from(a)).not.toEqual(Array.from(b))

    const parts = splitPqHybridSecret(a)
    expect(parts.mlKemSeed).toHaveLength(64)
    expect(parts.x25519Secret).toHaveLength(32)
    expect(pqX25519PublicKey(a)).toHaveLength(32)

    expect(() => splitPqHybridSecret(new Uint8Array(32))).toThrow(/96 bytes/i)
  })

  it('wraps the 96-byte secret with PRF/HKDF/AES-256-GCM and PBKDF2 recovery envelopes', async () => {
    const secret = generatePqHybridSecret()
    const secretHex = bytesToHex(secret)
    const prfEnvelope = await encryptPqSecretWithPrf(secret, prf(7))
    expect(prfEnvelope.scheme).toBe('webauthn-prf-aes-256-gcm')
    expect(prfEnvelope.ciphertextHex.length).toBeGreaterThan(96 * 2)
    expect(prfEnvelope.ciphertextHex).not.toContain(secretHex)
    expect(Array.from(await decryptPqSecretWithPrf(prfEnvelope, prf(7)))).toEqual(
      Array.from(secret),
    )
    await expect(decryptPqSecretWithPrf(prfEnvelope, prf(8))).rejects.toThrow(
      /decryption failed/i,
    )
    const tampered = {
      ...prfEnvelope,
      ciphertextHex:
        prfEnvelope.ciphertextHex.slice(0, -2) +
        (prfEnvelope.ciphertextHex.endsWith('00') ? '01' : '00'),
    }
    await expect(decryptPqSecretWithPrf(tampered, prf(7))).rejects.toThrow(
      /decryption failed/i,
    )

    const recovery = await encryptPqSecretForRecovery(secret, 'guardian recovery phrase', {
      iterations: 1000,
    })
    expect(recovery.scheme).toBe('recovery-pbkdf2-sha256-aes-256-gcm')
    expect(Array.from(await decryptPqSecretFromRecovery(recovery, 'guardian recovery phrase'))).toEqual(
      Array.from(secret),
    )
    await expect(decryptPqSecretFromRecovery(recovery, 'wrong phrase')).rejects.toThrow(
      /recovery failed/i,
    )
    await expect(encryptPqSecretWithPrf(new Uint8Array(32), prf(7))).rejects.toThrow(/96 bytes/i)
  })

  it('splits and reconstructs the 96-byte secret with RFC-003 3-of-5 Shamir shards', () => {
    expect(PQ_SHARD_THRESHOLD).toBe(3)
    expect(PQ_SHARD_TOTAL).toBe(5)
    const secret = generatePqHybridSecret()
    const shards = splitPqSecretShamir(secret, 3, 5)
    expect(shards).toHaveLength(5)
    expect(shards.map((s) => s.index)).toEqual([1, 2, 3, 4, 5])
    for (const shard of shards) {
      expect(shard.data).toHaveLength(96)
      expect(Array.from(shard.data)).not.toEqual(Array.from(secret))
    }

    for (const combo of [
      [0, 1, 2],
      [0, 2, 4],
      [1, 3, 4],
    ]) {
      const recovered = reconstructPqSecretShamir(
        combo.map((index) => shards[index]),
        3,
      )
      expect(Array.from(recovered)).toEqual(Array.from(secret))
    }
    expect(() => reconstructPqSecretShamir(shards.slice(0, 2), 3)).toThrow(
      /Insufficient shards/i,
    )
    expect(() =>
      reconstructPqSecretShamir([shards[0], shards[0], shards[1]], 3),
    ).toThrow(/distinct/i)
  })

  it('encrypts each guardian shard to its X25519 public key and recovers end-to-end', async () => {
    const secret = generatePqHybridSecret()
    const shards = splitPqSecretShamir(secret, 3, 5)
    const { publicKeys, secretKeys } = makeGuardians(5)
    const encryptedShards = await encryptShardsForGuardians(shards, publicKeys)
    expect(encryptedShards).toHaveLength(5)
    expect(encryptedShards.every((s) => s.scheme === 'x25519-hkdf-sha256-aes-256-gcm')).toBe(true)

    const serialized = JSON.stringify(encryptedShards)
    expect(serialized).not.toContain(bytesToHex(secret))
    for (const shard of shards) {
      expect(serialized).not.toContain(bytesToHex(shard.data))
    }

    // Any 3 guardians reconstruct; 2 are insufficient.
    const recovered = reconstructPqSecretShamir(
      await Promise.all(
        [encryptedShards[1], encryptedShards[3], encryptedShards[4]].map(async (envelope) => {
          const guardian = secretKeys.find((k) => k.id === envelope.guardianId)!
          return decryptShardFromGuardian(envelope, guardian)
        }),
      ),
      3,
    )
    expect(Array.from(recovered)).toEqual(Array.from(secret))

    // Wrong guardian key fails closed.
    await expect(
      decryptShardFromGuardian(encryptedShards[0], secretKeys[1]),
    ).rejects.toThrow(/Guardian shard decryption failed/i)
  })

  it('builds a full per-vault record with PRF, recovery, guardian recovery and public-key-only API payload', async () => {
    const secret = generatePqHybridSecret()
    const recipientPublicKeyHex = makeRecipientPublicKeyHex(0xab)
    const { publicKeys, secretKeys } = makeGuardians(5)
    const shards = splitPqSecretShamir(secret, 3, 5)
    const encryptedShards = await encryptShardsForGuardians(shards, publicKeys)
    const record = await wrapPqHybridSecret(secret, {
      vaultId: 'vault-lagos-001',
      recipientPublicKeyHex,
      prfOutput: prf(33),
      recoverySecret: 'correct horse battery staple',
      recoveryIterations: 1000,
      guardianShards: encryptedShards,
    })
    expect(record.status).toBe('active')
    expect(record.shardThreshold).toBe(3)
    expect(record.shardTotal).toBe(5)
    expect(record.recipientPublicKeyHex).toBe(recipientPublicKeyHex)

    expect(
      Array.from(await unwrapPqHybridSecretFromPrf(record, prf(33))),
    ).toEqual(Array.from(secret))
    expect(
      Array.from(
        await recoverPqHybridSecretFromRecovery(record, 'correct horse battery staple'),
      ),
    ).toEqual(Array.from(secret))
    expect(
      Array.from(
        await recoverPqHybridSecretFromGuardians(record, [secretKeys[0], secretKeys[2], secretKeys[4]]),
      ),
    ).toEqual(Array.from(secret))
    await expect(
      recoverPqHybridSecretFromGuardians(record, [secretKeys[0], secretKeys[1]]),
    ).rejects.toThrow(/Insufficient guardian shards/i)

    // API boundary: only the public key and public identifiers transit.
    const payload = buildPqCustodyRegistrationPayload({
      keyId: 'pq-vault-lagos-001',
      ownerWallet: 'owner-wallet-base58',
      record,
    })
    expect(Object.keys(payload).sort()).toEqual(
      ['algorithm_id', 'key_id', 'owner_wallet', 'public_key'].sort(),
    )
    expect(payload.algorithm_id).toBe(8)
    expect(payload.public_key).toBe(recipientPublicKeyHex)
    const body = JSON.stringify(payload)
    expect(body).not.toContain(bytesToHex(secret))
    for (const shard of shards) expect(body).not.toContain(bytesToHex(shard.data))
    expect(body).not.toContain(record.prfEnvelope.ciphertextHex)
    expect(body).not.toContain(record.recoveryEnvelope.ciphertextHex)
    expect(body).not.toContain(record.guardianShards[0].ciphertextHex)
  })

  it('rewraps to a new recipient public key and cryptographically destroys the old envelope and shards', async () => {
    const secret = generatePqHybridSecret()
    const originalCommitment = bytesToHex(secret)
    const oldGuardians = makeGuardians(5)
    const oldShards = splitPqSecretShamir(secret, 3, 5)
    const oldRecord = await wrapPqHybridSecret(secret, {
      vaultId: 'vault-rotate-001',
      recipientPublicKeyHex: makeRecipientPublicKeyHex(0x11),
      prfOutput: prf(41),
      recoverySecret: 'old recovery phrase',
      recoveryIterations: 1000,
      guardianShards: await encryptShardsForGuardians(oldShards, oldGuardians.publicKeys),
    })

    const newGuardians = makeGuardians(5)
    const newShards = splitPqSecretShamir(secret, 3, 5)
    const newEncrypted = await encryptShardsForGuardians(newShards, newGuardians.publicKeys)
    const liveSecret = new Uint8Array(secret)
    const { next, destroyed } = await rewrapPqHybridSecret(oldRecord, liveSecret, {
      recipientPublicKeyHex: makeRecipientPublicKeyHex(0x22),
      prfOutput: prf(42),
      recoverySecret: 'new recovery phrase',
      recoveryIterations: 1000,
      guardianShards: newEncrypted,
    })

    // Old secret was zeroized in memory and old envelope + all shards erased.
    expect(Array.from(liveSecret)).toEqual(new Array(96).fill(0))
    expect(destroyed.status).toBe('destroyed')
    expect(destroyed.prfEnvelope.ciphertextHex).toBe('')
    expect(destroyed.recoveryEnvelope.ciphertextHex).toBe('')
    expect(destroyed.guardianShards).toEqual([])
    expect(destroyed.tombstoneHash).toMatch(/^[0-9a-f]{64}$/)
    expect(destroyed.destroyedAt).toBeTruthy()
    await expect(
      unwrapPqHybridSecretFromPrf(destroyed, prf(41)),
    ).rejects.toThrow(/destroyed/i)

    // New record still opens with the new recipient envelope/shard set.
    expect(next.status).toBe('active')
    expect(next.recipientPublicKeyHex).toBe(makeRecipientPublicKeyHex(0x22))
    const restored = await recoverPqHybridSecretFromRecovery(next, 'new recovery phrase')
    expect(bytesToHex(restored)).toBe(originalCommitment)
    const fromGuardians = await recoverPqHybridSecretFromGuardians(next, [
      newGuardians.secretKeys[0],
      newGuardians.secretKeys[1],
      newGuardians.secretKeys[2],
    ])
    expect(bytesToHex(fromGuardians)).toBe(originalCommitment)
    expect(next.secretCommitmentHex).toBe(oldRecord.secretCommitmentHex)
    expect(CUSTODIAN_SANITIZATION_STEPS.length).toBeGreaterThanOrEqual(5)
  })

  it('zeroizes secrets and produces a mirror tombstone on destruction', async () => {
    const secret = generatePqHybridSecret()
    const guardians = makeGuardians(5)
    const shards = splitPqSecretShamir(secret, 3, 5)
    const record = await wrapPqHybridSecret(secret, {
      vaultId: 'vault-destroy-001',
      recipientPublicKeyHex: makeRecipientPublicKeyHex(0x33),
      prfOutput: prf(51),
      recoverySecret: 'recovery phrase',
      recoveryIterations: 1000,
      guardianShards: await encryptShardsForGuardians(shards, guardians.publicKeys),
    })
    zeroizePqSecret(secret)
    expect(Array.from(secret)).toEqual(new Array(96).fill(0))
    const destroyed = await destroyPqCustodyRecord(record)
    expect(destroyed.status).toBe('destroyed')
    expect(destroyed.guardianShards).toHaveLength(0)
    expect(destroyed.tombstoneHash).toHaveLength(64)
    expect(() =>
      buildPqCustodyRegistrationPayload({
        keyId: 'destroyed',
        ownerWallet: 'owner',
        record: destroyed,
      }),
    ).toThrow(/Destroyed custody records/i)
  })
})
