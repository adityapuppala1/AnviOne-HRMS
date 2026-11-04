# Browser fixture follow-up — 2026-11-04

The Finance accounting setup verification ran the full 54-scenario browser suite once: 50 passed, four failed. The result is not recorded as a green full-suite invocation.

The asset return scenario encountered an API restart during a type-only source correction; its clean targeted rerun passes. The new Finance scenario initially used an exact input label without the shared required marker; its corrected journey then exposed real mobile overflow. The Finance grid now has a bounded column, nested children can shrink, and badges wrap. Its final targeted browser journey passes at 1440px and 390px, light and dark, with zero axe violations.

Two existing fixture boundaries also required correction:

- Onboarding asserted the new handoff state while the dialog was exiting, then ran axe against the closing title. It now explicitly waits for the dialog to unmount before checking the resulting page. The independent-review assertion and all accessibility checks remain. The targeted onboarding journey passes.
- Retained swaps are sorted/paginated by work date. The employee's unique rejection reason can fall outside the first page. The same bounded rendered-pagination helper now finds both action buttons and the exact labelled rejection reason in the employee's own collection. Repeated runs also exhausted the nine randomly chosen planning weeks. The fixture now reads authenticated, contract-validated active roster pages for both participants, including neighbouring rest days, and selects an available week within the next year before using the unchanged UI assignment/publish/swap workflow. No retained records are deleted; exhaustion still fails explicitly.

An independent read-only reviewer found no weakened acceptance boundary in these changes. Fixture participant names match the existing unique synthetic persona selectors. Final targeted shifts invocation passes both scenarios (2.4 minutes). All four scenarios that failed in the full invocation now have passing targeted evidence. No fresh 54/54 full invocation was run after these bounded fixes. This document does not approve real payroll, shifts, opening balances or production activation.
