# Idle activity and policy dialog regression closure

2026-11-04. The full 57-scenario browser run passed 55 and failed idle warning interaction plus policy role switching. No Finance workflow failed.

Idle trace: the warning was visible, but inspection/actionability scrolling updated activity and the next idle tick removed the warning before Stay was clicked. A paused-clock fixture attempt stalled axe timers and was discarded. The actual correction removes generic scroll from activity inputs, retaining pointerdown, keyboard, touchstart and wheel; programmatic focus/dialog/chart scrolling can no longer extend sessions. Server idle limits, tokens and middleware are unchanged. A new unit test was observed red when scroll refreshed lastActive, then green; positive actual-input and cleanup cases pass. Native-scrollbar-only reading may still require the explicit Stay action; long-drag edge handling and activity/grace-constant alignment remain minor follow-ups.

The idle browser test retains warning, axe, screenshot, Stay and 16-minute expiry assertions; a successful heartbeat response replaces a fixed 800ms wait. Policy traces showed an open detail dialog blocking the role switch after Escape. The test now uses the existing shared Close dialog button and absence assertion before role/theme changes, preserving publish, employee acknowledgement and HR evidence checks.

Final focused run: Finance evidence 50.0 seconds, idle warning/Stay/expiry 5.6 seconds, normal activity 1.9 seconds and policies 17.0 seconds; all 4 pass in 1.6 minutes. Full unit suite now 122/122 across 17 files. The Finance API integration suite passes 414/414; these frontend-only corrections do not alter API enforcement. No green 57/57 invocation is claimed; this is focused closure of the two full-run failures.

Fresh read-only review and independent Opus review found no Critical/Important blocker. The reviewers inspected code, not execution; test results are from this local run. The activity change is conservative and does not extend any session. Commit subject: fix: ignore programmatic scroll for idle activity.
