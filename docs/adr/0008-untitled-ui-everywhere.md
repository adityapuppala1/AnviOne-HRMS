# ADR 0008: Untitled UI components everywhere

Date: 27 October 2026. Status: accepted. Extends [ADR 0007](0007-adaptive-component-kit.md).

The user asked for the free Untitled UI React components to be used on every screen.

## Licence rule

Only the open-source, MIT-licensed Untitled UI React components are used. They come from the public starter kit (`untitleduico/react`, MIT; its README states that PRO is separate). The licence text is kept at `packages/ui/src/untitled/LICENSE.md`. No PRO component, marketing block or unlicensed asset is copied. Imports stay relative, and tokens stay bridged to Anvi Loom in `untitled/untitled.css`. Nothing is re-drawn as a look-alike.

## Exported from `@anvi/ui`

`Input`, `UTextField`, `TextArea` (newly vendored from the MIT repo), `Label`, `HintText`, `Select` (with `Select.Item`, `Select.ComboBox`), `ComboBox`, `Checkbox`, `Toggle`, `RadioGroup`, `RadioButton`, `UAvatar` (Untitled's avatar; our own `Avatar` is kept), `AvatarOnlineIndicator`, `Dropdown`, `ButtonGroup`, `ButtonGroupItem`, `EmptyState`, `UButton` (Untitled's button; our `Button` is kept). `RangeInput` (in `patterns.tsx`) composes Untitled's `TextField`, `Label`, `InputBase` and `HintText` so dates and numbers can keep `min`, `max` and `step`, which `Input` does not forward.

## Loom adjustments (all in `untitled.css` unless noted)

- The portal's unlayered `input`/`select` rules would stack on the kit's utilities, so the kit's inputs hand those properties back with `revert-layer`.
- Checkbox, radio and toggle inputs are stretched invisibly over their own row: the whole row is the target, 44 px on coarse pointers.
- Visible focus for kit buttons, menu items and options in light and dark; 44 px minimum height for inputs, select triggers and menu items on coarse pointers.
- One edit to a vendored file: `input/label.tsx` renders the required asterisk only when it can show, so label text stays exact for assistive tech and tests.

## Adopted in this slice

- Policies, Exit, Expenses, Assets: all text, date and number fields use `Input`/`RangeInput`/`TextArea` with label, hint and error state; selects and filters use `Select`; switches and checkboxes use `Toggle`/`Checkbox`; search boxes use `Input` with an icon. The exit employee picker keeps its search-then-pick list (results are fetched from the server) and shows `UAvatar` initials. Empty states already use Untitled `EmptyState` through `EmptyBlock`.
- Playwright specs changed minimally: choosing from a `Select` is now click-then-option (expenses "Category", assets "Condition on return").

## Also adopted

- `application/tabs` was copied from the MIT starter kit and is exported as `UTabs`; the My details screen uses it for its views. The "My details" screen is built on the kit from the start.

## Organization and chart

`organization` was rebuilt on the kit with the ORG-02 features (tabs for five kinds, effective dates, merge dialog, row menus) and the new `chart` screen is built on it too.

## Reports

The Reports screen is built on the kit from the start (radio cards, checkboxes, selects, tabs, the Untitled table).

## Not done yet

`Dropdown` row-action menus, `ComboBox` for the exit picker, `ButtonGroup`, and the extra free components available in the starter kit but not yet vendored (`tags`, `slider`, `progress-indicators`, `file-upload`, `modals`, `slideout-menus`, `date-picker`, `loading-indicator`, `charts`).

## Migrated in the second slice (form controls on the older routes)

- Leave, Attendance, Calendar, Documents, Approvals, Assigned tasks, Candidates, Activity, People, Help, Settings and the command bar: text, date, time and search fields use `Input`/`RangeInput`; reason and note boxes use `TextArea`; selects and filters use `Select` (with `Select.Item`, `disabledKeys` for the task status); the holiday "Observed this year" box uses `Checkbox`.
- Tabs on Leave, Attendance, Documents, Profile and Team explorer use `UTabs` (underline). 44 px tab targets on coarse pointers are in `styles.css`.
- Empty states on all of these already render through Untitled `EmptyState` (via `EmptyBlock`).
- Playwright specs changed minimally: native `selectOption` became click-button-then-option for leave type, document category, activity type (atlas and organization specs), the onboarding intake pickers and the assigned-task status.

## Migrated in the onboarding slice

- `components/onboarding-checklist.tsx`: owner and status filters, task create dialog (title `Input`, owner/prerequisite `Select`, days from joining `RangeInput`, "Required task" `Checkbox`), task status `Select` (with `disabledKeys`), assignee `Select`, and all reason/note boxes use the kit. `components/local-readiness-review.tsx`: the reason box uses `TextArea`. There are no `routes/onboarding*.tsx` files holding controls.
- `onboarding.spec.ts` changed minimally: `selectOption` became click-button-then-option (with a wait for the listbox to close) and the disabled "Completed" option check now reads `aria-disabled` on the opened option.

## Deliberately not migrated yet (honest list)

- `home`, `not-found`, `login` (no form fields; its one control is a link-styled button) and `workspace` (shell: no form fields besides the command bar, which is done).
- Preferences and Settings theme/density/mode pickers: these are card-style radios with illustrations and swatches, not plain radio rows, and the kit `RadioGroup` cannot draw them without re-drawing the cards. The Preferences "Reduce motion" switch keeps the portal's own `.switch` (animated thumb, verified by `atlas.spec.ts`) so the kit's checkbox/radio CSS cannot disturb it.
- Documents file picker stays a native `input type="file"` (the kit file-upload component is not vendored yet).
- `apps/candidate` (the separate candidate-facing app, with its own native task status select and form fields) is outside the portal and was not migrated in the onboarding slice.
- Our own `Avatar` (Loom colours, used on nearly every screen) is kept; `UAvatar` is used where a screen adopts it (Exit). Row-action `Dropdown` menus and `ButtonGroup` are not introduced: the existing rows use one or two visible buttons, which is clearer than a menu.
- Still not vendored from the starter kit: `tags`, `slider`, `progress-indicators`, `file-upload`, `modals`, `slideout-menus`, `date-picker`, `loading-indicator`, `charts`.

## Collection view and detail panel (28 October 2026)

`slideout-menus` was vendored from the MIT starter kit and `ButtonGroup`, `Table` and `PaginationCardMinimal` are now composed by the shared `CollectionView` (see [ADR 0010](0010-collection-view.md)). Screens migrated to it: Approvals (both sections), Documents (mine and review), Leave (my requests, team pending cards, decided), Activity log, Assets (HR inventory, server paging), Policies (HR list), Exit (HR list), Expenses (my claims, approvals, pay), Projects list, Candidates intake list (cards with paging, master-detail kept), Attendance team board, Calendar holidays (new List view beside the month view). People directory already had cards, table and server paging and keeps its own toggle for now. Also migrated in the polish pass: Reports saved list, Organization lists (server paging, row opens the existing details dialog), Teams explorer (departments and locations), Assigned tasks, Configuration permission matrix (table default, details panel per permission), Details (recent requests, applied-change history, HR review list). Still on older patterns: Settings (it holds forms and pickers, not record lists), the Reports result table (`DataCard`, its columns are dynamic per run) and the People directory toggle.

## Recruitment (28 October 2026)

The new Recruitment screen (`/recruitment`, REC-01) is built on the kit from the start: `UTabs`, `CollectionView` with the details panel and server paging for requisitions, candidates, interviews and offers, `Select`, `Input`, `RangeInput`, `TextArea`, `Checkbox`, `StatusBadge`, `StatCard` and `DialogPanel`. Not on `CollectionView`: the pipeline board (columns by stage, loaded 100 at a time with a note when there are more) and the funnel bars, which are plain lists with numbers in text. The people search for hiring managers, interviewers and referrers is a small local picker over the directory search, because the kit combobox is not vendored. Its source is `apps/portal/app/components/recruit/`.

## Performance (29 October 2026)

The Performance screen (`/performance`, PERF-01) is built on the kit from the start: `UTabs`, `CollectionView` with the details panel and server paging for goals, review cycles and reviews (cards and table), `Select`, `Input`, `RangeInput`, `TextArea`, `StatusBadge`, `StatCard` and `DialogPanel`. Not from the kit: the progress bars (a small `role="progressbar"` element in `components/performance/shared.tsx`, because the free kit has no progress component) and the 1 to 5 rating pickers (native radio buttons drawn as 44 px chips, because the kit radio components are not a good fit for a five-point scale). It reuses a few small helpers from the recruitment components (`Modal`, `NoteDialog`, `PersonPicker`, `ListFilters`, `StatusPill`), so their common strings still come from the recruitment copy. Its source is `apps/portal/app/components/performance/`.

## Helpdesk (29 October 2026)

The Helpdesk screen (`/helpdesk`, HLP-01) is built on the kit from the start: `UTabs`, `CollectionView` with the details panel and server paging for cases (cards and table) and articles, `Select`, `Input`, `TextArea`, `Checkbox`, `RangeInput`, `StatusBadge`, `StatCard` and `DialogPanel`. It does not borrow helpers or strings from other modules: its own `components/helpdesk/shared.tsx` and `lib/copy/helpdesk.ts` hold the dialogs, pills and send hook. Not from the kit: the conversation thread (a plain ordered list) and the article suggestions (native `details` elements). Its source is `apps/portal/app/components/helpdesk/`.

## Recognition (29 October 2026)

The Recognition screen (`/engage`, ENG-01) is built on the kit: `UTabs`, `CollectionView` with the details panel and server paging for surveys, `PaginationCardMinimal` for the feed, `Select`, `Input`, `TextArea`, `RadioGroup`, `Checkbox`, `RangeInput`, `StatusBadge`, `Avatar`, `EmptyBlock` and `DialogPanel`. Not from the kit: the recognition cards and reaction buttons (own markup, because a card with its own buttons cannot sit inside a clickable `CollectionView` card) and the plain result bars. It does not borrow helpers or strings from other modules: see `apps/portal/app/components/engage/` and `lib/copy/engage.ts`.

## Learning (29 October 2026)

The Learning screen (`/learning`, LRN-01) is built on the kit: `UTabs`, `CollectionView` with the details panel and server paging for assignments, courses and the compliance report (cards and table), `Select`, `Input`, `TextArea`, `Checkbox`, `RangeInput`, `StatusBadge`, `StatCard` and `DialogPanel`. Not from the kit: the compliance bars (a plain stacked bar of coloured spans, with every number also in text). It does not borrow helpers or strings from other modules: see `apps/portal/app/components/learning/`, `lib/copy/learning.ts` and `lib/learning-api.ts`.

## Shifts (29 October 2026)

The Shifts screen (`/shifts`, SHF-01) is built on the kit from the start: `UTabs`, `CollectionView` with server paging for swaps, open shifts, claims and templates (cards and table), the slide-over `DetailPanel` for a shift's history, `Select`, `Input`, `TextArea`, `Checkbox`, `RangeInput` (date and time), `StatusBadge`, `DialogPanel`. Not in the kit and built on Loom tokens: the seven-day week view and the team week grid (a table that folds into per-person cards under 860 px), shift cards (template colour as a stripe plus text label) and a native radio group for the template colour. Source in `apps/portal/app/components/shifts/`.

## Data display pass (U7 to U12, U16)

- Sorting: sortable table headers use the kit sort affordance (react-aria sets `aria-sort`) with a 44 px target. Pagination: `CollectionView`, `DataCard` and the recognition feed all use the kit numbered `PaginationPageDefault` (previous and next, "Page x of y" on phones); the line and dot variants are vendored but unused. The live "Showing x to y of n" region and the page-size select stay.
- Button groups: a new `SegmentedControl` (`packages/ui/src/segmented.tsx`, built on the kit `ButtonGroup`) replaces hand-styled toggles on People (grid or list), My roster (week or list), Recognition Mine (received or given) and the Settings preview size. Options are now `radio` roles inside a labelled group (was `button` with `aria-pressed`); `tests/e2e/atlas.spec.ts` and `shifts.spec.ts` were updated.
- Avatars: `AvatarLabelGroup` and `AvatarProfilePhoto` vendored; the Attendance team board uses the label group. Other people lists keep the Loom `Avatar` until migrated. Badges: `BadgeGroup` vendored. Empty state and `FeaturedIcon` were already in use through `EmptyBlock`.
- Metrics: the free starter kit has no stat or metric card, so `StatCard` (already built on the kit `FeaturedIcon`) stays our pattern; numbers remain text.
- Icons: the kit uses `@untitledui/icons`; the portal uses Phosphor in hundreds of places and the kit set does not cover every glyph the portal needs, so we keep Phosphor and use `@untitledui/icons` only inside vendored kit components.

## Navigation, menus and accordion (U1 to U3)

Finance setup (2026-11-04): the new guarded setup route imports the shared `Select`, `PageHeader`, `Badge`, loading and error components from `@anvi/ui`. The entity picker uses the vendored free Untitled UI Select; it has no locally copied kit component. Desktop/phone, light/dark and axe evidence is in [finance-access.md](../acceptance-evidence/finance-access.md).

Persistent accounting setup extends the same route with shared free MIT `Input`, `Button`, `Select`, `Badge` and error/loading components, with all copy in the Finance catalogue. There is no copied paid component. [M2 setup evidence](../acceptance-evidence/finance-accounting-setup.md) records the browser workflow.

- Sidebar: `SidebarNavSections` (kit sections with sub-headings) and `SidebarNavDividers`/`NavList` (kit simple list with dividers and collapsible groups) are vendored from the starter kit under `app-navigation`. The workspace rail uses sub-headings; the phone and tablet drawer uses the kit slide-in modal (`MobileNavigationDrawer`). Not vendored: dual-tier and slim sidebars (the portal keeps its own collapse-to-icons rail), the kit mobile header (the portal top bar already has the menu button) and the kit account card. The 800px breakpoint that swaps the rail for the drawer and bottom bar is unchanged.
- Menus: `Dropdown.Submenu` (flyout), `RowActionsMenu` (icon menu, 44px trigger) and `ContextMenu` are composed from the vendored `Dropdown`. Organization row actions use `RowActionsMenu`. The account and role switcher stays a dialog because many tests drive it. Search dropdown variants are not vendored; `ComboBox` covers search.
- Accordion: hand-built from kit tokens and primitives (the kit has none). Used on the Help centre topics.

Reviewed Finance masters, journals and balances use existing free MIT shared `Tabs`, `Table`, `Checkbox`, `Select`, `Input`, `Button`, `Badge` and `DialogPanel`. Static screen text lives in Finance copy catalogues. No paid component or bespoke duplicated kit primitive was introduced.

The beneficiary register/profile review uses existing shared free MIT Input, Select, Checkbox, Button, Badge and DialogPanel. All static text and error messages use the beneficiary copy catalogue. No paid or duplicated kit component is introduced.

Supporting-document controls inside beneficiary details use existing free MIT shared Input, Select, Button, Badge and error/loading components. The native labelled file input follows the existing employee-document pattern; no paid or copied upload component is introduced. All static text comes from the evidence catalogue.

Evidence downloads use the existing portal attachment-link pattern (`a.button.button-secondary`), as employee documents do: the shared Button wrapper exposes React Aria button props and does not render links/download attributes. This native navigation fallback is intentional; it preserves browser attachment downloads and keyboard link semantics without copying a paid component.
