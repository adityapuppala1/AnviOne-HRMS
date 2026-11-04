# Expenses browser dialog handoff

2026-11-04. The full 56-scenario regression run passed55 and timed out in expenses after a claim was cancelled. Its trace shows Claim details remained open after Escape, intercepting the subsequent role-switch click until the150second timeout. Cancellation itself completed; the fixture advanced without verifying dialog closure.

The test now clicks the existing shared Close dialog button and asserts that Claim details is absent before switching role. No application code, financial behavior or business assertion changed. The isolated expenses journey passes14.1seconds against the built portal. This is a focused closure of the full-run failure, not a claim of a green56/56 invocation.
