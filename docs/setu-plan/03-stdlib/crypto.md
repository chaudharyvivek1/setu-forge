# std.crypto

**Doc ID:** STD-015 | **Type:** standard library | **Owner:** [std-crypto-agent](../05-agents/std-crypto-agent.md)

> Hashing, HMAC, signatures and secure random.

| At a glance | |
|---|---|
| Effects | random |
| Error type | CryptoError |
| Owner agent | [std-crypto-agent](../05-agents/std-crypto-agent.md) |

## Purpose

Hashing, HMAC, signatures and secure random.

## Key API

```setu
sha256, hmac, sign, verify, random_bytes
```

## Cost and effects

| Property | Value |
|---|---|
| Effects | random |
| Error type | CryptoError |
| Complexity | Hashing is O(n) in the input; sign and verify are O(n). |

## Notes

Every function is an effect; pure hashing is marked pure.

## Target support

Every stable backend provides this module; the shim is listed in 04-backends.

## Acceptance checks

- The module's own test suite runs on every stable backend.
- Every function that can fail returns Result, never a panic.

---

## Related

- [Folder index](INDEX.md)
- Previous: [uuid](uuid.md)
- Next: [encoding](encoding.md)
