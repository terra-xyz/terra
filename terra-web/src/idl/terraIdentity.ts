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
          "name": "owner",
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
          "name": "newOwner",
          "signer": true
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
            "handler validates discriminator + owner against the raw prefix",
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
          "name": "owner",
          "docs": [
            "Identity owner; pays the rent top-up for the appended 40 B."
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
          "name": "owner",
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
          "name": "newOwner"
        }
      ],
      "args": [
        {
          "name": "newOwner",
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
      "msg": "Successor must differ from the current owner"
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
      "msg": "Only the current owner can perform this action"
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
      "msg": "Recovery wallet cannot assign ownership to itself"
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
    }
  ],
  "types": [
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
            "name": "newOwner",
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
            "name": "newOwner",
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
            "name": "owner",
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
            "name": "pendingNewOwner",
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
            "name": "owner",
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
