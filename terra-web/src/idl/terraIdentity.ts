/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/terra_identity_program.json`.
 */
export type TerraIdentityProgram = {
  "address": "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p",
  "metadata": {
    "name": "terraIdentityProgram",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Terra Identity program — PEOPLE domain (identity, succession, guardianship)"
  },
  "instructions": [
    {
      "name": "acceptPersonhoodAdmin",
      "discriminator": [
        183,
        96,
        222,
        6,
        123,
        233,
        233,
        245
      ],
      "accounts": [
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "transfer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  100,
                  109,
                  105,
                  110,
                  95,
                  116,
                  114,
                  97,
                  110,
                  115,
                  102,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "newAdmin",
          "writable": true,
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "acceptPrivateAgreement",
      "docs": [
        "Accept a proposed private agreement. Only party_b may accept."
      ],
      "discriminator": [
        234,
        76,
        186,
        245,
        212,
        70,
        147,
        0
      ],
      "accounts": [
        {
          "name": "agreement",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  118,
                  97,
                  116,
                  101,
                  95,
                  97,
                  103,
                  114,
                  101,
                  101,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "agreement.partyA",
                "account": "privateAgreement"
              },
              {
                "kind": "account",
                "path": "agreement.partyB",
                "account": "privateAgreement"
              },
              {
                "kind": "account",
                "path": "agreement.agreementHash",
                "account": "privateAgreement"
              }
            ]
          }
        },
        {
          "name": "partyB",
          "writable": true,
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "addIdentityWallet",
      "docs": [
        "Add a delegated wallet to an identity (primary admin only). One person",
        "can hold many wallets without fragmenting identity, credentials or",
        "parcel history."
      ],
      "discriminator": [
        153,
        4,
        12,
        241,
        159,
        119,
        205,
        123
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "binding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121,
                  95,
                  119,
                  97,
                  108,
                  108,
                  101,
                  116,
                  95,
                  98,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "wallet"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "wallet",
          "type": "pubkey"
        },
        {
          "name": "role",
          "type": "u8"
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "addInstitutionalMember",
      "discriminator": [
        119,
        33,
        216,
        103,
        31,
        158,
        62,
        58
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "applyMemberPqRotation",
      "docs": [
        "Activate a pending member PQ rotation after the 72 h timelock and",
        "member consent. The rotation record is never closed."
      ],
      "discriminator": [
        225,
        89,
        44,
        253,
        24,
        12,
        149,
        58
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "rotation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              },
              {
                "kind": "arg",
                "path": "newKeyHash"
              }
            ]
          }
        },
        {
          "name": "caller",
          "docs": [
            "Anyone may apply a consented, matured rotation; rent remains with the",
            "append-only rotation record."
          ],
          "signer": true
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        },
        {
          "name": "newKeyHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "applyPqRotation",
      "discriminator": [
        32,
        56,
        169,
        86,
        185,
        176,
        64,
        117
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "pqRotation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  113,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              }
            ]
          }
        },
        {
          "name": "caller",
          "docs": [
            "Anyone may apply a matured rotation; receives the rent refund."
          ],
          "writable": true,
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "attestPersonhood",
      "discriminator": [
        56,
        197,
        168,
        156,
        217,
        134,
        153,
        198
      ],
      "accounts": [
        {
          "name": "issuerAccount",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  105,
                  115,
                  115,
                  117,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "issuer"
              }
            ]
          }
        },
        {
          "name": "issuer",
          "signer": true
        },
        {
          "name": "identity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "docs": [
            "Primary admin or a delegated operator wallet. Delegated wallets pass",
            "their `IdentityWalletBinding` in `remaining_accounts`."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "attestation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "domain"
              },
              {
                "kind": "arg",
                "path": "scope"
              }
            ]
          }
        },
        {
          "name": "nullifierAccount",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  110,
                  117,
                  108,
                  108,
                  105,
                  102,
                  105,
                  101,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "domain"
              },
              {
                "kind": "arg",
                "path": "scope"
              },
              {
                "kind": "arg",
                "path": "nullifier"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "domain",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "nullifier",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "credentialHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "bindIdentity",
      "discriminator": [
        233,
        223,
        188,
        85,
        140,
        1,
        204,
        196
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "arg",
                "path": "identityHash"
              }
            ]
          }
        },
        {
          "name": "primaryBinding",
          "docs": [
            "The signer's own binding; makes the primary admin an ordinary binding",
            "so every authorization path is uniform."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121,
                  95,
                  119,
                  97,
                  108,
                  108,
                  101,
                  116,
                  95,
                  98,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "account",
                "path": "primaryAdmin"
              }
            ]
          }
        },
        {
          "name": "primaryAdmin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "identityHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "recovery",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "cancelMemberPqRotation",
      "docs": [
        "Cancel a pending member PQ rotation before activation."
      ],
      "discriminator": [
        236,
        48,
        116,
        156,
        120,
        176,
        252,
        119
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "rotation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              },
              {
                "kind": "arg",
                "path": "newKeyHash"
              }
            ]
          }
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        },
        {
          "name": "newKeyHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "cancelPersonhoodAdminTransfer",
      "discriminator": [
        37,
        72,
        42,
        15,
        106,
        212,
        237,
        188
      ],
      "accounts": [
        {
          "name": "registry",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "transfer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  100,
                  109,
                  105,
                  110,
                  95,
                  116,
                  114,
                  97,
                  110,
                  115,
                  102,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "cancelPqRotation",
      "discriminator": [
        30,
        80,
        147,
        137,
        224,
        247,
        24,
        86
      ],
      "accounts": [
        {
          "name": "identity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "pqRotation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  113,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "docs": [
            "Owner or recovery authority of the identity."
          ],
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "cancelSuccession",
      "discriminator": [
        206,
        172,
        126,
        132,
        252,
        50,
        143,
        214
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "succession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  117,
                  99,
                  99,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "succession.identity",
                "account": "succession"
              },
              {
                "kind": "account",
                "path": "succession.successor",
                "account": "succession"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "claimSuccession",
      "discriminator": [
        90,
        253,
        80,
        136,
        147,
        71,
        124,
        7
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "succession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  117,
                  99,
                  99,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "succession.identity",
                "account": "succession"
              },
              {
                "kind": "account",
                "path": "succession.successor",
                "account": "succession"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "consentMemberPqRotation",
      "docs": [
        "Member co-signs a pending rotation with the new ML-DSA key's",
        "proof-of-possession digest. Required for activation."
      ],
      "discriminator": [
        249,
        212,
        54,
        100,
        42,
        54,
        195,
        233
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "rotation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "account",
                "path": "member"
              },
              {
                "kind": "arg",
                "path": "newKeyHash"
              }
            ]
          }
        },
        {
          "name": "member",
          "docs": [
            "The member wallet (classical co-sign); the new ML-DSA key's",
            "proof-of-possession is bound through `consent_digest`."
          ],
          "signer": true
        }
      ],
      "args": [
        {
          "name": "newKeyHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "consentDigest",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "createInstitutionalIdentity",
      "discriminator": [
        243,
        17,
        109,
        16,
        220,
        90,
        118,
        232
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "arg",
                "path": "identityHash"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "name",
          "type": "string"
        },
        {
          "name": "identityHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "requiredSignatures",
          "type": "u8"
        }
      ]
    },
    {
      "name": "createPrivateAgreement",
      "docs": [
        "Propose a private bilateral agreement. party_a (signer) proposes to",
        "party_b; only hashes are stored on-chain."
      ],
      "discriminator": [
        190,
        72,
        133,
        187,
        196,
        163,
        48,
        158
      ],
      "accounts": [
        {
          "name": "agreement",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  118,
                  97,
                  116,
                  101,
                  95,
                  97,
                  103,
                  114,
                  101,
                  101,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "partyA"
              },
              {
                "kind": "arg",
                "path": "partyB"
              },
              {
                "kind": "arg",
                "path": "agreementHash"
              }
            ]
          }
        },
        {
          "name": "partyA",
          "writable": true,
          "signer": true
        },
        {
          "name": "partyB"
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "partyB",
          "type": "pubkey"
        },
        {
          "name": "agreementHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "termsHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "evidenceHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "scopeNotes",
          "type": "string"
        }
      ]
    },
    {
      "name": "endorseClaim",
      "discriminator": [
        248,
        77,
        159,
        187,
        82,
        35,
        148,
        217
      ],
      "accounts": [
        {
          "name": "fromIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "toIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "toIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "parameters",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  112,
                  97,
                  114,
                  97,
                  109,
                  101,
                  116,
                  101,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "budget",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  108,
                  97,
                  116,
                  105,
                  111,
                  110,
                  115,
                  104,
                  105,
                  112,
                  95,
                  98,
                  117,
                  100,
                  103,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity"
              }
            ]
          }
        },
        {
          "name": "edge",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "claim",
          "type": "pubkey"
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "endorseSuccession",
      "discriminator": [
        70,
        125,
        62,
        184,
        108,
        245,
        74,
        100
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "succession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  117,
                  99,
                  99,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "succession.identity",
                "account": "succession"
              },
              {
                "kind": "account",
                "path": "succession.successor",
                "account": "succession"
              }
            ]
          }
        },
        {
          "name": "validator",
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "executePrivateAgreement",
      "docs": [
        "Execute an accepted private agreement. Both parties must sign."
      ],
      "discriminator": [
        82,
        153,
        163,
        222,
        4,
        45,
        94,
        105
      ],
      "accounts": [
        {
          "name": "agreement",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  118,
                  97,
                  116,
                  101,
                  95,
                  97,
                  103,
                  114,
                  101,
                  101,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "agreement.partyA",
                "account": "privateAgreement"
              },
              {
                "kind": "account",
                "path": "agreement.partyB",
                "account": "privateAgreement"
              },
              {
                "kind": "account",
                "path": "agreement.agreementHash",
                "account": "privateAgreement"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "executeRevokeGuardianship",
      "discriminator": [
        119,
        219,
        6,
        116,
        49,
        3,
        167,
        203
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "newAdmin",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "initPersonhoodParameters",
      "discriminator": [
        182,
        35,
        201,
        197,
        207,
        131,
        132,
        77
      ],
      "accounts": [
        {
          "name": "registry",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "parameters",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  112,
                  97,
                  114,
                  97,
                  109,
                  101,
                  116,
                  101,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "initPersonhoodRegistry",
      "discriminator": [
        111,
        217,
        49,
        83,
        48,
        231,
        4,
        178
      ],
      "accounts": [
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "institutionalSign",
      "discriminator": [
        248,
        203,
        74,
        227,
        184,
        237,
        133,
        55
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "institutionalSignature",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  115,
                  105,
                  103,
                  110,
                  97,
                  116,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "actionHash"
              }
            ]
          }
        },
        {
          "name": "member",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "actionHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "institutionalSignChecked",
      "docs": [
        "Institutional signing path that checks the member's registered PQ key",
        "is active (not suspended) on-chain."
      ],
      "discriminator": [
        19,
        33,
        62,
        12,
        198,
        238,
        80,
        172
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "institutionalSignature",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  115,
                  105,
                  103,
                  110,
                  97,
                  116,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "actionHash"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "account",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "member",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "actionHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "introduce",
      "discriminator": [
        199,
        239,
        30,
        138,
        178,
        72,
        2,
        183
      ],
      "accounts": [
        {
          "name": "fromIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "toIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "toIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "parameters",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  112,
                  97,
                  114,
                  97,
                  109,
                  101,
                  116,
                  101,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "budget",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  108,
                  97,
                  116,
                  105,
                  111,
                  110,
                  115,
                  104,
                  105,
                  112,
                  95,
                  98,
                  117,
                  100,
                  103,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity"
              }
            ]
          }
        },
        {
          "name": "edge",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "migrateIdentityPq",
      "discriminator": [
        126,
        69,
        238,
        236,
        156,
        255,
        172,
        141
      ],
      "accounts": [
        {
          "name": "identity",
          "docs": [
            "Loaded unchecked: legacy accounts are shorter than the current",
            "`Identity` layout and would fail Anchor deserialization. The",
            "handler validates discriminator + primary admin against the raw prefix",
            "(layout is append-only) before reallocating."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "arg",
                "path": "identityHash"
              }
            ]
          }
        },
        {
          "name": "primaryAdmin",
          "docs": [
            "Identity primary admin; pays the rent top-up for the appended bytes."
          ],
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "identityHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "registerMemberPqKey",
      "docs": [
        "Register a member's initial PQ public key commitment (Q-039).",
        "Idempotent for identical bytes; a different key is a conflict — rotate",
        "through the timelocked two-party path instead."
      ],
      "discriminator": [
        172,
        243,
        114,
        210,
        75,
        75,
        0,
        217
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "account",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "member",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "algorithmId",
          "type": "u8"
        },
        {
          "name": "keyHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "registerPersonhoodIssuer",
      "discriminator": [
        250,
        30,
        253,
        160,
        72,
        106,
        32,
        98
      ],
      "accounts": [
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "issuerAccount",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  105,
                  115,
                  115,
                  117,
                  101,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "issuer"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "issuer",
          "type": "pubkey"
        },
        {
          "name": "name",
          "type": "string"
        },
        {
          "name": "jurisdiction",
          "type": {
            "array": [
              "u8",
              2
            ]
          }
        }
      ]
    },
    {
      "name": "reinstateMemberPqKey",
      "docs": [
        "Reinstate a suspended member PQ key (non-terminal suspension)."
      ],
      "discriminator": [
        135,
        105,
        198,
        115,
        139,
        171,
        190,
        38
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "rejectIntroduction",
      "discriminator": [
        196,
        192,
        132,
        111,
        87,
        221,
        34,
        204
      ],
      "accounts": [
        {
          "name": "fromIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "toIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "toIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "edge",
          "writable": true
        },
        {
          "name": "signer",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "removeInstitutionalMember",
      "discriminator": [
        238,
        61,
        74,
        242,
        33,
        210,
        134,
        16
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "renewPersonhoodAttestation",
      "discriminator": [
        161,
        76,
        22,
        8,
        86,
        215,
        87,
        233
      ],
      "accounts": [
        {
          "name": "issuerAccount",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  105,
                  115,
                  115,
                  117,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "issuer"
              }
            ]
          }
        },
        {
          "name": "issuer",
          "signer": true
        },
        {
          "name": "attestation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "attestation.identity",
                "account": "scopedPersonhoodAttestation"
              },
              {
                "kind": "arg",
                "path": "domain"
              },
              {
                "kind": "arg",
                "path": "scope"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "domain",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "credentialHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "requestCourtGuardianship",
      "discriminator": [
        161,
        23,
        136,
        8,
        139,
        232,
        131,
        106
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "succession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  117,
                  99,
                  99,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "successor"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "successor",
          "type": "pubkey"
        },
        {
          "name": "graceSecs",
          "type": "i64"
        },
        {
          "name": "requiredValidations",
          "type": "u8"
        },
        {
          "name": "validators",
          "type": {
            "array": [
              "pubkey",
              8
            ]
          }
        },
        {
          "name": "caseHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "scopeNotes",
          "type": "string"
        }
      ]
    },
    {
      "name": "requestPqRotation",
      "discriminator": [
        107,
        222,
        154,
        202,
        233,
        170,
        75,
        79
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "pqRotation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  113,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              }
            ]
          }
        },
        {
          "name": "primaryAdmin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "newRoot",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "newEpoch",
          "type": "u64"
        }
      ]
    },
    {
      "name": "requestSuccession",
      "discriminator": [
        239,
        203,
        74,
        151,
        24,
        159,
        159,
        84
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "succession",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  115,
                  117,
                  99,
                  99,
                  101,
                  115,
                  115,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "successor"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "successor",
          "type": "pubkey"
        },
        {
          "name": "kind",
          "type": "u8"
        },
        {
          "name": "graceSecs",
          "type": "i64"
        },
        {
          "name": "requiredValidations",
          "type": "u8"
        },
        {
          "name": "validators",
          "type": {
            "array": [
              "pubkey",
              8
            ]
          }
        }
      ]
    },
    {
      "name": "revokeGuardianship",
      "discriminator": [
        168,
        87,
        239,
        39,
        65,
        0,
        155,
        201
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "revoker",
          "signer": true
        },
        {
          "name": "newAdmin"
        }
      ],
      "args": [
        {
          "name": "newAdmin",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "revokeIdentityWallet",
      "docs": [
        "Revoke a delegated wallet (primary admin only). The primary admin",
        "binding itself cannot be revoked here; use succession/guardianship."
      ],
      "discriminator": [
        36,
        41,
        171,
        190,
        43,
        19,
        97,
        213
      ],
      "accounts": [
        {
          "name": "identity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "binding",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121,
                  95,
                  119,
                  97,
                  108,
                  108,
                  101,
                  116,
                  95,
                  98,
                  105,
                  110,
                  100,
                  105,
                  110,
                  103
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "wallet"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "wallet",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "revokeInstitutionalIdentity",
      "discriminator": [
        33,
        248,
        139,
        10,
        78,
        181,
        104,
        235
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "revokePersonhoodAttestation",
      "discriminator": [
        54,
        246,
        212,
        210,
        184,
        41,
        124,
        165
      ],
      "accounts": [
        {
          "name": "identity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "attestation",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "domain"
              },
              {
                "kind": "arg",
                "path": "scope"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "domain",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "revokePrivateAgreement",
      "docs": [
        "Revoke a private agreement before acceptance. Either party may revoke."
      ],
      "discriminator": [
        58,
        85,
        69,
        16,
        48,
        235,
        231,
        115
      ],
      "accounts": [
        {
          "name": "agreement",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  105,
                  118,
                  97,
                  116,
                  101,
                  95,
                  97,
                  103,
                  114,
                  101,
                  101,
                  109,
                  101,
                  110,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "agreement.partyA",
                "account": "privateAgreement"
              },
              {
                "kind": "account",
                "path": "agreement.partyB",
                "account": "privateAgreement"
              },
              {
                "kind": "account",
                "path": "agreement.agreementHash",
                "account": "privateAgreement"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "revokeRelationship",
      "discriminator": [
        32,
        212,
        32,
        93,
        29,
        52,
        193,
        7
      ],
      "accounts": [
        {
          "name": "fromIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "toIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "toIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "edge",
          "writable": true
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "action",
          "type": "u8"
        },
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "rotateMemberPqKey",
      "docs": [
        "Authority initiates a two-party timelocked PQ key rotation (Q-039):",
        "old-key-hash -> new-key-hash with a reason code and 72 h timelock."
      ],
      "discriminator": [
        23,
        83,
        173,
        75,
        156,
        181,
        197,
        38
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "rotation",
          "docs": [
            "Append-only rotation record PDA. Never closed."
          ],
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121,
                  95,
                  114,
                  111,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              },
              {
                "kind": "arg",
                "path": "newKeyHash"
              }
            ]
          }
        },
        {
          "name": "authority",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        },
        {
          "name": "oldKeyHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "newKeyHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "newAlgorithmId",
          "type": "u8"
        },
        {
          "name": "reasonCode",
          "type": "u8"
        }
      ]
    },
    {
      "name": "setInstitutionalThreshold",
      "docs": [
        "Authority-only: change how many distinct member signatures an",
        "institutional action needs. Bounded by the current member count."
      ],
      "discriminator": [
        77,
        223,
        79,
        247,
        55,
        177,
        135,
        81
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "requiredSignatures",
          "type": "u8"
        }
      ]
    },
    {
      "name": "setPersonhoodIssuerStatus",
      "discriminator": [
        214,
        23,
        253,
        114,
        67,
        238,
        254,
        78
      ],
      "accounts": [
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "issuerAccount",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  105,
                  115,
                  115,
                  117,
                  101,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "issuer"
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "issuer",
          "type": "pubkey"
        },
        {
          "name": "status",
          "type": "u8"
        }
      ]
    },
    {
      "name": "suspendInstitutionalIdentity",
      "discriminator": [
        122,
        136,
        67,
        25,
        236,
        177,
        185,
        216
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": []
    },
    {
      "name": "suspendMemberPqKey",
      "docs": [
        "Emergency, non-terminal suspension of a member PQ key. Blocks new",
        "attestations immediately; historical signatures still verify."
      ],
      "discriminator": [
        210,
        54,
        193,
        112,
        150,
        19,
        118,
        161
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "memberPqKey",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  109,
                  101,
                  109,
                  98,
                  101,
                  114,
                  95,
                  112,
                  113,
                  95,
                  107,
                  101,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "member"
              }
            ]
          }
        },
        {
          "name": "authority",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "member",
          "type": "pubkey"
        },
        {
          "name": "reasonCode",
          "type": "u8"
        }
      ]
    },
    {
      "name": "transferPersonhoodAdmin",
      "discriminator": [
        146,
        189,
        139,
        90,
        55,
        120,
        43,
        17
      ],
      "accounts": [
        {
          "name": "registry",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "transfer",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  100,
                  109,
                  105,
                  110,
                  95,
                  116,
                  114,
                  97,
                  110,
                  115,
                  102,
                  101,
                  114
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "writable": true,
          "signer": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "newAdmin",
          "type": "pubkey"
        }
      ]
    },
    {
      "name": "updatePersonhoodParameters",
      "discriminator": [
        111,
        213,
        247,
        164,
        77,
        180,
        95,
        79
      ],
      "accounts": [
        {
          "name": "registry",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  114,
                  101,
                  103,
                  105,
                  115,
                  116,
                  114,
                  121
                ]
              }
            ]
          }
        },
        {
          "name": "parameters",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  112,
                  97,
                  114,
                  97,
                  109,
                  101,
                  116,
                  101,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "admin",
          "signer": true
        }
      ],
      "args": [
        {
          "name": "maxIntroductionsPerEpoch",
          "type": "u16"
        },
        {
          "name": "maxEndorsementsPerEpoch",
          "type": "u16"
        },
        {
          "name": "maxVerificationsPerEpoch",
          "type": "u16"
        },
        {
          "name": "maxRelationshipAgeSecs",
          "type": "i64"
        },
        {
          "name": "defaultRelationshipExpirySecs",
          "type": "i64"
        }
      ]
    },
    {
      "name": "verifyClaim",
      "discriminator": [
        35,
        121,
        58,
        82,
        51,
        132,
        99,
        113
      ],
      "accounts": [
        {
          "name": "fromIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "toIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "toIdentity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "signer",
          "writable": true,
          "signer": true
        },
        {
          "name": "parameters",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  112,
                  97,
                  114,
                  97,
                  109,
                  101,
                  116,
                  101,
                  114,
                  115
                ]
              }
            ]
          }
        },
        {
          "name": "budget",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  114,
                  101,
                  108,
                  97,
                  116,
                  105,
                  111,
                  110,
                  115,
                  104,
                  105,
                  112,
                  95,
                  98,
                  117,
                  100,
                  103,
                  101,
                  116
                ]
              },
              {
                "kind": "account",
                "path": "fromIdentity"
              }
            ]
          }
        },
        {
          "name": "edge",
          "writable": true
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "claim",
          "type": "pubkey"
        },
        {
          "name": "evidenceManifest",
          "type": "pubkey"
        },
        {
          "name": "expiresAt",
          "type": "i64"
        }
      ]
    },
    {
      "name": "verifyInstitutionalSignature",
      "discriminator": [
        173,
        29,
        243,
        181,
        54,
        184,
        1,
        252
      ],
      "accounts": [
        {
          "name": "institutionalIdentity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity.identityHash",
                "account": "institutionalIdentity"
              }
            ]
          }
        },
        {
          "name": "institutionalSignature",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  110,
                  115,
                  116,
                  105,
                  116,
                  117,
                  116,
                  105,
                  111,
                  110,
                  97,
                  108,
                  95,
                  115,
                  105,
                  103,
                  110,
                  97,
                  116,
                  117,
                  114,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "institutionalIdentity"
              },
              {
                "kind": "arg",
                "path": "actionHash"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "actionHash",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    },
    {
      "name": "verifyLegacyPersonhood",
      "discriminator": [
        117,
        76,
        103,
        60,
        85,
        25,
        155,
        93
      ],
      "accounts": [
        {
          "name": "issuerAccount",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  105,
                  115,
                  115,
                  117,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "issuerAccount.issuer",
                "account": "personhoodIssuer"
              }
            ]
          }
        },
        {
          "name": "identity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "attestation",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              }
            ]
          }
        },
        {
          "name": "nullifierAccount",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  110,
                  117,
                  108,
                  108,
                  105,
                  102,
                  105,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "attestation.nullifier",
                "account": "personhoodAttestation"
              }
            ]
          }
        }
      ],
      "args": []
    },
    {
      "name": "verifyPersonhood",
      "discriminator": [
        164,
        119,
        199,
        126,
        141,
        110,
        235,
        179
      ],
      "accounts": [
        {
          "name": "issuerAccount",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  105,
                  115,
                  115,
                  117,
                  101,
                  114
                ]
              },
              {
                "kind": "account",
                "path": "issuerAccount.issuer",
                "account": "personhoodIssuer"
              }
            ]
          }
        },
        {
          "name": "identity",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  105,
                  100,
                  101,
                  110,
                  116,
                  105,
                  116,
                  121
                ]
              },
              {
                "kind": "account",
                "path": "identity.identityHash",
                "account": "identity"
              }
            ]
          }
        },
        {
          "name": "attestation",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  101,
                  114,
                  115,
                  111,
                  110,
                  104,
                  111,
                  111,
                  100,
                  95,
                  97,
                  116,
                  116,
                  101,
                  115,
                  116,
                  97,
                  116,
                  105,
                  111,
                  110
                ]
              },
              {
                "kind": "account",
                "path": "identity"
              },
              {
                "kind": "arg",
                "path": "domain"
              },
              {
                "kind": "arg",
                "path": "scope"
              }
            ]
          }
        },
        {
          "name": "nullifierAccount",
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  110,
                  117,
                  108,
                  108,
                  105,
                  102,
                  105,
                  101,
                  114
                ]
              },
              {
                "kind": "arg",
                "path": "domain"
              },
              {
                "kind": "arg",
                "path": "scope"
              },
              {
                "kind": "account",
                "path": "attestation.nullifier",
                "account": "scopedPersonhoodAttestation"
              }
            ]
          }
        }
      ],
      "args": [
        {
          "name": "domain",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        },
        {
          "name": "scope",
          "type": {
            "array": [
              "u8",
              32
            ]
          }
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "identity",
      "discriminator": [
        58,
        132,
        5,
        12,
        176,
        164,
        85,
        112
      ]
    },
    {
      "name": "identityWalletBinding",
      "discriminator": [
        183,
        225,
        137,
        107,
        29,
        102,
        250,
        111
      ]
    },
    {
      "name": "institutionalIdentity",
      "discriminator": [
        16,
        195,
        74,
        158,
        105,
        206,
        33,
        215
      ]
    },
    {
      "name": "institutionalSignature",
      "discriminator": [
        95,
        142,
        123,
        53,
        141,
        159,
        147,
        109
      ]
    },
    {
      "name": "memberPqKey",
      "discriminator": [
        167,
        201,
        113,
        84,
        41,
        85,
        95,
        196
      ]
    },
    {
      "name": "memberPqKeyRotation",
      "discriminator": [
        79,
        247,
        68,
        107,
        216,
        85,
        167,
        186
      ]
    },
    {
      "name": "personhoodAdminTransfer",
      "discriminator": [
        41,
        148,
        210,
        200,
        214,
        252,
        98,
        215
      ]
    },
    {
      "name": "personhoodAttestation",
      "discriminator": [
        133,
        103,
        115,
        254,
        161,
        136,
        144,
        234
      ]
    },
    {
      "name": "personhoodIssuer",
      "discriminator": [
        47,
        92,
        9,
        25,
        45,
        93,
        41,
        39
      ]
    },
    {
      "name": "personhoodNullifier",
      "discriminator": [
        14,
        225,
        191,
        128,
        104,
        214,
        45,
        89
      ]
    },
    {
      "name": "personhoodParameters",
      "discriminator": [
        123,
        2,
        254,
        82,
        141,
        231,
        231,
        84
      ]
    },
    {
      "name": "personhoodRegistry",
      "discriminator": [
        198,
        131,
        43,
        16,
        152,
        196,
        142,
        16
      ]
    },
    {
      "name": "pqRotation",
      "discriminator": [
        137,
        13,
        201,
        103,
        173,
        47,
        202,
        181
      ]
    },
    {
      "name": "privateAgreement",
      "discriminator": [
        183,
        102,
        158,
        211,
        241,
        49,
        247,
        119
      ]
    },
    {
      "name": "relationshipBudget",
      "discriminator": [
        9,
        84,
        3,
        226,
        63,
        66,
        253,
        95
      ]
    },
    {
      "name": "relationshipEdge",
      "discriminator": [
        58,
        95,
        224,
        226,
        229,
        160,
        98,
        206
      ]
    },
    {
      "name": "scopedNullifier",
      "discriminator": [
        112,
        183,
        128,
        220,
        129,
        130,
        166,
        27
      ]
    },
    {
      "name": "scopedPersonhoodAttestation",
      "discriminator": [
        185,
        133,
        65,
        52,
        201,
        130,
        249,
        200
      ]
    },
    {
      "name": "succession",
      "discriminator": [
        51,
        87,
        221,
        243,
        105,
        19,
        68,
        109
      ]
    }
  ],
  "events": [
    {
      "name": "claimEndorsed",
      "discriminator": [
        121,
        150,
        55,
        225,
        93,
        205,
        24,
        59
      ]
    },
    {
      "name": "claimVerificationRecorded",
      "discriminator": [
        66,
        36,
        83,
        7,
        144,
        226,
        56,
        76
      ]
    },
    {
      "name": "courtGuardianshipRequested",
      "discriminator": [
        140,
        90,
        60,
        187,
        33,
        145,
        99,
        93
      ]
    },
    {
      "name": "guardianshipRevocationRequested",
      "discriminator": [
        78,
        209,
        237,
        197,
        250,
        152,
        126,
        7
      ]
    },
    {
      "name": "guardianshipRevoked",
      "discriminator": [
        128,
        41,
        40,
        28,
        37,
        45,
        126,
        221
      ]
    },
    {
      "name": "identityBound",
      "discriminator": [
        183,
        169,
        144,
        11,
        110,
        67,
        103,
        46
      ]
    },
    {
      "name": "identityWalletAdded",
      "discriminator": [
        227,
        62,
        223,
        165,
        46,
        248,
        62,
        86
      ]
    },
    {
      "name": "identityWalletRevoked",
      "discriminator": [
        34,
        34,
        194,
        170,
        134,
        221,
        124,
        148
      ]
    },
    {
      "name": "institutionalIdentityCreated",
      "discriminator": [
        247,
        161,
        189,
        179,
        147,
        165,
        83,
        110
      ]
    },
    {
      "name": "institutionalIdentityRevoked",
      "discriminator": [
        20,
        225,
        104,
        188,
        187,
        146,
        189,
        36
      ]
    },
    {
      "name": "institutionalIdentitySuspended",
      "discriminator": [
        151,
        246,
        65,
        47,
        245,
        154,
        82,
        184
      ]
    },
    {
      "name": "institutionalMemberAdded",
      "discriminator": [
        70,
        131,
        245,
        42,
        244,
        91,
        129,
        52
      ]
    },
    {
      "name": "institutionalMemberRemoved",
      "discriminator": [
        50,
        21,
        208,
        97,
        223,
        167,
        136,
        21
      ]
    },
    {
      "name": "institutionalSigned",
      "discriminator": [
        18,
        233,
        178,
        213,
        115,
        28,
        79,
        76
      ]
    },
    {
      "name": "institutionalThresholdUpdated",
      "discriminator": [
        91,
        60,
        60,
        114,
        121,
        246,
        222,
        77
      ]
    },
    {
      "name": "introductionRejected",
      "discriminator": [
        176,
        232,
        101,
        157,
        219,
        173,
        101,
        199
      ]
    },
    {
      "name": "memberPqKeyRegistered",
      "discriminator": [
        185,
        127,
        160,
        191,
        52,
        97,
        54,
        46
      ]
    },
    {
      "name": "memberPqKeyReinstated",
      "discriminator": [
        129,
        21,
        52,
        128,
        1,
        95,
        146,
        194
      ]
    },
    {
      "name": "memberPqKeyRotated",
      "discriminator": [
        94,
        130,
        186,
        197,
        145,
        197,
        178,
        165
      ]
    },
    {
      "name": "memberPqKeyRotationActivated",
      "discriminator": [
        233,
        89,
        234,
        99,
        16,
        145,
        89,
        192
      ]
    },
    {
      "name": "memberPqKeyRotationCancelled",
      "discriminator": [
        96,
        67,
        4,
        26,
        207,
        94,
        36,
        217
      ]
    },
    {
      "name": "memberPqKeyRotationConsented",
      "discriminator": [
        98,
        188,
        179,
        22,
        171,
        88,
        34,
        207
      ]
    },
    {
      "name": "memberPqKeyRotationRequested",
      "discriminator": [
        80,
        85,
        142,
        4,
        69,
        151,
        2,
        40
      ]
    },
    {
      "name": "memberPqKeySuspended",
      "discriminator": [
        253,
        99,
        206,
        161,
        51,
        222,
        111,
        226
      ]
    },
    {
      "name": "personhoodAdminTransferCancelled",
      "discriminator": [
        139,
        10,
        201,
        101,
        34,
        16,
        26,
        92
      ]
    },
    {
      "name": "personhoodAdminTransferRequested",
      "discriminator": [
        55,
        204,
        49,
        112,
        124,
        205,
        35,
        88
      ]
    },
    {
      "name": "personhoodAdminTransferred",
      "discriminator": [
        29,
        185,
        96,
        245,
        16,
        12,
        223,
        76
      ]
    },
    {
      "name": "personhoodAttestationRenewed",
      "discriminator": [
        85,
        219,
        255,
        254,
        133,
        245,
        218,
        18
      ]
    },
    {
      "name": "personhoodAttestationRevoked",
      "discriminator": [
        251,
        113,
        116,
        174,
        19,
        231,
        48,
        65
      ]
    },
    {
      "name": "personhoodAttested",
      "discriminator": [
        58,
        7,
        64,
        92,
        141,
        226,
        44,
        180
      ]
    },
    {
      "name": "personhoodIssuerRegistered",
      "discriminator": [
        99,
        91,
        14,
        102,
        72,
        163,
        161,
        243
      ]
    },
    {
      "name": "personhoodIssuerStatusChanged",
      "discriminator": [
        82,
        175,
        207,
        196,
        5,
        175,
        127,
        209
      ]
    },
    {
      "name": "personhoodParametersUpdated",
      "discriminator": [
        219,
        12,
        99,
        12,
        89,
        36,
        68,
        167
      ]
    },
    {
      "name": "personhoodRegistryInitialized",
      "discriminator": [
        82,
        100,
        14,
        229,
        59,
        128,
        92,
        20
      ]
    },
    {
      "name": "pqRotationApplied",
      "discriminator": [
        207,
        114,
        164,
        8,
        9,
        228,
        67,
        186
      ]
    },
    {
      "name": "pqRotationCancelled",
      "discriminator": [
        245,
        213,
        170,
        206,
        12,
        86,
        133,
        199
      ]
    },
    {
      "name": "pqRotationRequested",
      "discriminator": [
        82,
        212,
        87,
        225,
        99,
        49,
        100,
        183
      ]
    },
    {
      "name": "privateAgreementAccepted",
      "discriminator": [
        153,
        169,
        246,
        9,
        12,
        21,
        19,
        89
      ]
    },
    {
      "name": "privateAgreementCreated",
      "discriminator": [
        15,
        249,
        191,
        229,
        98,
        196,
        240,
        183
      ]
    },
    {
      "name": "privateAgreementExecuted",
      "discriminator": [
        74,
        90,
        213,
        29,
        68,
        145,
        84,
        241
      ]
    },
    {
      "name": "privateAgreementRevoked",
      "discriminator": [
        27,
        159,
        247,
        169,
        8,
        238,
        42,
        21
      ]
    },
    {
      "name": "relationshipIntroduced",
      "discriminator": [
        65,
        72,
        242,
        85,
        207,
        99,
        248,
        43
      ]
    },
    {
      "name": "relationshipRevoked",
      "discriminator": [
        245,
        105,
        123,
        226,
        40,
        130,
        70,
        191
      ]
    },
    {
      "name": "successionCancelled",
      "discriminator": [
        67,
        67,
        101,
        243,
        100,
        8,
        158,
        53
      ]
    },
    {
      "name": "successionClaimed",
      "discriminator": [
        27,
        211,
        3,
        154,
        93,
        191,
        66,
        212
      ]
    },
    {
      "name": "successionEndorsed",
      "discriminator": [
        207,
        163,
        114,
        67,
        56,
        134,
        119,
        241
      ]
    },
    {
      "name": "successionRequested",
      "discriminator": [
        212,
        119,
        41,
        85,
        179,
        61,
        206,
        98
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "emptyIdentityHash",
      "msg": "Identity hash is required"
    },
    {
      "code": 6001,
      "name": "emptyRecovery",
      "msg": "Recovery wallet is required"
    },
    {
      "code": 6002,
      "name": "emptySuccessor",
      "msg": "Successor wallet is required"
    },
    {
      "code": 6003,
      "name": "invalidSuccessionKind",
      "msg": "Invalid succession kind"
    },
    {
      "code": 6004,
      "name": "successorIsOwner",
      "msg": "Successor must differ from the current primary admin"
    },
    {
      "code": 6005,
      "name": "notAuthorized",
      "msg": "Not authorized to perform this action"
    },
    {
      "code": 6006,
      "name": "notValidator",
      "msg": "Signing wallet is not a declared validator for this succession"
    },
    {
      "code": 6007,
      "name": "validatorOwnsAsset",
      "msg": "A validator cannot be the owner of the asset being validated"
    },
    {
      "code": 6008,
      "name": "successionAlreadyEffective",
      "msg": "Succession has already become effective"
    },
    {
      "code": 6009,
      "name": "validationLimitReached",
      "msg": "No more validators may endorse this succession (limit reached)"
    },
    {
      "code": 6010,
      "name": "notSuccessor",
      "msg": "Only the named successor may claim this succession"
    },
    {
      "code": 6011,
      "name": "successionNotYetEffective",
      "msg": "Succession is not yet effective"
    },
    {
      "code": 6012,
      "name": "insufficientValidations",
      "msg": "Succession requires validator endorsements before it can be claimed"
    },
    {
      "code": 6013,
      "name": "attestationMismatch",
      "msg": "Attestation does not belong to this parcel"
    },
    {
      "code": 6014,
      "name": "identityMismatch",
      "msg": "Identity owner does not match the parcel owner"
    },
    {
      "code": 6015,
      "name": "notOwner",
      "msg": "Only the current authority can perform this action"
    },
    {
      "code": 6016,
      "name": "invalidThreshold",
      "msg": "Required threshold exceeds the number of validators"
    },
    {
      "code": 6017,
      "name": "emptyCaseHash",
      "msg": "Court case hash is required"
    },
    {
      "code": 6018,
      "name": "notesTooLong",
      "msg": "Notes exceed the maximum length of 128"
    },
    {
      "code": 6019,
      "name": "guardianshipGraceTooShort",
      "msg": "Guardianship grace period is below the 90-day minimum"
    },
    {
      "code": 6020,
      "name": "guardianshipThresholdTooLow",
      "msg": "Guardianship requires at least 3 validator endorsements"
    },
    {
      "code": 6021,
      "name": "noProposalFound",
      "msg": "No proposal found"
    },
    {
      "code": 6022,
      "name": "guardianshipAlreadyActive",
      "msg": "A revocation request is already pending for this identity"
    },
    {
      "code": 6023,
      "name": "settlementNotYetEffective",
      "msg": "Settlement not yet effective"
    },
    {
      "code": 6024,
      "name": "parcelDataTooShort",
      "msg": "Parcel account data is too short for deserialization"
    },
    {
      "code": 6025,
      "name": "parcelDeserializeFailed",
      "msg": "Failed to deserialize parcel account data"
    },
    {
      "code": 6026,
      "name": "parcelOwnerMismatch",
      "msg": "Parcel owner does not match the identity owner"
    },
    {
      "code": 6027,
      "name": "alreadyEndorsed",
      "msg": "This validator has already endorsed this succession"
    },
    {
      "code": 6028,
      "name": "duplicateValidator",
      "msg": "Duplicate validator in the declared validator set"
    },
    {
      "code": 6029,
      "name": "institutionalIdentityExists"
    },
    {
      "code": 6030,
      "name": "institutionalNotActive"
    },
    {
      "code": 6031,
      "name": "notInstitutionalMember"
    },
    {
      "code": 6032,
      "name": "notInstitutionalAuthority"
    },
    {
      "code": 6033,
      "name": "insufficientInstitutionalSignatures"
    },
    {
      "code": 6034,
      "name": "alreadySigned"
    },
    {
      "code": 6035,
      "name": "tooManyMembers"
    },
    {
      "code": 6036,
      "name": "invalidInstitutionalThreshold"
    },
    {
      "code": 6037,
      "name": "pqKeysetRootInvalid"
    },
    {
      "code": 6038,
      "name": "recoveryCannotSelfAssign",
      "msg": "Recovery wallet cannot assign the primary admin role to itself"
    },
    {
      "code": 6039,
      "name": "pqRotationNotReady",
      "msg": "PQ keyset rotation timelock has not elapsed"
    },
    {
      "code": 6040,
      "name": "pqRotationEpochMismatch",
      "msg": "PQ rotation epoch must equal the current epoch plus one"
    },
    {
      "code": 6041,
      "name": "pqRotationRootUnchanged",
      "msg": "PQ rotation root must differ from the current root"
    },
    {
      "code": 6042,
      "name": "invalidInstitutionalSignature"
    },
    {
      "code": 6043,
      "name": "emptyPersonhoodIssuerName"
    },
    {
      "code": 6044,
      "name": "invalidPersonhoodIssuerStatus"
    },
    {
      "code": 6045,
      "name": "personhoodIssuerNotActive"
    },
    {
      "code": 6046,
      "name": "personhoodIssuerRevoked"
    },
    {
      "code": 6047,
      "name": "emptyPersonhoodNullifier"
    },
    {
      "code": 6048,
      "name": "emptyPersonhoodCredentialHash"
    },
    {
      "code": 6049,
      "name": "personhoodNullifierAlreadyUsed"
    },
    {
      "code": 6050,
      "name": "personhoodNullifierMismatch"
    },
    {
      "code": 6051,
      "name": "personhoodAlreadyAttested"
    },
    {
      "code": 6052,
      "name": "personhoodAttestationRevoked"
    },
    {
      "code": 6053,
      "name": "invalidPersonhoodExpiry"
    },
    {
      "code": 6054,
      "name": "personhoodAttestationExpired"
    },
    {
      "code": 6055,
      "name": "emptyPersonhoodScope"
    },
    {
      "code": 6056,
      "name": "personhoodTransferNotReady"
    },
    {
      "code": 6057,
      "name": "invalidPersonhoodParameters"
    },
    {
      "code": 6058,
      "name": "invalidRelationshipAction"
    },
    {
      "code": 6059,
      "name": "selfRelationshipEdge"
    },
    {
      "code": 6060,
      "name": "invalidRelationshipClaim"
    },
    {
      "code": 6061,
      "name": "invalidRelationshipEvidence"
    },
    {
      "code": 6062,
      "name": "invalidRelationshipExpiry"
    },
    {
      "code": 6063,
      "name": "relationshipExpired"
    },
    {
      "code": 6064,
      "name": "relationshipRevoked"
    },
    {
      "code": 6065,
      "name": "relationshipCapReached"
    },
    {
      "code": 6066,
      "name": "notRelationshipParty"
    },
    {
      "code": 6067,
      "name": "invalidWalletRole"
    },
    {
      "code": 6068,
      "name": "walletBindingExpired"
    },
    {
      "code": 6069,
      "name": "walletBindingRevoked"
    },
    {
      "code": 6070,
      "name": "cannotRevokePrimaryAdmin"
    },
    {
      "code": 6071,
      "name": "walletAlreadyBound"
    },
    {
      "code": 6072,
      "name": "walletNotBound"
    },
    {
      "code": 6073,
      "name": "tooManyIdentityWallets"
    },
    {
      "code": 6074,
      "name": "memberPqKeyAlreadyRegistered"
    },
    {
      "code": 6075,
      "name": "memberPqKeyNotRegistered"
    },
    {
      "code": 6076,
      "name": "invalidMemberPqKeyHash"
    },
    {
      "code": 6077,
      "name": "invalidMemberPqAlgorithm"
    },
    {
      "code": 6078,
      "name": "invalidMemberPqReasonCode"
    },
    {
      "code": 6079,
      "name": "memberPqKeyRotationPending"
    },
    {
      "code": 6080,
      "name": "memberPqKeyRotationNotReady"
    },
    {
      "code": 6081,
      "name": "memberPqKeyRotationNotConsented"
    },
    {
      "code": 6082,
      "name": "memberPqKeyRotationAlreadyConsented"
    },
    {
      "code": 6083,
      "name": "memberPqKeySuspended"
    },
    {
      "code": 6084,
      "name": "memberPqKeyRotationNotPending"
    },
    {
      "code": 6085,
      "name": "notMemberPqKeyAuthority"
    },
    {
      "code": 6086,
      "name": "emptyAgreementHash"
    },
    {
      "code": 6087,
      "name": "partiesMustDiffer"
    },
    {
      "code": 6088,
      "name": "invalidPrivateAgreementStatus"
    },
    {
      "code": 6089,
      "name": "notCounterparty"
    },
    {
      "code": 6090,
      "name": "notAgreementParty"
    },
    {
      "code": 6091,
      "name": "agreementAlreadyFinalized"
    },
    {
      "code": 6092,
      "name": "agreementNotAccepted"
    },
    {
      "code": 6093,
      "name": "bothPartiesMustSign"
    },
    {
      "code": 6094,
      "name": "agreementNotesTooLong"
    }
  ],
  "types": [
    {
      "name": "claimEndorsed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "edge",
            "type": "pubkey"
          },
          {
            "name": "fromIdentity",
            "type": "pubkey"
          },
          {
            "name": "toIdentity",
            "type": "pubkey"
          },
          {
            "name": "claim",
            "type": "pubkey"
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "claimVerificationRecorded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "edge",
            "type": "pubkey"
          },
          {
            "name": "fromIdentity",
            "type": "pubkey"
          },
          {
            "name": "toIdentity",
            "type": "pubkey"
          },
          {
            "name": "claim",
            "type": "pubkey"
          },
          {
            "name": "evidenceManifest",
            "type": "pubkey"
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "courtGuardianshipRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "successor",
            "type": "pubkey"
          },
          {
            "name": "graceSecs",
            "type": "i64"
          },
          {
            "name": "required",
            "type": "u8"
          },
          {
            "name": "count",
            "type": "u8"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          },
          {
            "name": "caseHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "scopeNotes",
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "guardianshipRevocationRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "previousGuardian",
            "type": "pubkey"
          },
          {
            "name": "newAdmin",
            "type": "pubkey"
          },
          {
            "name": "requestedBy",
            "type": "pubkey"
          },
          {
            "name": "revokeAfter",
            "type": "i64"
          },
          {
            "name": "blockTime",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "guardianshipRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "previousGuardian",
            "type": "pubkey"
          },
          {
            "name": "newAdmin",
            "type": "pubkey"
          },
          {
            "name": "revokedBy",
            "type": "pubkey"
          },
          {
            "name": "blockTime",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "identity",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identityHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "primaryAdmin",
            "docs": [
              "The root authority wallet. Additional wallets act through",
              "`IdentityWalletBinding`; this wallet is the one that can add or revoke",
              "bindings and rotate the root authority (succession/guardianship)."
            ],
            "type": "pubkey"
          },
          {
            "name": "recovery",
            "type": "pubkey"
          },
          {
            "name": "parcelCount",
            "type": "u16"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          },
          {
            "name": "pendingRevocation",
            "type": "bool"
          },
          {
            "name": "pendingNewAdmin",
            "type": "pubkey"
          },
          {
            "name": "revokeAfter",
            "type": "i64"
          },
          {
            "name": "pqKeysetRoot",
            "docs": [
              "32-byte Merkle root over the identity's multi-scheme PQ keyset.",
              "On-chain commitment; full public keys live off-chain in signed manifests."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "pqKeysetEpoch",
            "docs": [
              "Monotonic rotation counter for the PQ keyset."
            ],
            "type": "u64"
          },
          {
            "name": "walletCount",
            "docs": [
              "Number of active `IdentityWalletBinding` accounts (the primary admin",
              "binding counts as one). Bounded by `MAX_IDENTITY_WALLETS`."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "identityBound",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "identityHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "primaryAdmin",
            "type": "pubkey"
          },
          {
            "name": "recovery",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "identityWalletAdded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "wallet",
            "type": "pubkey"
          },
          {
            "name": "role",
            "type": "u8"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "addedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "identityWalletBinding",
      "docs": [
        "Authorization record linking a wallet to an identity. One person can hold",
        "many wallets without fragmenting identity, credentials, reputation or",
        "parcel history.",
        "",
        "PDA: `[\"identity_wallet_binding\", identity, wallet]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "docs": [
              "Canonical `Identity` PDA this wallet acts for."
            ],
            "type": "pubkey"
          },
          {
            "name": "admin",
            "docs": [
              "Primary admin in force when this binding was granted. Rotating the",
              "primary admin (succession/guardianship) invalidates every older",
              "delegated binding; the new admin re-grants them explicitly."
            ],
            "type": "pubkey"
          },
          {
            "name": "wallet",
            "docs": [
              "Authorized wallet."
            ],
            "type": "pubkey"
          },
          {
            "name": "role",
            "docs": [
              "0 = primary admin, 1 = operator (may sign protocol actions),",
              "2 = read-only (presentation/verification only)."
            ],
            "type": "u8"
          },
          {
            "name": "addedAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "docs": [
              "0 = no expiry; otherwise a session-key expiry (unix seconds)."
            ],
            "type": "i64"
          },
          {
            "name": "revokedAt",
            "docs": [
              "0 = active; non-zero = revoked unix timestamp."
            ],
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "identityWalletRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "wallet",
            "type": "pubkey"
          },
          {
            "name": "revokedBy",
            "type": "pubkey"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "institutionalIdentity",
      "docs": [
        "Institutional identity — represents a government agency, company, or",
        "other organisation that interacts with the protocol through an",
        "authorized member set rather than a single individual wallet.",
        "",
        "PDA: `[\"institutional_identity\", name.as_bytes()]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "name",
            "docs": [
              "Human-readable institution name (e.g. \"Ministry of Lands\")."
            ],
            "type": "string"
          },
          {
            "name": "identityHash",
            "docs": [
              "Hash of the institutional credential / charter document."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "authorityWallet",
            "docs": [
              "Primary authority wallet — can add/remove members and rotate status."
            ],
            "type": "pubkey"
          },
          {
            "name": "members",
            "docs": [
              "Authorized member wallets (default-padded slots; zero = empty)."
            ],
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "memberCount",
            "docs": [
              "Number of non-default members."
            ],
            "type": "u8"
          },
          {
            "name": "requiredSignatures",
            "docs": [
              "Threshold of distinct member signatures required for an institutional action."
            ],
            "type": "u8"
          },
          {
            "name": "status",
            "docs": [
              "ACTIVE, SUSPENDED, REVOKED."
            ],
            "type": "u8"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "institutionalIdentityCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "authorityWallet",
            "type": "pubkey"
          },
          {
            "name": "requiredSignatures",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "institutionalIdentityRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "revokedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "institutionalIdentitySuspended",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "suspendedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "institutionalMemberAdded",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "addedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "institutionalMemberRemoved",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "removedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "institutionalSignature",
      "docs": [
        "Record of institutional signatures on a specific action. One account",
        "per (institutional_identity, action_hash) accumulates member signatures",
        "until the threshold is met.",
        "",
        "PDA: `[\"institutional_signature\", institutional_identity.key(), action_hash]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "docs": [
              "The institutional identity that authorized the signature."
            ],
            "type": "pubkey"
          },
          {
            "name": "actionHash",
            "docs": [
              "Hash of the action / payload that was signed."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "signerWallets",
            "docs": [
              "Member wallets that have signed (default-padded slots; zero = empty)."
            ],
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "signerCount",
            "docs": [
              "Number of distinct members that have signed."
            ],
            "type": "u8"
          },
          {
            "name": "signedAt",
            "docs": [
              "Unix timestamp when the last signature was recorded."
            ],
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "institutionalSigned",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "actionHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "signaturesCount",
            "type": "u8"
          },
          {
            "name": "required",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "institutionalThresholdUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "previous",
            "type": "u8"
          },
          {
            "name": "requiredSignatures",
            "type": "u8"
          },
          {
            "name": "updatedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "introductionRejected",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "edge",
            "type": "pubkey"
          },
          {
            "name": "fromIdentity",
            "type": "pubkey"
          },
          {
            "name": "toIdentity",
            "type": "pubkey"
          },
          {
            "name": "rejectedBy",
            "type": "pubkey"
          },
          {
            "name": "rejectedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKey",
      "docs": [
        "Per-member PQ public key commitment for institutional identity members.",
        "Enables key rotation without removing/re-adding the member (Q-039).",
        "",
        "Only the SHA-256 of the member's ML-DSA public key lives on-chain",
        "(`algorithm_id || key_hash`); full public keys and historical keys live in",
        "the API/mirror so the 1,232-byte Solana transaction limit is never exceeded.",
        "",
        "PDA: `[\"member_pq_key\", institutional_identity, member_wallet]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "docs": [
              "The institutional identity this member belongs to."
            ],
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "docs": [
              "The member wallet whose PQ key this is."
            ],
            "type": "pubkey"
          },
          {
            "name": "algorithmId",
            "docs": [
              "ML-DSA algorithm id (`1` = 44, `2` = 65, `3` = 87)."
            ],
            "type": "u8"
          },
          {
            "name": "keyHash",
            "docs": [
              "SHA-256 of the canonical ML-DSA public key bytes."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "keyVersion",
            "docs": [
              "Key version — incremented on every activation. Signatures reference",
              "the version that created them so old signatures remain verifiable."
            ],
            "type": "u64"
          },
          {
            "name": "status",
            "docs": [
              "`member_pq_status::{ACTIVE,SUSPENDED}`. Suspension is non-terminal."
            ],
            "type": "u8"
          },
          {
            "name": "pendingRotation",
            "docs": [
              "New key hash of the single pending two-party rotation, or zero."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "suspendedAt",
            "docs": [
              "Unix timestamp when the current key was suspended (0 while active)."
            ],
            "type": "i64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRegistered",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "algorithmId",
            "type": "u8"
          },
          {
            "name": "keyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "keyVersion",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyReinstated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "reinstatedBy",
            "type": "pubkey"
          },
          {
            "name": "reinstatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRotated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "rotatedBy",
            "type": "pubkey"
          },
          {
            "name": "keyVersion",
            "type": "u64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRotation",
      "docs": [
        "Append-only audit record for one two-party member PQ-key rotation (Q-039).",
        "",
        "Created by `rotate_member_pq_key` (institution authority) and never",
        "closed. It records old/new key hashes, initiator, reason code, timelock,",
        "member proof-of-possession consent digest, and activation status so old",
        "keys remain non-repudiably linked to their successor forever.",
        "",
        "PDA: `[\"member_pq_key_rotation\", institutional_identity, member, new_key_hash]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "previousKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "newKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "previousKeyVersion",
            "type": "u64"
          },
          {
            "name": "newKeyVersion",
            "type": "u64"
          },
          {
            "name": "algorithmId",
            "docs": [
              "Algorithm id of the replacement key."
            ],
            "type": "u8"
          },
          {
            "name": "reasonCode",
            "docs": [
              "`member_pq_reason::*`."
            ],
            "type": "u8"
          },
          {
            "name": "requestedBy",
            "docs": [
              "Institution authority wallet that initiated the rotation."
            ],
            "type": "pubkey"
          },
          {
            "name": "requestedAt",
            "type": "i64"
          },
          {
            "name": "effectiveAt",
            "docs": [
              "`requested_at + MEMBER_PQ_ROTATION_DELAY_SECS` (72 h)."
            ],
            "type": "i64"
          },
          {
            "name": "consentDigest",
            "docs": [
              "SHA-256 digest of the member's new-key ML-DSA proof-of-possession",
              "signature over the rotation consent message. Zero until consented."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "consentedBy",
            "docs": [
              "Member wallet that co-signed consent (default until consented)."
            ],
            "type": "pubkey"
          },
          {
            "name": "consentedAt",
            "type": "i64"
          },
          {
            "name": "appliedAt",
            "docs": [
              "Unix timestamp of activation (0 until applied)."
            ],
            "type": "i64"
          },
          {
            "name": "cancelledAt",
            "docs": [
              "Unix timestamp of cancellation (0 unless cancelled)."
            ],
            "type": "i64"
          },
          {
            "name": "status",
            "docs": [
              "`member_pq_rotation_status::{PENDING,ACTIVATED,CANCELLED}`."
            ],
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRotationActivated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "rotation",
            "type": "pubkey"
          },
          {
            "name": "previousKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "newKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "keyVersion",
            "type": "u64"
          },
          {
            "name": "requestedBy",
            "type": "pubkey"
          },
          {
            "name": "consentDigest",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "appliedBy",
            "type": "pubkey"
          },
          {
            "name": "appliedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRotationCancelled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "rotation",
            "type": "pubkey"
          },
          {
            "name": "newKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "cancelledBy",
            "type": "pubkey"
          },
          {
            "name": "cancelledAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRotationConsented",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "rotation",
            "type": "pubkey"
          },
          {
            "name": "newKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "consentDigest",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "consentedBy",
            "type": "pubkey"
          },
          {
            "name": "consentedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeyRotationRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "rotation",
            "type": "pubkey"
          },
          {
            "name": "previousKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "newKeyHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "previousKeyVersion",
            "type": "u64"
          },
          {
            "name": "newKeyVersion",
            "type": "u64"
          },
          {
            "name": "algorithmId",
            "type": "u8"
          },
          {
            "name": "reasonCode",
            "type": "u8"
          },
          {
            "name": "requestedBy",
            "type": "pubkey"
          },
          {
            "name": "requestedAt",
            "type": "i64"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "memberPqKeySuspended",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "institutionalIdentity",
            "type": "pubkey"
          },
          {
            "name": "memberWallet",
            "type": "pubkey"
          },
          {
            "name": "reasonCode",
            "type": "u8"
          },
          {
            "name": "suspendedBy",
            "type": "pubkey"
          },
          {
            "name": "suspendedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodAdminTransfer",
      "docs": [
        "Pending timelocked personhood admin transfer (72 h).",
        "PDA: `[\"personhood_admin_transfer\"]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "newAdmin",
            "type": "pubkey"
          },
          {
            "name": "requestedBy",
            "type": "pubkey"
          },
          {
            "name": "requestedAt",
            "type": "i64"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodAdminTransferCancelled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "transfer",
            "type": "pubkey"
          },
          {
            "name": "admin",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "personhoodAdminTransferRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "transfer",
            "type": "pubkey"
          },
          {
            "name": "previousAdmin",
            "type": "pubkey"
          },
          {
            "name": "newAdmin",
            "type": "pubkey"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodAdminTransferred",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "registry",
            "type": "pubkey"
          },
          {
            "name": "previousAdmin",
            "type": "pubkey"
          },
          {
            "name": "newAdmin",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "personhoodAttestation",
      "docs": [
        "One active (or revoked) personhood credential per identity.",
        "",
        "PDA: `[\"personhood_attestation\", identity]`.",
        "Stores only hashes and the pseudonymous nullifier — no PII or biometrics."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "nullifier",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "credentialHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "issuedAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "docs": [
              "0 = no expiry."
            ],
            "type": "i64"
          },
          {
            "name": "revokedAt",
            "docs": [
              "0 = active; non-zero = revoked unix timestamp."
            ],
            "type": "i64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodAttestationRenewed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "attestation",
            "type": "pubkey"
          },
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "domain",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "credentialHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodAttestationRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "attestation",
            "type": "pubkey"
          },
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "revokedBy",
            "type": "pubkey"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodAttested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "attestation",
            "type": "pubkey"
          },
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "domain",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "credentialHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodIssuer",
      "docs": [
        "Trusted personhood issuer authority (wallet allowed to attest).",
        "",
        "PDA: `[\"personhood_issuer\", issuer]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "issuer",
            "docs": [
              "Issuer signing wallet."
            ],
            "type": "pubkey"
          },
          {
            "name": "name",
            "docs": [
              "Human-readable institution / issuer name."
            ],
            "type": "string"
          },
          {
            "name": "jurisdiction",
            "docs": [
              "ISO 3166-1 alpha-2 jurisdiction or `[0,0]` for global."
            ],
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          },
          {
            "name": "status",
            "docs": [
              "0 = active, 1 = suspended, 2 = revoked."
            ],
            "type": "u8"
          },
          {
            "name": "attestationCount",
            "docs": [
              "Number of identities this issuer has attested."
            ],
            "type": "u32"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodIssuerRegistered",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "issuerAccount",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "jurisdiction",
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          }
        ]
      }
    },
    {
      "name": "personhoodIssuerStatusChanged",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "issuerAccount",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "changedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "personhoodNullifier",
      "docs": [
        "Global nullifier binding: one personhood credential per nullifier.",
        "",
        "PDA: `[\"personhood_nullifier\", nullifier]`.",
        "Remains bound to its identity after revocation to prevent re-registering",
        "the same person under a second identity with the same nullifier."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "nullifier",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "createdAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodParameters",
      "docs": [
        "Admin-configurable MHE parameters (bounded; never identity freezing).",
        "PDA: `[\"personhood_parameters\"]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "maxIntroductionsPerEpoch",
            "type": "u16"
          },
          {
            "name": "maxEndorsementsPerEpoch",
            "type": "u16"
          },
          {
            "name": "maxVerificationsPerEpoch",
            "type": "u16"
          },
          {
            "name": "maxRelationshipAgeSecs",
            "type": "i64"
          },
          {
            "name": "defaultRelationshipExpirySecs",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodParametersUpdated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "parameters",
            "type": "pubkey"
          },
          {
            "name": "maxIntroductionsPerEpoch",
            "type": "u16"
          },
          {
            "name": "maxEndorsementsPerEpoch",
            "type": "u16"
          },
          {
            "name": "maxVerificationsPerEpoch",
            "type": "u16"
          },
          {
            "name": "maxRelationshipAgeSecs",
            "type": "i64"
          },
          {
            "name": "defaultRelationshipExpirySecs",
            "type": "i64"
          },
          {
            "name": "updatedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "personhoodRegistry",
      "docs": [
        "Allowlist registry for personhood credential issuers (MVP).",
        "",
        "PDA: `[\"personhood_registry\"]`.",
        "The admin bootstraps pilot issuers (e.g. universities/notaries). The",
        "registry is intentionally separate from `Identity` so existing identity",
        "accounts need no migration."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "admin",
            "type": "pubkey"
          },
          {
            "name": "issuerCount",
            "type": "u16"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "personhoodRegistryInitialized",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "registry",
            "type": "pubkey"
          },
          {
            "name": "admin",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pqRotation",
      "docs": [
        "Temporary PDA holding a pending timelocked PQ keyset rotation (ADR-030",
        "Phase 2). Created by `request_pq_rotation`, closed by",
        "`apply_pq_rotation` (after `effective_at`) or `cancel_pq_rotation`;",
        "rent is refunded to the closer, so the steady-state cost is only the",
        "+40 B on `Identity`.",
        "",
        "PDA: `[\"pq_rotation\", identity.key()]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "docs": [
              "The `Identity` PDA this rotation applies to."
            ],
            "type": "pubkey"
          },
          {
            "name": "newRoot",
            "docs": [
              "Committed Merkle root over the new PQ keyset."
            ],
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "newEpoch",
            "docs": [
              "Must equal `Identity.pq_keyset_epoch + 1` at request time."
            ],
            "type": "u64"
          },
          {
            "name": "requestedAt",
            "type": "i64"
          },
          {
            "name": "effectiveAt",
            "docs": [
              "`requested_at + PQ_ROTATION_DELAY_SECS`; apply is rejected before."
            ],
            "type": "i64"
          },
          {
            "name": "requestedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pqRotationApplied",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "keysetRoot",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "keysetEpoch",
            "type": "u64"
          },
          {
            "name": "appliedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pqRotationCancelled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "cancelledBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "pqRotationRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "newRoot",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "newEpoch",
            "type": "u64"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          },
          {
            "name": "requestedBy",
            "type": "pubkey"
          }
        ]
      }
    },
    {
      "name": "privateAgreement",
      "docs": [
        "A private bilateral agreement between two identity holders.",
        "",
        "Terms and evidence live off-chain; only hashes and lifecycle state are",
        "anchored on-chain. Either party may revoke before acceptance; both must",
        "sign to execute.",
        "",
        "PDA: `[\"private_agreement\", party_a, party_b, agreement_hash]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "partyA",
            "type": "pubkey"
          },
          {
            "name": "partyB",
            "type": "pubkey"
          },
          {
            "name": "agreementHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "termsHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "evidenceHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "acceptedAt",
            "type": "i64"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          },
          {
            "name": "executedAt",
            "type": "i64"
          },
          {
            "name": "scopeNotes",
            "type": "string"
          }
        ]
      }
    },
    {
      "name": "privateAgreementAccepted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "agreement",
            "type": "pubkey"
          },
          {
            "name": "partyA",
            "type": "pubkey"
          },
          {
            "name": "partyB",
            "type": "pubkey"
          },
          {
            "name": "acceptedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "privateAgreementCreated",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "agreement",
            "type": "pubkey"
          },
          {
            "name": "partyA",
            "type": "pubkey"
          },
          {
            "name": "partyB",
            "type": "pubkey"
          },
          {
            "name": "agreementHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "createdAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "privateAgreementExecuted",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "agreement",
            "type": "pubkey"
          },
          {
            "name": "partyA",
            "type": "pubkey"
          },
          {
            "name": "partyB",
            "type": "pubkey"
          },
          {
            "name": "executedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "privateAgreementRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "agreement",
            "type": "pubkey"
          },
          {
            "name": "partyA",
            "type": "pubkey"
          },
          {
            "name": "partyB",
            "type": "pubkey"
          },
          {
            "name": "revokedBy",
            "type": "pubkey"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "relationshipBudget",
      "docs": [
        "Per-identity epoch issuance counters for MHE edges.",
        "PDA: `[\"relationship_budget\", identity]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "epoch",
            "type": "i64"
          },
          {
            "name": "introductions",
            "type": "u16"
          },
          {
            "name": "endorsements",
            "type": "u16"
          },
          {
            "name": "verifications",
            "type": "u16"
          },
          {
            "name": "createdAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "relationshipEdge",
      "docs": [
        "MHE signed relationship action (Introduction / Endorsement / Verification).",
        "PDA: `[\"relationship_edge\", from_identity, to_identity, action, scope]`."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "fromIdentity",
            "type": "pubkey"
          },
          {
            "name": "toIdentity",
            "type": "pubkey"
          },
          {
            "name": "action",
            "docs": [
              "0 = Introduction, 1 = Endorsement, 2 = Verification."
            ],
            "type": "u8"
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "claim",
            "docs": [
              "Claim referenced by Endorsement/Verification (default for Introduction)."
            ],
            "type": "pubkey"
          },
          {
            "name": "evidenceManifest",
            "docs": [
              "EvidenceManifest referenced by Verification (default for others)."
            ],
            "type": "pubkey"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "relationshipIntroduced",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "edge",
            "type": "pubkey"
          },
          {
            "name": "fromIdentity",
            "type": "pubkey"
          },
          {
            "name": "toIdentity",
            "type": "pubkey"
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "expiresAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "relationshipRevoked",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "edge",
            "type": "pubkey"
          },
          {
            "name": "fromIdentity",
            "type": "pubkey"
          },
          {
            "name": "toIdentity",
            "type": "pubkey"
          },
          {
            "name": "action",
            "type": "u8"
          },
          {
            "name": "revokedBy",
            "type": "pubkey"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "scopedNullifier",
      "docs": [
        "Scoped nullifier first-use PDA: `[\"nullifier\", domain, scope, nullifier]`.",
        "Correlation-resistant: no single global public identifier."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "domain",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "nullifier",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "createdAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "scopedPersonhoodAttestation",
      "docs": [
        "Sprint 088 legacy personhood accounts (global nullifier) remain readable",
        "on-chain as legacy domain `d0`; new attestations use",
        "`ScopedPersonhoodAttestation` + `ScopedNullifier` below."
      ],
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "issuer",
            "type": "pubkey"
          },
          {
            "name": "domain",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "scope",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "nullifier",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "credentialHash",
            "type": {
              "array": [
                "u8",
                32
              ]
            }
          },
          {
            "name": "issuedAt",
            "type": "i64"
          },
          {
            "name": "expiresAt",
            "type": "i64"
          },
          {
            "name": "revokedAt",
            "type": "i64"
          },
          {
            "name": "createdAt",
            "type": "i64"
          },
          {
            "name": "updatedAt",
            "type": "i64"
          }
        ]
      }
    },
    {
      "name": "succession",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "successor",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "requestedAt",
            "type": "i64"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          },
          {
            "name": "graceSecs",
            "type": "i64"
          },
          {
            "name": "required",
            "type": "u8"
          },
          {
            "name": "validationsCount",
            "type": "u8"
          },
          {
            "name": "validators",
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "endorsers",
            "docs": [
              "Tracks which validators have endorsed. Each validator can endorse at most once."
            ],
            "type": {
              "array": [
                "pubkey",
                8
              ]
            }
          },
          {
            "name": "endorsersCount",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "successionCancelled",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "successor",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "successionClaimed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "from",
            "type": "pubkey"
          },
          {
            "name": "to",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "successionEndorsed",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "successor",
            "type": "pubkey"
          },
          {
            "name": "validator",
            "type": "pubkey"
          },
          {
            "name": "validationsCount",
            "type": "u8"
          },
          {
            "name": "required",
            "type": "u8"
          }
        ]
      }
    },
    {
      "name": "successionRequested",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "identity",
            "type": "pubkey"
          },
          {
            "name": "successor",
            "type": "pubkey"
          },
          {
            "name": "kind",
            "type": "u8"
          },
          {
            "name": "graceSecs",
            "type": "i64"
          },
          {
            "name": "required",
            "type": "u8"
          },
          {
            "name": "count",
            "type": "u8"
          },
          {
            "name": "effectiveAt",
            "type": "i64"
          }
        ]
      }
    }
  ]
};
