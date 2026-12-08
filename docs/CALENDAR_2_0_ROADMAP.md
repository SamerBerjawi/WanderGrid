# WanderGrid Calendar 2.0 — Time Off & Travel Planning Intelligence

**Master implementation specification and living roadmap**

Target repository: `SamerBerjawi/WanderGrid`

Suggested repository path: `docs/CALENDAR_2_0_ROADMAP.md`

Audit baseline: `10ad4e9d2e46e1aba521fb79d2a7771ce82f0763` (source review, not runtime verification)

Initial status: TODO

## 1. Mission and product boundaries

Turn Calendar into the authoritative time-off, availability and travel-window planning system for WanderGrid. Its purpose is not to replace general-purpose calendar apps or employer HR systems. Users must be able to understand their leave, allocate it across trips, compare annual scenarios, find feasible shared travel dates, leverage holidays, forecast expiry and accrual, and explain exactly why a proposed trip costs a given number of leave days. Minimize repetitive manual entry using existing trips, leave records, holiday sources and authorized calendar imports. Core functionality must work without AI, paid subscriptions or external credentials. Preserve all existing capabilities.

Calendar owns leave entitlements, working schedules, member availability, public holiday applicability, leave costs, annual/multi-year time allocation, date-window search and date-change impact. Atlas owns wishlist destinations and confirmed visit history. Trip Studio owns destination discovery, seasonality recommendations and itinerary generation. Trips owns trip lifecycle, itinerary, bookings and execution. Flights owns operational flight records. Map owns geographic visualization. Shared member identities, notifications, data services and provider policies must remain shared. No competing trip, place, flight or notification database. Integrate with stable contracts only; defer dependent adapters with documented blockers if the other workstream is unfinished.

### Preserve previously approved decisions

Read `docs/LEAVE_DECISIONS_LOG.md` in full. Preserve separately stored leave linked by tripId; one entry per member; admin/self write authorization; configurable entitlement leave-year start; day and half-day accounting (no hourly leave accounting); optional approval tracking; existing draft/planned/requested/approved/rejected/cancelled states; in-app reminders by default; notes rather than a new attachment vault; migration of old allowances to opening balance/adjustments. Preserve historical migration conventions and stable feed UIDs. Distinguish a legacy inferred approval from verified approval; do not silently rewrite history. If a necessary change conflicts with a prior approved rule, document the conflict and obtain explicit product approval before changing that rule. A confirmed trip must not itself grant future employer approval.

Out of scope: enterprise HR, payroll, manager approval portal, automatic statutory entitlement calculations, automatic submission to employers, meeting scheduling, conferencing, mandatory bidirectional synchronization, mandatory AI, hourly leave accounting. No new Trip Studio implementation. Do not copy proprietary competitor visuals. No unapproved paid API, deployment, merge or data deletion.

## 2. Execution rules and baseline

Read repository instructions (AGENTS.md, CLAUDE.md, AI rules, architecture/design docs, existing roadmaps and handovers where present). Inspect current branch, active PRs and migrations. Use current authorized descendant of main; isolate changes on a feature branch. Do not overwrite concurrent Flights, Trips, Atlas or Map work. Inspect actual code, not just this roadmap. Preserve React/TypeScript design tokens, existing dataService/local mock compatibility, Express/Postgres architecture and deployment conventions; verify current stack rather than assuming it. Reuse shared components, use semantic tokens and accessible responsive patterns. Add migrations only when necessary, additive and idempotent, with backup/restore coverage and rollback strategy. No destructive data transformations or unapproved production access.

Baseline source inventory: `views/new/CalendarNew.tsx`, `hooks/useCalendarData.ts`, `hooks/useLeaveRules.ts`, `hooks/useLeaveEntries.ts`, `hooks/useLeavePlanner.ts`, `hooks/useCalendarFeedOptions.ts`, `utils/calendarModel.ts`, `utils/leaveOptimizer.ts`, `utils/leavePlan.ts`, `utils/leaveInsights.ts`, `utils/leaveModel.ts`, `utils/tripLeave.ts`, `utils/leaveEntry.ts`, `utils/leaveSettings.ts`, `utils/holidayCalendar.ts`, `services/holidayCalendars.ts`, `services/calendarExport.ts`, `backend_files/holidays.js`, `backend_files/icsFeed.mjs`, `backend_files/leaveEntries.js`, `backend_files/legacyLeave.js`, leave migrations, `components/new/calendar/*`, `components/new/trips/LeavePlanSheet.tsx`, member leave history, settings leave pane, relevant API/unit tests. Confirm current paths and exact contracts.

Already present at audit: month/week/year/schedule grids, member filters, search/layers, configurable week start, leave entries and states, half days, entitlement policies, working weeks, holiday calendars and replacement rules, company events, carryover/accrual/opening balances/adjustments, overlapping-day cap, trip-linked leave, holiday bridges, annual optimizer, reminders, ICS subscriptions/exports, privacy options, existing tests. Do not rebuild these unnecessarily.

### Living status conventions

Every task ID below starts TODO. Before work, mark IN PROGRESS; on completion mark DONE only with test and implementation evidence; ALREADY EXISTS only after verification; BLOCKED with dependency and fallback; DEFERRED only with explicit justification and approval when scope changes; OUT OF SCOPE for exclusions. Maintain a ledger in this document with task ID, status, commit/files, tests, migration, decisions, dependencies, blockers and next action. Update at each checkpoint. All tasks remain in scope; prioritization is sequence, not permission to omit. Record actual test commands and outputs, no invented passes. If context is limited, finish a coherent increment and write exact next steps for another agent. Never imply unfinished tasks are done.

## 3. Source audit register — mandatory verification

Each finding is a hypothesis from the reviewed snapshot unless explicitly demonstrated; reproduce with tests, check backend guards, classify confirmed/fixed/not applicable, then resolve or document. P1 before feature work; P2 before final release.

| ID | Priority | Finding / required resolution |
|---|---|---|
| CAL-01 | P1 | CalendarNew optimizer builds booked date sets from spans; half days become full free days. Use canonical fractional day availability. |
| CAL-02 | P1 | Span iteration can include excluded dates. Respect exact dates and effective weights. |
| CAL-03 | P1 | Requested leave counted as booked availability. Separate conservative balance reservation from confirmed availability; scenario toggles must be explicit. |
| CAL-04 | P1 | planYear greedy efficiency ranking is not guaranteed globally optimal. Replace/extend with budget-aware global selection and benchmark against exhaustive small cases. |
| CAL-05 | P1 | Single optimizer budget ignores entitlement years, eligibility, accrual and expiry. Enforce constraints per member/type/year/date. |
| CAL-06 | P1 | suggestBreaks does not fully consume company days and working-day exceptions; free-break output also needs consistent context. |
| CAL-07 | P1 | Union of followed holidays is not shared family availability. Compute intersections of per-member contexts. |
| CAL-08 | P1 | Combined calendar applies one subject's weekend rule. Show per-member observed dates and applicability. |
| CAL-09 | P1 | Missing holiday fetches fail silently and tried-set prevents retry during session. Surface unknown coverage, retries, stale provenance. |
| CAL-10 | P1 | Non-admin fetched holidays live in Calendar state only; useLeaveRules elsewhere uses saved configs. Establish shared persistent reference data service and identical calculations. |
| CAL-11 | P1 | linkedEntryFor may infer approved leave from Upcoming/Past trip; separate future travel and employer approval, preserve legacy inference provenance. |
| CAL-12 | P1 | planAll creates first-to-last leave ranges instead of exact candidate dates. Persist exclusions/half days or separate entries; round-trip preview cost must match. |
| CAL-13 | P1 | buildItems folds linked leave into trip bars, potentially hiding differing member/status/coverage. Keep independent accessible indicators and details. |
| CAL-14 | P1 | Optimizer undo deletes generated IDs even if later edited. Use version-aware inverse mutations and conflict review. |
| CAL-15 | P2 | holidayDays deduplicates date/name before resolving conflicting inclusion preferences. Resolve identity/applicability and explicit overrides deterministically. |
| CAL-16 | P2 | holidays.js returns first nonempty Nager result; regional coverage may be incomplete even with national results. Verify regional coverage and reconcile authorized sources. |
| CAL-17 | P2 | Cross-year observed holidays can need adjacent-year data; verify collision handling, year attribution and refresh. |
| CAL-18 | P2 | icsFeed holidayEvents uses nominal dates; align with member-specific effective observed dates and distinguish informational holidays. |
| CAL-19 | P2 | leaveInsights timeOffBought expands spans into rest days; verify half days, excluded dates, actual vs forecast, year clipping and no double counting. |
| CAL-20 | P2 | useCalendarData optional requests catch to empty/null; incorrect balances can appear authoritative. Keep last-good snapshots and show degraded state. |
| CAL-21 | P2 | Concurrent refreshes may apply stale results. Add request/version guards, coherent snapshots and error recovery. |
| CAL-22 | P2 | Calendar cursor year vs entitlement leave-year label/selection; show correct separate ranges and allocation, no ambiguity. |

## 4. Canonical calculation contract

Use existing `calendarModel.ts` and related helpers as the authoritative source of calculation; extract shared modules if warranted, not parallel formulas. Use local civil ISO dates for all-day leave and holiday rules; never derive them by truncating UTC timestamps. Timed external events have explicit timezone/instant and DST handling. Use integer half-day units internally where practical, with documented rounding and validation. Reject invalid dates and negative allocations. Preserve historical effective dates. Member schedule resolution precedence must be documented: effective work pattern, explicit member work/rest overrides, applicable holiday/replacement policy, leave and external commitments. Distinguish a workday overridden by employer holiday from an informational holiday. Resolve collisions with explicit rules; do not double credit day-in-lieu and replacement. Unknown source coverage propagates uncertainty to balances and optimizer instead of pretending zero holidays.

Daily projection should expose member ID, civil date, working fraction, actual/approved/planned/requested/draft fractions, available confirmed fraction, conditional fraction, conflicting commitments, applicable entitlement/year, holiday evidence, source freshness and explanation. Half-day AM/PM markers when known; unspecified half day must not imply a particular free half. External busy intervals are constraints not automatic leave deductions. Child/student/retiree profiles use availability constraints without fictional entitlements. Avoid exposing private event details in shared queries.

Balance dimensions: opening, entitlement, earned/accrued as of date, future projected accrual, adjustments, eligible carryover lots and expiry, lieu credits, actual used, approved future, planned future, pending requested, draft scenarios, unallocated, expired, deficit. Preserve original pending-reservation semantics while offering explicit alternative projections. Allocation per entitlement/year must honor targetYear rules, eligibility and carryover consumption order; maintain historical calculation reproducibility. Never sum unlimited/untracked types into numeric finite entitlement. Zero and unknown differ. Prevent double counting overlapping entries. A forecast is not an employer guarantee. Provide a breakdown and source links for every headline number. Existing balance helpers and all consumers must agree on same input snapshot. Define date/entitlement-year labels separately.

## 5. Phase 0 — Independent audit and baseline

### C0-01 — Repository and workstream inventory (DONE)
Inspect actual branch/PR status, existing models, migrations, tests, permissions, local mode, feature flags, feed token endpoints and provider caching. Read prior decisions and roadmaps. Establish cross-module ownership and dependency readiness. Record baseline SHA and current differences from audit.

### C0-02 — Reproduce audit (IN PROGRESS)
Verify CAL-01–22 individually with source references and regression fixtures. Inspect half-day/exclusions, approval lifecycle, entitlement allocation, holiday configs and imported feed behavior. Record confirmed issues vs hypotheses. Baseline tests before changes; identify pre-existing failures separately.

### C0-03 — Functional and visual baselines (IN PROGRESS)
Capture Calendar month/week/year/schedule, optimizer, leave sheet, member settings, holiday and sync panels at 320, 390/430, 768 and 1440 px, light/dark. Use synthetic fixtures: new household, multiple members, 25-day policy, non-January year, half days, carryover, multi-year travel, missing holiday data. Measure render and calculation latency and request counts for realistic and stress workloads (1/5/20 members; 1/5/10 years; 100/1k/10k entries). Do not use personal production data in screenshots.

### C0-04 — Design and architecture decisions (DONE)
Document canonical daily contract, status semantics, source precedence, scenario model, privacy and cross-module boundaries before implementation. Define semantic tokens for travel, leave, holiday, uncertainty, busy and conflicts. Keep original approved decisions unless explicitly revised. Write test plan and migration design.

## 6. Phase 1 — Leave calculation and data integrity

### C1-01 — Canonical daily availability (IN PROGRESS)
Implement shared date/fraction availability projection with exact exclusions, half-day precision, overlap caps, effective work rules and approval semantics. Use existing calculation helpers, ensure local/server parity and integration tests. Distinguish current actual time off from hypothetical time off. Support unknown AM/PM without falsely finding a full free day. Address CAL-01–03, CAL-06.

### C1-02 — Entitlement and leave-year accounting (IN PROGRESS)
Expose policy-specific year range, projected vs earned balances, expiry lots, opening balances, adjustments, day-in-lieu, pending and planned commitments. Validate across year boundaries and different entitlement types. Preserve existing per-type year start semantics and allocation targetYear. Address CAL-05, CAL-22. Never apply future accrual or expired lots to ineligible dates. Offer explicit configurable borrowing only if existing policy supports it.

### C1-03 — Independent travel and leave lifecycle (IN PROGRESS)
Resolve CAL-11, CAL-13: new trip confirmation must not automatically approve leave where approval tracking is enabled. Preserve historical states with migration provenance; no retroactive invented employer approvals. Use clear labels when approval tracking is disabled. Trip cancellation/deletion retains independent leave and asks whether user wants to cancel/unlink. Show requested, planned, approved and missing coverage separately per traveler. Existing linked leave date changes require impact preview and explicit approval-state review; do not silently change approved dates.

### C1-04 — Exact allocation persistence (IN PROGRESS)
Fix CAL-12 with exact selected day/half-day allocation representation using existing exclusions/allocations or additive schema only if necessary. Preview -> save -> reload -> recalculate must match. Create optimizer ideas as drafts, not requests or approvals. Validate versions and balances at commit; atomic batch or all-or-nothing transaction, with local mode parity.

### C1-05 — Safe mutation and undo (IN PROGRESS)
Resolve CAL-14 and CAL-21; version-aware field-level inverse operations, do not delete newer edited entries, transactionality for multi-record actions, conflict preview, stable IDs, guarded refresh, cancellation and last-good snapshots. Test concurrent updates, stale previews, retry/idempotency and rollback. Preserve role authorization on server, not just UI.

### C1-06 — Shared holiday and policy context (IN PROGRESS)
Resolve CAL-07–10, CAL-15–17, CAL-20 at the model/service level. Per-member contexts and coherent persisted source data; separate reference cache from member overrides. Explicit coverage state (verified/partial/stale/unavailable/unknown); no silent fallback to empty authoritative data. Adjacent-year observed holidays; duplicate/alias reconciliation; stable provenance. Calendar, Dashboard, Trips, member profile and feeds consume consistent context. Phase 3 extends providers and UX.

### C1-07 — Historical analytics accuracy (IN PROGRESS)
Resolve CAL-19. Separate actual used from future/planned/pending. Define full days off vs fractional time and vacation intervals, union overlapping breaks, clip to selected period, avoid counting ordinary weekends unrelated to a leave-supported/travel break. Include zero-leave holiday breaks separately. Document efficiency numerator and denominator; if zero, display free break not infinity. Compare month/leave-year reports against daily ledger.

### C1-08 — Migration and compatibility (IN PROGRESS)
Add only required schema changes, preserve original IDs, historical dates, custom calendars, policies, manual adjustments, feed UIDs, notes and backup compatibility. Dry-run migration, idempotency, backup/restore and rollback tests; do not rerun historical migration destructively. Validate old and new records in local mode. Mark inferred or unknown legacy attributes instead of guessing.

## 7. Phase 2 — Calendar UI and Leave Dashboard

### C2-01 — Calendar navigation (TODO)
Create cohesive subviews: Calendar, Leave Dashboard, Annual Travel Planner, Leave Optimizer, Family Availability, Holiday & Sync Center. Keep month/week/year/schedule accessible; avoid main nav bloat. On mobile use responsive tabs/menus, sticky date/member context and bottom sheets; desktop supports side panels and keyboard controls. Persist view, date, filters and layer preferences safely. URL/deep link support where current router permits. Clear distinction between displayed members and balance subject.

### C2-02 — Calendar grids and day panel (IN PROGRESS)
Improve legibility, independent trip/leave bars, per-member avatars, half-day markers, status/approval labels, multi-day continuity, conflict badges and overflow count. Date-range selection, keyboard navigation, accessible alternatives to drag, jump to date, week numbers, existing configurable week start, search and saved layer presets. Day details explain what counts and why, with actions to open source trip or leave. Keep narrow screens usable without horizontal clipping. Color never sole status cue.

### C2-03 — Travel-specific layers (TODO)
Preserve trips, leave, holiday, custom events; optionally show flights, accommodation check-in/out, preparation deadlines, school holidays, external busy periods and candidate travel windows. Project existing source data; do not create duplicate events. Allow per-layer filters, status and member scope. Candidate windows visually distinct from committed events. Use actual scheduled data; no fabricated times. Respect private trips and member permissions.

### C2-04 — Leave Dashboard (TODO)
Show clear selected member and entitlement year, entitlement breakdown, taken, approved future, planned, pending, unallocated, accrued, carryover, expiry and deficits. Provide compact overall summary only when meaningful; separate unlimited/untracked categories. Show per-type and per-year drilldowns. Explain all metrics and confidence. Include upcoming leave, approval queue, trip coverage and action items. Keep existing edit and settings controls accessible.

### C2-05 — Leave ledger (TODO)
Build derived transaction-style chronological history with opening, accrual, adjustment, lieu, carryover, expiry, usage and commitments. Running balance by entitlement/year and scenario. Each row links to source and shows effective date; distinguish future projected transactions. Avoid duplicate authoritative ledger storage unless a justified audit model is needed. Export private CSV/JSON with scope and definitions.

### C2-06 — Forecast and scenario curves (TODO)
Plot as-of-date earned balance vs projected entitlement and remaining after approved/committed/conservative/hypothetical scenarios. Expiry markers, accrual steps, pending commitments, deficits and future unknown policy warnings. Interactive year/entitlement/member selection, date drilldown. No false precision from missing future holiday data. Validate chart series against ledger and balance model. Include multi-year forecasting with provisional entitlements explicitly labeled.

### C2-07 — Leave editing and allocation QoL (TODO)
Improve create/edit/duplicate, exact date selections, half-day AM/PM where known, exclusions, split allocations, balance before/after, overlap warnings, templates, bulk allocation, approval status overview. Duplicates reset approval and preserve only explicitly chosen details. Accessible undo with conflict feedback. Do not introduce hourly leave accounting. Keep notes-only decision.

## 8. Phase 3 — Holiday and work schedule intelligence

### C3-01 — Provider registry and verification (IN PROGRESS)
Extend existing `backend_files/holidays.js`, `services/holidayCalendars.ts`, upstream cache; do not create competing HTTP clients. Verify current official documentation for Nager.Date (https://date.nager.at/), OpenHolidays (https://www.openholidaysapi.org/), official national/regional and education calendars, authorized employer ICS. Record provider access, licensing, terms, attribution, coverage, region IDs, years, refresh policy, quotas, caching permission and failure behavior. Existing provider coverage is not assumed complete. No scraping unauthorized sources, paid mandatory APIs or invented dates.

### C3-02 — Persistent multi-year coverage (TODO)
Reference cache keyed by source/jurisdiction/region/calendar type/year/version, plus explicit per-member applicability. Load required years from planner horizon and adjacent years for observed dates. Deduplicate concurrent requests, bounded retries/backoff, stale-while-revalidate and admin-safe persistent reference fetching without granting member settings privileges. Explicit freshness, last success, coverage and retry UI. Preserve user overrides when refresh changes source rows. Partial regional data cannot masquerade as complete. Provider outage must retain last good data and flag uncertainty.

### C3-03 — Holiday reconciliation and overrides (TODO)
Normalize nominal and observed dates, stable IDs, alias/local language, holiday type, applicability and source evidence. Reconcile national/regional sources without doubling same holiday. Display conflicts for manual resolution. Explicit employer-designated replacement dates override generic weekend substitution for that member. No extra day / next working day / day in lieu semantics preserved; ensure no double credit or collisions. Cross-year replacement correct, no infinite loops. Belgian example is configurable, not automatic legal compliance.

### C3-04 — School/company/informational calendars (TODO)
Support public national/regional, employer closure/replacement, school vacations, religious/custom observances and destination holidays. Only applicable work-rest calendars reduce leave cost. School calendars constrain dependent availability, not employee leave. Destination holidays informational. Correct education system/region selection (e.g. distinct Belgian language-community calendars); verify actual provider coverage and terms before enabling. Manual and ICS sources remain fallback. Per-member follow/unfollow, explicit empty selection vs legacy workspace default, previews before applying changes.

### C3-05 — Effective-dated working schedules (TODO)
Model date ranges and recurring work patterns, fractional days, temporary schedules, custom working/rest exceptions and employer closures. No hourly accounting. Preserve legacy workingDays as default historical schedule unless user explicitly supplies effective changes. Detect conflicting intervals; preview affected leave balances and trips before save. Support shifts from five to four working days, working weekends and no-entitlement travelers. Historical periods must not change when new schedule starts.

### C3-06 — Holiday & Schedule Center UX (TODO)
Manage followed calendars, region, type, scope, coverage, refresh, original/observed date, exclusions, replacement overrides, work pattern timelines and exceptions. Show upcoming holidays and opportunity cards; source attribution and last refresh. Preview impact before mutation; preserve user changes and warn if policy incomplete. Provide keyboard/mobile accessible editing and explicit empty/error states.

## 9. Phase 4 — Leave Optimizer 2.0

### C4-01 — Deterministic candidate generation (TODO)
Use canonical per-member day projection for any bounded window. Generate free long weekends, one-day bridges, holiday clusters, short/medium/long breaks and arbitrary desired duration. Include ordinary weekend-only opportunities, company closures and working exceptions. Respect exact start/end and local dates, half-day costs and existing commitments. Do not label unavailable or conditional dates as confirmed. Each candidate contains exact requested dates/fractions, entitlement-year allocation, shared availability, total consecutive full days, partial edge availability, incremental leave cost, existing leave already used, holidays/weekends, uncertainty and explanation. Deduplicate identical windows. Define efficiency as clearly labeled total or incremental ratio; free breaks separate.

### C4-02 — Global portfolio optimizer (IN PROGRESS)
Replace or extend greedy planYear. Use weighted interval scheduling with budget-aware DP for simple integer half-day budgets; for multiple members/types/years and complex constraints use deterministic bounded constraint search or justified solver. No mandatory AI or paid service. Hard constraints: eligibility, per-member/type/year budget, expiry/accrual as of candidate dates, reserve, fixed commitments, unavailable windows, exact duration limits, nonoverlap and required spacing, selected travelers. Soft preferences: preferred months, balanced distribution, trip count/length targets, efficiency, fewer long gaps, season preference passed from Trip Studio if available. Explicitly document objective, tie-break order, bounds, optimality status and timeouts. Never claim global optimum for heuristic or truncated search. Validate selected plan as a whole with canonical ledger because carryover and accrual interact across candidates. Compare small cases to exhaustive oracle; benchmark larger horizons; return best feasible result and explanation if limits reached.

### C4-03 — Planning strategies and constraints UI (TODO)
Full workspace with presets Maximum vacation days, Balanced, Long-haul, Weekend explorer, Family; user-editable objectives, min/max break length, desired number of trips, excluded/preferred months, minimum separation, fixed bookings, leave reserve, type/year limits, approval uncertainty, expiring carryover priority. Distinguish hard from soft constraints. Preview trade-offs; no feasible plan explains limiting constraints and suggests relaxing specific preferences, never silently violates them. Preserve quick holiday suggestions in existing sheet.

### C4-04 — Holiday Explorer (TODO)
Visual day-by-day bridge calendar showing working, weekend, applicable holiday, closure, existing leave, additional leave, half-day, uncertain and blocked states. Show free breaks and best-value/longest alternatives; exact dates, cost, total days, incremental gains and member-specific details. Filter duration, date range, entitlement and family. Reuse same engine as annual planner. No hardcoded holiday examples as live data.

### C4-05 — Find My Travel Window (IN PROGRESS)
Inputs: earliest departure, latest return, desired duration or range, selected members, maximum additional leave per member/type/year, reserve, fixed/excluded dates, conditional approval policy and optional destination season windows supplied by Trip Studio. Return ranked feasible date windows, exact allocations, shared availability, evidence/uncertainty, conflicts and reasons. Include zero-leave results, cross-year windows, half-day edges where valid, and explain no result. Expose reusable typed read-only service for Trips/Trip Studio. No destination recommendations generated here.

### C4-06 — Scenario comparison (TODO)
Generate diverse named alternatives (relaxed, balanced, adventure, user-defined). Save isolated scenario snapshots with source versions; manual edits, compare trips, days off, leave by member/type/year, longest break, reserve, pending approvals, expiry and efficiency. Scenario drafts do not deduct real balances or mutate approved leave/trips. Revalidate against fresh inputs before apply, show diff and conflicts. Only explicitly committed selected scenario creates real draft/planned records according to user's choice; never submit or approve externally.

### C4-07 — Exact plan application (TODO)
Apply individual or all selected breaks with atomic version-aware operation, idempotency key and explicit preview. Preserve exact selected dates/fractions, link existing trips when authorized, keep unassigned windows separate. Recompute saved cost and detect mismatch before commit. No duplicate overlapping drafts on repeat apply without confirmation. Undo only unchanged generated entities; later edits require conflict review. Test stale holiday data and concurrent approvals.

### C4-08 — Optimizer performance and explanation (TODO)
Bound horizon and candidate count transparently; support at least practical 12–24 month windows, cancellation, progress for expensive computations, worker/backend only if needed and appropriate. Stable ordering and reproducibility. Benchmark against greedy baseline and exhaustive oracle; report time, memory, candidate count and optimality. Show why each selected break wins and why alternatives were rejected; do not expose private busy details.

## 10. Phase 5 — Annual and family travel planning

### C5-01 — Annual Travel Planner workspace (TODO)
Provide an annual timeline and allocation workspace, not a second trip database. Display fixed trips, tentative trips, unassigned travel windows, public holidays and individual leave allocations by month. Start with actual entitlements and existing commitments. The user can set a planning budget within or separately from actual entitlement, reserve emergency leave, define target trip count and duration mix, pin fixed dates, add unassigned windows, and move tentative windows with explicit impact previews. Support 3–4 trips as a common example, not a hardcoded limit. Show travel days versus additional leave days, committed versus hypothetical, remaining by member and entitlement year, and gaps/conflicts. Year switching must distinguish calendar year from policy year. Maintain independent hypothetical scenario data; no real records created just by dragging a scenario. Use responsive horizontal timeline with an accessible list alternative.

### C5-02 — Travel window and trip assignment (TODO)
Associate a candidate window with existing trip ID or a wishlist entry using stable references. Avoid copying destination metadata. Offer unassigned windows without a destination. Preview eligibility before conversion; allow creating a tentative trip through existing Trips creation contract only on explicit action. Do not copy reservations or change external bookings. Preserve scenario history and relation to eventual real trip. Show already allocated leave vs incremental cost; prevent duplicate commitment if a trip already has linked leave. No changes to Trip Studio recommendation engine.

### C5-03 — Multi-year travel roadmap (TODO)
Provide configurable multi-year horizon (default practical 3–5 years, extendable with pagination to longer plans), annual leave targets, target trip counts, preferred travel seasons, approximate durations and estimated leave allocations. Distinguish exact dates from month/year-only intentions. Link Atlas wishlist and existing trips; expose unassigned slots and prioritization. Future policies, holidays and school calendars are provisional until known; allow clearly labeled planning assumptions such as 25 days/year without creating entitlement records. Display budget/reserve/shortfall per year and member; no carryover invented. Move tentative allocations between years and show impact. Multi-year annual travel budget may be stored as a planning target; actual expenditure and financial records remain Trips ownership. No competing wishlist or travel recommendation catalog.

### C5-04 — Family availability engine (IN PROGRESS)
Compute intersection of individual daily/partial-day availability, not union. For each member, classify free, achievable via additional leave, conditional on approval/unknown data, or blocked. Require compatible half-day intervals when known; otherwise express uncertainty. Distinguish actual non-work time from spending a new leave allowance. Include applicable company/school calendars, known work schedules, existing trips and private busy periods, exclusions and overrides. Children, students, retirees and non-entitlement members must not be assigned fictional leave. School breaks are availability constraints only; unknown education calendars cannot assert availability. Support arbitrary authorized selection; empty selection is not everyone free. Allow individual member overrides and explicit assumptions, with source attribution.

### C5-05 — Family Availability Planner UI (IN PROGRESS)
Build aligned member rows, shared availability row and heatmap/timeline over selected date range. Show confirmed versus achievable versus conditional versus blocked dates using text, patterns and color. Select members, duration, dates, entitlement budgets and reserve; open exact day explanation without private appointment details. Display candidate windows sorted by feasibility and cost, per-member allocations and approval status. Support individual and group plans, varying participation per trip, independent outbound/return dates if existing trip contract supports them, and dependent travelers. On small screens use stacked day/period cards or scrollable accessible table. Do not reveal private leave categories or event titles beyond authorization.

### C5-06 — Multi-traveler trip readiness (TODO)
Provide shared typed readiness service using existing leavePlan/tripLeave utilities. For each actual participant show workdays requiring coverage, existing approved/planned/requested leave, gaps, exact additional cost by policy/year, balances, uncertainty and conflicting commitments. Distinguish entitlement sufficiency from confirmed availability and employer approval. No generic overall green status if any applicable traveler is unknown or blocked. Include non-entitlement travelers without forcing leave. Use shared component/API in Calendar and Trips when stable, preserving current participant access controls. Action links to individual leave editor only for authorized members; no automatic booking or employer action.

### C5-07 — Rescheduling impact and coordination (TODO)
Compare original vs proposed trip date range and participants. Compute additional/released leave, entitlement/year changes, expiry and accrual implications, holiday differences, approvals requiring review, per-member conflicts and remaining balances. Preserve manually distinct leave dates, exact allocations and standalone leave. Do not silently move approved leave. Let user keep, unlink or create proposed changes where authorized; explicit action, transaction, version check, audit trail. Trips 2.0 owns booking impact and date changes; Calendar returns read-only preview and participates in the existing mutation contract only after confirmation. Never imply a provider or employer accepted the change. Handle cancellation, archive, removal of traveler, deletion and cross-year movement. If Trips workstream is not ready, expose tested service and defer adapter without changing its code.

### C5-08 — Cross-module travel-window contract (TODO)
Define read-only typed interfaces for `calculateLeaveCost`, `getMemberAvailability`, `findTravelWindows`, `getTripLeaveReadiness`, `previewDateChange`, and annual allocations (names illustrative; use current conventions). Inputs include member scope, date range, entitlement constraints, context/version and status assumptions. Outputs include exact allocations, evidence, availability classification, missing data and rationale. Reuse shared model and server permission enforcement. Trip Studio may supply desired season/date windows but Calendar never generates destinations. Provide integration fixtures, documentation and backwards-compatible adapters, avoiding changes to active feature branches.

## 11. Phase 6 — Synchronization, insights and interoperability

### C6-01 — Existing ICS feed correctness (IN PROGRESS)
Inspect `backend_files/icsFeed.mjs`, calendarExport and feed options, token generation/authorization, actual server endpoint and tests. Preserve stable UIDs, correct DTEND exclusive semantics for all-day events, date/time zone handling, line folding/escaping, sequence/revision behavior, cancellation and reminders. Resolve CAL-18: use appropriate member-specific observed holidays, deduplicate reference data, distinguish nominal/informational holidays if separately selected. Preserve trips/flights/stays/activities/transport/leave options. Represent requested/planned as tentative and approved as confirmed where supported; exact leave days and exclusions must not be represented as continuous full days incorrectly. Half days without explicit time should be labeled accurately rather than assigning imaginary times. Preserve privacy redaction and member access. Test DST, overnight flights, year boundary, duplicates and update semantics. Do not promise instant external calendar refresh; client controls polling.

### C6-02 — Feed management UX and security (TODO)
Provide clear feed options, member scope, included layers, privacy preview, subscribe/copy/download actions, revocation and regeneration using existing secure token infrastructure. If multiple scoped subscriptions are feasible, offer separate private feeds (e.g. trips only, personal leave, household busy) with independent tokens and access checks. Treat token URL as bearer secret; no analytics/logging leakage, no public listing, no secret in screenshots. Revoke on access changes per policy; ensure client-visible content reflects allowed scope. Explain that copied events may persist in external clients after revocation. No required external exposure of NAS; use existing secure access and user-configured endpoint. Test token rotation, revoked access, private trip redaction and isolation.

### C6-03 — Read-only external calendar import (TODO)
Support manual ICS upload and authorized read-only subscription to user-provided ICS feeds. Preview parsed events, calendar identity, categories, range, timezone, recurrence, exclusions, overrides, cancellations and duplicates. Normalize into external source references, not native trips or leave unless explicitly converted. Handle RRULE/RDATE/EXDATE/RECURRENCE-ID, all-day exclusive end, TZID/floating time and DST using vetted parser; bounded expansion/horizon/event count. Use source ID + UID + recurrence instance for idempotent reconciliation; updates and removals must not erase unrelated manual entries. Keep last successful snapshot on failure; show status, freshness and retry. Never fetch arbitrary unsafe URLs: SSRF protection including redirects, DNS/IP checks, private/link-local/metadata addresses, size/time/rate limits and allowlisted schemes. If explicitly supporting trusted local CalDAV endpoints, use separately configured administrator allowlist with scoped network permissions, not bypass of general URL safety. No scraping calendar UI or undocumented private endpoints.

### C6-04 — Availability-only calendar imports (TODO)
Default external work calendars to free/busy or locally reduced busy intervals when possible. Store only required interval, source and status; avoid meeting titles, descriptions, participants, locations and attachments unless user explicitly opts in for a private full-detail calendar. Do not export busy-source metadata publicly. Respect transparent events, canceled instances, tentative busy states and full-day boundaries. Imported busy events block or condition availability; do not subtract annual leave or grant time off automatically. Allow configurable conflict semantics and work/school/company mapping with preview. Disconnection deletes or disables imported data according to explicit choice; preserve manually created records. Explain stale availability when connection fails.

### C6-05 — Optional authorized connectors (TODO)
Evaluate Apple/iCloud, Google and Microsoft read-only integrations and standards-based CalDAV/free-busy, using official documented APIs, available permission scopes and current terms. ICS/manual read-only path remains complete without OAuth. Implement only genuinely supported providers within approved access and budget; if credentials, registration, consent or terms are unavailable, mark provider-specific work BLOCKED with evidence and supported fallback. Secure secrets server-side, encrypted where appropriate, never log or expose to client; token refresh/revocation, least privilege and disconnect. No automatic external write-back or employer leave submission. Record licensing/API verification date and limits. Do not require commercial API or personal credentials to run tests.

### C6-06 — Action center and reminders (TODO)
Extend existing leaveInsights, LeaveAttention and LeaveReminders. Generate deterministic actionable notices: carryover expiry, unallocated entitlement, pending approval approaching trip, member coverage gaps, policy shortfall, missing holiday year, stale external source, candidate holiday bridge, conflicting dates. Rank by urgency and evidence, link to remediation, support dismiss/snooze with stable dedupe key; reappear only when materially changed. In-app default per approved decisions; optional shared notification service only if authorized and available. Do not send sensitive leave categories or work-calendar details in notification by default. No claims of employer approval.

### C6-07 — Time Off Report and historical analytics (TODO)
Editorial annual report with large numbers and restrained charts, time off consumed, vacation time associated with leave/trips, incremental non-working days leveraged, efficiency, free holiday breaks, longest confirmed break, trip count, leave by month/type, unused/expired/carried leave, trip vs non-trip, planned vs actual, family shared time and year-over-year comparisons. Keep actual and projected report modes separate; no future vacation represented as historical. Use shared `leaveInsights.ts` and canonical calculation. Provide coverage, date/leave-year scope, numerator/denominator and drilldown; untracked/unknown metrics explicitly absent. Privacy-aware private PNG/PDF/CSV export where existing export infrastructure supports it; no public sharing requirement. Original visual design, no copied assets.

### C6-08 — Data interoperability and cross-module adapters (TODO)
Provide structured export/import for calendar settings, entitlements, leave records and private annual plans where appropriate; versioned schema, preview, mapping, validation, stable identities, idempotency and authorization. Existing backups remain authoritative and include new records as appropriate. Integrate Dashboard, Member profile, Trips 2.0, Atlas wishlist and Trip Studio using established contracts and feature flags; verify consistent calculations across all. Do not modify unfinished modules beyond explicitly authorized stable adapters; record blockers. Map/Flights consume availability or projected events only where relevant, no ownership change. Provide printable annual calendar using existing export support and private member scope.

## 12. Phase 7 — Production readiness

### C7-01 — Functional and regression suite (TODO)
Implement and execute acceptance matrix below. Use repository test runner and actual commands; verify frontend/backend type checks, lint, unit, API/integration, migration and production build. Preserve existing behavior beyond approved changes. Test in local/demo and authenticated backend modes. Add randomized/property tests for civil dates, fractional overlaps, budget conservation, cross-year allocation, global optimizer constraints and recurrence limits. Compare old/new results on fixtures and explain changes. No tests marked passed unless executed.

### C7-02 — Security and privacy (TODO)
Review backend authorization for member policies, leave, scenarios, calendars, imports, feeds and exports. Preserve approved household read behavior unless explicitly revised; avoid broadening visibility, ensure external calendar busy-only privacy and member-level restrictions. Prevent cross-workspace access, IDOR, unsafe URL fetching, secret leaks, resource exhaustion, injection in ICS/exports, unsafe recurrence expansion and malicious imports. Test permissions for owner/admin/member/viewer as actually implemented. Audit logs minimize sensitive data. No production data in fixtures or public repo.

### C7-03 — Performance and resilience (TODO)
Measure baseline vs final for member counts, horizon, leave entries, recurrence expansion and candidate search. Avoid unbounded day loops, repeated provider requests, unnecessary whole-history loads and main-thread blocking. Cache derived data by input version/scope; invalidate after mutations. Use bounded jobs, retries, cancellation and idempotency. Validate NAS resource usage with synthetic/local benchmarks; do not claim real NAS measurements without access. Degraded providers must not corrupt calculations. Record regressions and fix or justify.

### C7-04 — Browser visual and accessibility review (TODO)
Use Playwright or existing browser infrastructure to capture before/after screenshots in light/dark at 320, 390/430, 768 and 1440 px. Validate actual keyboard/touch interactions, range selection, drag alternatives, focus, dialogs, screen-reader labels, reduced motion, contrast and color-independent state. Test long labels, localization, missing data, dense schedules, large numbers, overlapping bars and 20-member stress case. No generic dashboard aesthetic: clear hierarchy, concise labels, meaningful editorial reports, restrained palette and consistent WanderGrid tokens. Visual defects must be addressed before completion. If browser cannot run, mark evidence blocked, not done.

### C7-05 — Release and handover (TODO)
Independent product/technical review of all requirements, resolve worthwhile issues within approved scope. Document changes, migrations, backup and rollback, API contracts, provider settings and limitations, optimizer objective and proof/heuristic status, privacy model, local mode, test outcomes and screenshots. Update relevant roadmap/handovers and status register. No merge/deploy without authorization. Record unresolved dependencies and exact next action for another agent. Ensure no concurrent workstream changes inadvertently included in PR.

## 13. Acceptance matrix — mandatory scenarios

Use deterministic synthetic dates and test fixtures, not assumptions about a country's actual law or holidays. Record actual test identifier/evidence per scenario. The following cases are required in addition to existing regressions.

| ID | Scenario | Expected result | Checkpoint evidence |
|---|---|---|---|
| AC-01 | Full-day leave on Monday–Friday schedule | Correct working-day cost; weekends excluded. | Unit pass · `calendarModel.test.ts` working-day counts |
| AC-02 | Half-day leave | 0.5 cost; not full-day availability. | Unit pass · `leaveRules.test.ts` daily availability |
| AC-03 | AM versus PM leave | Complementary or overlapping halves handled accurately; unknown half not fabricated. | Known AM/PM tests passed. Unknown-portion policy pending. |
| AC-04 | Excluded Wednesday in five-day entry | Wednesday remains working unless separately covered. | Unit pass · `leaveRules.test.ts` exact date exclusions |
| AC-05 | Overlapping two entries | Daily cap, deterministic allocation and explanation. | Unit pass · `leaveRules.test.ts` duplicate and complementary claims |
| AC-06 | Requested leave | Conservative reserve, conditional availability, not approved. | Unit pass · `leaveRules.test.ts` conditional coverage and pending reserve |
| AC-07 | Draft/rejected/cancelled leave | Correct exclusion from authoritative booked/used balance. | Unit pass · `leaveEntry.test.ts` counted states |
| AC-08 | Past trip with legacy inferred approval | Historical record preserved and provenance explicit. | API and unit passes · legacy restore and inferred approval |
| AC-09 | Confirm upcoming trip while leave unapproved | No automatic employer approval. | Unit pass · `leavePlan.test.ts` linked-entry approval default |
| AC-10 | Trip and leave bars overlap | Independent status and exact member coverage visible. | Calendar model verified separate items. Dense multi-member visual scenario pending. |
| AC-11 | Two members with different workweeks | Shared availability intersection correct. | Focused unit pass · `sharedTravelWindows.test.ts` working weeks |
| AC-12 | Two members follow different holidays | One person's holiday not shared free day. | Focused unit pass · distinct member holiday contexts |
| AC-13 | Dependent without work entitlement | No invented allowance; school constraints applied if known. | Pending |
| AC-14 | Missing school calendar | Availability unknown/conditional, not guaranteed. | Pending |
| AC-15 | Company closure on workday | Applicable member cost reduced; other members unaffected. | Pending |
| AC-16 | Working weekend exception | Weekend not automatically free. | Unit pass · closure and weekend work in optimizer tests |
| AC-17 | Work schedule changes midyear | Historic leave unchanged; future dates use new schedule. | Pending |
| AC-18 | Explicit employer replacement date | Generic substitute overridden, no double credit. | Pending |
| AC-19 | Two weekend holidays collide | Distinct observed dates or explicit policy-defined outcome. | Focused unit pass · existing collision regression |
| AC-20 | December holiday observed in January | Correct adjacent-year coverage and observed-date accounting. | Pending |
| AC-21 | Same holiday in two calendars, conflicting inclusion | Stable reconciliation/explicit override; no silent arbitrary winner. | Unit pass · `holidayYears.test.ts` both duplicate orders |
| AC-22 | National source lacks regional holiday | Partial coverage or reconciled regional source; no false completeness. | API provider fixture passed · incomplete regional result or fallback |
| AC-23 | Holiday provider fails then recovers | Last-good snapshot, warning, retry, consistent modules. | Pending |
| AC-24 | Non-admin fetches new holiday year | Shared reference data consistent without unauthorized settings edit. | Pending |
| AC-25 | Missing entitlement/settings request | No authoritative zero/reset; degraded state and recovery. | Desktop and mobile Playwright passed · failed entitlement refresh |
| AC-26 | Non-January entitlement year | Correct date attribution and clear calendar-year labels. | Unit and Chrome pass · April policy split and independent label |
| AC-27 | Cross-year trip | Separate policy budgets and exact allocation. | Unit pass · distinct entitlement-year rows from Trip preview. Scenario application pending. |
| AC-28 | Carryover expires during planning horizon | Eligible lots consumed only before expiry; ledger matches forecast. | Unit pass · independently entitled carryover lots. Portfolio fixture pending. |
| AC-29 | Monthly accrual | Earned vs projected distinguished; ineligible borrowing not assumed. | Unit pass · dated accrual, adjustments and lieu credits. Portfolio fixture pending. |
| AC-30 | Unlimited or untracked entitlement | Not added to finite totals; eligibility and uncertainty clear. | Pending |
| AC-31 | Greedy counterexample | Global optimizer finds best feasible solution under objective or labels bounded heuristic; oracle comparison. | Exhaustive oracle passed for the scalar planner. Multi-budget oracle pending. |
| AC-32 | Different entitlement/year budgets | No global aggregate budget overspend hidden by another year/type. | Pending |
| AC-33 | Reserve and fixed trip | Reserve preserved and fixed dates untouched. | Focused travel-window tests cover reserve and trip overlap. Portfolio fixture pending. |
| AC-34 | Minimum spacing and excluded months | Hard constraints respected; preferences clearly differentiated. | Pending |
| AC-35 | Free holiday bridge | Zero additional leave, separate from ratio ranking. | Pending |
| AC-36 | Weekend-only calendar | Valid opportunities despite no holidays; missing coverage labeled if applicable. | Chrome passed a zero-leave weekend window. Conditional source coverage unit passed. |
| AC-37 | No feasible family window | Explanation and specific constraint suggestions, no fabricated plan. | Focused unit pass · exact shortfall, overlap, reserve and missing-data reasons. |
| AC-38 | Exact candidate with excluded date | Saved cost and dates exactly match preview after reload. | Unit pass · exclusions round-trip. Browser scenario application pending. |
| AC-39 | Reapply same scenario | Idempotent or explicit duplicate warning; no double commitments. | Pending |
| AC-40 | Stale scenario after holiday or balance change | Revalidate and preview differences before commit. | Pending |
| AC-41 | Edit generated leave then undo | Newer edit preserved, conflict shown. | API pass · stale undo preserves the newer draft and the other draft in the batch |
| AC-42 | Failed multi-record commit | Atomic rollback, no partial allocations. | API pass · unauthorized batch rolls back and stale undo preserves the batch |
| AC-43 | Move approved trip-linked leave | No silent employer approval or date change; review required. | Existing approved-leave protection covered by `leaveEntry.test.ts`. Extended impact review pending. |
| AC-44 | Cancel/delete trip | Preserve independent leave and unlink according to existing rules. | Pending |
| AC-45 | Future multi-year assumptions | Provisional budgets/holidays separated from actual entitlements. | Pending |
| AC-46 | Compare annual scenarios | No mutation of live records; consistent metrics and source versions. | Pending |
| AC-47 | Imported recurring ICS with EXDATE and moved instance | Correct bounded expansion, no duplicate instance. | Pending |
| AC-48 | ICS all-day and DST boundary | Correct local dates, exclusive end, no shifted holidays. | Pending |
| AC-49 | Observed holiday in subscription | Member-specific observed date and correct scope. | Token feed API pass · next-year observed date, exclusive end and stable UID. |
| AC-50 | External busy interval | Blocks availability without deducting leave; private title not exposed. | Pending |
| AC-51 | External source outage | Last-good snapshot and stale marker, no silent free availability. | Pending |
| AC-52 | Unsafe URL or oversized ICS | Block safely, no internal network access or resource exhaustion. | Pending |
| AC-53 | Revoked feed token or wrong member | Unauthorized access denied. | Focused token rotation regression passed. Scoped subscriptions pending. |
| AC-54 | Private trip/event in export | Redaction enforced server-side and preview consistent. | Pending |
| AC-55 | Actual annual report with future leave | Future entries excluded from historical actual metrics. | Unit pass · separates historical from forecast time off |
| AC-56 | Year-end carryover and overlapping breaks | No double counting, correct clipping and documented efficiency. | Pending |
| AC-57 | Cross-module same member/date input | Identical cost and availability in Calendar, Trips, Dashboard and member profile. | Focused same-input frontend counts passed. Full availability and feed parity pending. |
| AC-58 | Migration old backup | Stable IDs, leave states, policy data and feed UIDs preserved; idempotent restore. | Focused API pass · legacy restore and stable leave IDs. Full migration matrix pending. |
| AC-59 | Responsive keyboard and touch flows | All core actions usable and accessible, no overflow or hidden approval state. | Chrome keyboard/touch and viewport checks passed. Full accessibility matrix pending. |
| AC-60 | Large multi-member/multi-year planning dataset | Bounded computation, reproducible feasible results, cancellation and measured performance. | Local calculation baseline and checkpoint benchmark recorded. Cancellation and browser stress pending. |


## 14. Design reference and acceptance direction

Treat Google Calendar/Fantastical/Apple Calendar as inspiration for layered navigation and scheduling, Timeanddate for holiday clarity, Leave Dates/VacationCounts for personal leave presentation, Wanderlog for travel linkage, and Flighty for editorial annual reports. These are inspiration candidates from the prior review, not a verified feature comparison or integration requirement. Review current examples if useful, use original WanderGrid design and preserve global design tokens. No proprietary assets.

Design hierarchy: date and selected member first; calendar view and layer controls second; contextual detail and actions third. Separate actual/approved from projected/conditional and missing data through text and visual semantics. Annual planner is a workspace, not a tiny modal. Dashboard shows balance and forecast with drilldowns. Holiday cards show exact days. Family view aligns individual schedules and shared availability. Time Off Report is editorial and compact, not a sea of nested generic KPI cards. Proposed calendar palette is restrained teal/blue for time and availability, distinct travel/holiday/uncertainty colors mapped to existing semantic tokens; adapt to current design language instead of hardcoding palette. Use accessible charts/tables and responsive fallbacks. All mock figures from the prior discussion are illustrative and must never be hardcoded.

## 15. Example product walkthrough (synthetic)

A household member has an illustrative 25-day annual planning budget and wishes to retain 3 days as reserve. They want four trips, one longer than two weeks, with certain months excluded. Another member has a different workweek and holiday rules; a dependent has a school calendar. The user opens Annual Travel Planner, imports existing confirmed trips and pins their windows, sets target duration and preferences, runs the Family/Balanced optimizer, compares scenarios and sees per-member actual additional leave, approval uncertainty, policy year and reserve. The selected candidate is linked to an Atlas wishlist item or remains unassigned. Trip Studio can later consume the feasible date window and supply destination season constraints; it does not duplicate availability. The user chooses to create draft leave only, previews exact dates and applies. Calendar recalculates and confirms the same cost. Later a trip is moved; Calendar previews effects on every traveler, approved leave remains unchanged until explicitly reviewed, and Trips handles reservation impact. At year's end, the report uses actual evidence, not the hypothetical scenario. No personal data, holiday dates or leave balances in this walkthrough are assumed real.

## 16. Living execution register

All tasks initially TODO; maintain detailed evidence in this document. The counts below refer to implementation tasks, not audit findings or acceptance tests.

| Phase | Task IDs | Current checkpoint |
|---|---|---|
| 0 | C0-01–C0-04 | Inventory and design decisions recorded. Audit and stress evidence in progress. |
| 1 | C1-01–C1-08 | Foundation changes and focused regressions in progress. |
| 2 | C2-01–C2-07 | Narrow Calendar controls fixed within C2-02. |
| 3 | C3-01–C3-06 | Provider verification, v4 migration and regional fallback in progress. |
| 4 | C4-01–C4-08 | Exact single-budget portfolio selection and reusable window search in progress. |
| 5 | C5-01–C5-08 | Shared window service and a first Calendar search surface in progress. |
| 6 | C6-01–C6-08 | Member-specific holiday observance added to subscriptions and downloads. |
| 7 | C7-01–C7-05 | TODO |

### Task evidence template

- Task ID / status / owner / current branch and commit:
- Confirmed requirement and scope:
- Files changed and architecture decision:
- Migration and rollback:
- Provider verification (official URL, access, terms, date, limits):
- Test commands and actual results:
- Browser screenshot paths and visual findings:
- Dependency or blocker, fallback, next step:

### Audit and acceptance tracking

Maintain a row for each CAL-01–22 with reproduction, status, fix and test. Maintain a row for each AC-01–60 with test identifier, actual execution status and evidence. Keep provider verification ledger, migration ledger and visual review ledger. At every phase checkpoint record baseline/current SHA, completed IDs, remaining IDs, known limitations and exact continuation instructions.

### Phase 0 checkpoint — 2026-12-08

Baseline `46de681622e772239aea9600dcdc4dc2712f0e80` on `codex/calendar-2-0`, branched from the locally available `origin/main`. The roadmap's audit commit `10ad4e9d` is an ancestor. No changes to the Calendar view, leave model or ICS feed between those commits; Trips date shifting landed in #187 and Atlas 2.0 in #188. Flights 2.0 and 2.1 code is present on the baseline. The original checkout has a branch-only Atlas roadmap/version commit and untracked screenshots. The separate Map review PR #192 is open and outside this branch. `feat/trips-2-0` remains a separate branch; main already has the dates proposal/apply/undo contract. Trip Studio has a typed date-window/seasonality planner but does not own member availability. Calendar adapters should read these contracts and actual source IDs. Atlas owns wishlist identity, Trips owns reservations, and Flights/Map changes belong to their own branches.

The current Calendar is React/TypeScript with the `rp-*` tokens and shared new UI primitives; the Express server stores records in PostgreSQL JSONB and the local-mode data service uses localStorage. Existing feature inventory includes Month/Week/Year/Schedule, filters and layers, leave states, keyboard range selection, per-type entitlement years, ledger inputs, holiday rules, trip leave checks and per-user token feeds. Leave migrations 0004 and 0005 and backup restoration already preserve legacy records. Household read and admin/self write permissions are enforced on the API. Versioned writes and server transactions already exist; the batch delete API needs a version precondition for safe optimizer Undo. The standalone ICS renderer currently does not use Calendar's effective dates, and the holiday proxy has one-day upstream caching separate from saved configs. No schema changes at this checkpoint.

#### Source audit

| ID | Baseline finding and reproduction | Verification | Checkpoint resolution |
|---|---|---|---|
| CAL-01 | `CalendarNew` builds whole-day sets from entry spans; an AM-only weekday is presented as booked in both optimizer paths. | Reproduced model cost 0.5 versus set membership. | Optimizer no longer treats a half day as fully booked. Exact complementary-half optimizer apply is pending. |
| CAL-02 | Both optimizer sets include an excluded workday in a leave entry. | Reproduced model cost 0 versus set membership for the excluded date. | Both optimizer paths use exact exclusions from the canonical projection. |
| CAL-03 | Both sets include requested leave as fully free. | Confirmed in both optimizer call sites; scenario test pending. | Requests are conditional and reserve allowance. Optimizer skips conditional days and explicit window searches can include them. |
| CAL-04 | `leaveOptimizer.planYear` sorts candidates by adjusted efficiency and commits the first affordable non-touching candidate. | Source confirmed; exhaustive counterexample fixture pending. | Exact scalar interval solution passed the exhaustive oracle. Joint policy constraints remain pending. |
| CAL-05 | `YearPlanInput.budget` is a single number independent of entitlement, date or eligibility. | Source confirmed; cross-year feasible-plan regression pending. | Trip options use each entitlement year. Travel-window reserve and dated funding are checked. The annual plan still has one user-entered budget. |
| CAL-06 | `suggestBreaks` and the year plan's free list call `daysOffRuns` using weekdays and public holidays alone. | Source confirmed; closure and working-weekend fixture pending. | Holiday suggestions and free breaks consume company closures and working-weekend exceptions. |
| CAL-07 | `configsFor(configs, inView)` returns a union and no shared availability query exists. | Source confirmed; validate intersections against separate contexts. | Existing shared-window search intersects individual projections. A full family availability timeline remains pending. |
| CAL-08 | `CalendarNew` passes the balance subject's observance rule to the combined calendar. | Source confirmed; two-member fixture pending. | Combined Calendar keeps distinct observed dates per member. The holiday-year test verifies member applicability. |
| CAL-09 | `CalendarNew` marks a fetch as tried before it starts and discards rejections. | Source confirmed; retry browser test pending. | Visible retry and incomplete-data state implemented for failed missing-year loads. Dedicated provider outage UI case pending. |
| CAL-10 | Successful non-admin fetch goes to component state while `useLeaveRules` uses saved configs. | Source confirmed; cross-module/API regression pending. | Still open. Non-admin reference hydration needs a shared persistent store. |
| CAL-11 | `linkedEntryFor` sets new Upcoming/Past entries to approved before checking whether the member tracks approval. | Source confirmed; preserve shipped migration semantics and add a separate creation regression. | New trip-linked entries use request state with approval tracking. Legacy restoration and provenance tests passed. |
| CAL-12 | `planAll` and `planBreak` pass only the first and last dates. | Source confirmed; round-trip regression pending. | Drafts save explicit exclusions for non-selected dates. Half-day optimizer application and stale plan revalidation remain pending. |
| CAL-13 | `buildItems` merges leave into a trip bar; day details retain linked entries. | Source confirmed; verify member and status visibility in each view. | Trip and leave items are visible independently in grids. Day details retain contextual grouping with individual status. |
| CAL-14 | `planAll` calls `applyBatch` with plain IDs on undo. | Source confirmed; exercise edit-then-undo after adding strict delete versions. | Versions guard generated drafts and individual Calendar Undo. The API regression verifies an edited draft survives. |
| CAL-15 | `holidayDays` deduplicates nominal date/name in iteration order before resolving inclusion. | Source confirmed; conflicting order fixture pending. | Duplicate exclusions deterministically take precedence. Both source orders passed. |
| CAL-16 | `holidays.listHolidays` returns the first nonempty Nager result for a region, even if it is entirely national. | Source confirmed; verify official provider coverage and paired fixtures. | A national-only Nager result uses available regional OpenHolidays rows. Inadequate regional coverage is labelled partial. |
| CAL-17 | `holidayDays` can observe a December holiday in January when both calendars are loaded, but missing-year hydration does not require the previous year. | Partial support; boundary/collision and coverage regression pending. | Prior-year hydration is requested for saved calendars. A cross-year feed regression passed. Persistent adjacent-year coverage remains pending. |
| CAL-18 | `icsFeed.holidayEvents` sets event dates directly from the nominal saved row. | Source confirmed; effective-date and stable-UID regression pending. | The subscription and download use shared observed dates and stable UIDs. Informational holidays are labelled. |
| CAL-19 | `timeOffBought` sums ledger cost but counts dated spans as full time off and includes pending/future days. | Source confirmed; actual/forecast and partial-day fixture pending. | Historical and forecast metrics are separated. Time off honors exclusions, partial days and period bounds. |
| CAL-20 | `useCalendarData` converts optional fetch failures into empty/null and commits them as a second snapshot. | Source confirmed; refresh failure tests pending. | A failed entitlement refresh retains the last confirmed snapshot. Desktop and mobile Playwright passed. |
| CAL-21 | Refreshes have no request-generation check and existing snapshots can be applied out of order. | Source confirmed; deferred-response and optimistic-write tests pending. | Calendar uses the shared query generation guard and a single snapshot. Dedicated delayed-response tests are pending. |
| CAL-22 | `balanceYear` follows a calendar cursor year even when entitlement types start in different months. | Source confirmed; leave-year range helper already exists. | Calendar selection and entitlement year are independent. April policy rows and labels are verified. |


#### Recorded baseline checks

- Existing Calendar Playwright smoke ran against a production build and synthetic pg-mem. Desktop and mobile both passed.
- `npm test` in the frontend executed 1,153 passing tests. Two unrelated Flights suites failed to collect because Vite rejected the MapLibre worker outside the linked dependency root. The isolated dependency layout is being corrected.
- `npm test` in `backend_files` with local ephemeral ports enabled passed 544 tests, with one real PostgreSQL test skipped.
- Node 24, seven passes of the existing `memberLeaveDays` calculation using overlapping synthetic spans: 1 member / 1 year / 100 entries median 0.57 ms, max 5.39 ms; 5 / 5 / 1,000 median 6.04 ms, max 6.71 ms; 20 / 10 / 10,000 median 60.06 ms, max 62.45 ms. One 24-month `planYear` run took 17.73 ms and returned 12 breaks using 24 leave days for 48 days off. These are local calculation timings, not browser, server or NAS measurements.
- An initial 320 px light fixture showed the Calendar with the named half-day in 512 ms and 10 observed API requests. This observation is a single local navigation sample. See the recorded implementation checkpoint for the completed screenshot matrix.

#### Calculation and data decisions

Keep `calendarModel.ts` as the authoritative owner of civil-day work and leave portions. Use AM/PM half-day claims on a working date, honoring existing booked-before-requested ordering and exclusions. Duplicate claims for the same half should not consume the other half. Keep explicit legacy split allocations attributed under their existing target-year contract. Availability reports should separate confirmed, planned and requested coverage while balance reservations retain the current counted states. A derived projection may mark coverage unknown when policy or holiday data is missing; it must not assign a free half where the data does not identify which half was taken. Keep external commitments as availability constraints without creating leave costs. Preserve legacy inference as provenance and require explicit review for proposal changes affecting approved leave.

Keep hypothetical scenario allocations separate from live leave and trips until a reviewed apply operation. Reuse transaction and version infrastructure for applying and reversing changes. Migrate only when new persistent fields are necessary, with additive defaults and stable UIDs. Keep household leave permissions and redact external busy details at the server boundary. Use the existing Calendar tints for travel, leave and holidays with text for all states; use muted for unknown, ochre for conditional or pending, and rust for conflicts following the shared design tokens. Baseline fixtures use synthetic dates and no provider credentials. Expand regressions from the existing unit, API and Playwright fixtures and compare optimizer output with an exhaustive small-instance oracle.

### Implementation checkpoint — 2026-12-08

Worktree `codex/calendar-2-0` is based on `46de681622e772239aea9600dcdc4dc2712f0e80`. This is a working increment across the foundation and selected follow-on items. The task headings retain live statuses. The original state of every later task is TODO unless explicitly updated.

| Tasks | Delivered and verified in this increment | Remaining work |
|---|---|---|
| C0-01–04 | Reviewed the leave decisions and active workstreams. Recorded source evidence for all 22 findings. Ran baseline Chrome on the original production bundle. Captured 72 screenshots across month, week, year, schedule, leave, optimizer, holidays, sync and Settings › Leave at 320, 390, 768 and 1440 px in both themes. Captured a touch run at 375 px. | The source register still distinguishes findings without dedicated regression fixtures. Browser stress at the larger workload sizes remains to be measured. |
| C1-01, C1-02 | `calendarModel.ts` owns the AM/PM claims used in balance accounting, availability, trip previews and the existing shared travel-window service. Duplicate AM claims cost 0.5 in total. Trip previews evaluate each type's entitlement year. The calendar date and leave balance year are independently selected and labeled. Earned balances honor dated adjustments and lieu credits. Carryover lots retain their individual expiry and consumption. | Represent unknown portions explicitly, add the transaction ledger, use full coverage evidence in every consumer, and allocate complementary halves in annual optimizer output. The current optimizer skips partially covered or conditional days. |
| C1-03, C1-08 | New linked leave respects approval tracking. Historical conversions preserve state and stable IDs and write `approvalSource` into JSON. Tested restores and legacy inference. Calendar grids expose trip and leave independently. | Complete the per-traveler readiness and rescheduling review. Shipped legacy records without reliable provenance cannot be reconstructed. |
| C1-04, C1-05 | Optimizer drafts preserve exact selected dates through stored exclusions. Batch and individual Calendar Undo carry saved versions and fail on conflicting edits. Calendar loads the shared query as one snapshot and retains last-good results after a failed entitlement request. | Complete scenario source-version checks, preview/apply revalidation, replay/idempotency and concurrent restore scenarios. Leave-only local batches update one storage record. Local mixed-collection batches are still sequential. |
| C1-06, C3-01 | Uses each member's observed holidays. Explicit exclusions win over included duplicates. An explicitly empty follow list stays empty. Nager.Date v4 works in the server and local client. A regional gap in Nager triggers the OpenHolidays fallback. Calendar surfaces failed missing-year loads and supports retry. | Implement cross-module persistent reference snapshots for non-admin fetches, broader source freshness and coverage, school and employer calendars, and effective-dated work schedules. |
| C1-07 | Historical efficiency stops before today. It excludes requests and separates fractional time from consecutive full-day breaks. Connected non-working days are counted once. | Complete the annual report with free breaks, year-over-year comparisons, drilldowns and exports. |
| C2-02 | Fixed the clipped Today control and made all Calendar actions fit at 320 px. Preserved click, keyboard range and touch entry points. | Complete the broader Calendar navigation, layers, approval legends and accessibility matrix. |
| C4-02 | The existing single-budget year planner now uses exact weighted interval selection. It maximizes days off, then preferred-month days, then remaining leave. A synthetic exhaustive oracle verifies the small case. The larger benchmark uses 25 days for 49 days off versus 24 days for 48 at baseline. | Extend to joint member/type/year/date constraints, minimum reserves, fixed commitments and alternative portfolios. The scalar result does not establish entitlement feasibility. |
| C4-05, C5-04, C5-05 | Calendar now opens a travel-window form with traveler selection, a date range, duration, maximum additional leave per traveler, reserve and conditional results. `sharedTravelWindows.ts` serves both the Calendar and existing Dashboard flow. Results explain trips and leave shortfalls and expose known dates and half-day portions. | Add the full availability timeline, dependent/school profiles, private busy sources, detailed per-type targets and multi-year scenarios. |
| C6-01 | `holidaySchedule.mjs` now owns saved holiday observance on the client and server. The token feed and file download use the signed-in member's followed calendars and working pattern. The API regression verifies a substituted date in the next calendar year and a stable event UID. | Segment leave ICS into exact dates and portions. Implement secure external imports and private availability-only subscriptions. |

#### Provider verification

| Provider | Evidence checked 2026-12-08 | Scope and provenance |
|---|---|---|
| Nager.Date Community v4 | [Published contract](https://nagerholidays.com/openapi/community-v4.json) and live keyless GETs for the supported-country list, Belgium 2027, and Germany 2026. Germany returned ISO subdivision codes for regional rows. [Migration notice](https://github.com/nager/Nager.Date/blob/main/doc/examples/rest-api.md) lists v3 end of life on 2027-01-31. | The [hosted terms](https://nagerholidays.com/legal/termsofservice) permit private and nonprofit use and require sponsorship for commercial use. They do not guarantee coverage or uptime. The existing provider remains available for private/self-hosted use. |
| OpenHolidays | [Public API](https://openholidaysapi.org/swagger/index.html), [FAQ](https://www.openholidaysapi.org/en/faq/) and live Belgian school-group list. Verified identifiers are BE-DE, BE-FR and BE-NL. The [data change log](https://www.openholidaysapi.org/en/change-log-data/) records the switch from subdivisions to language-community groups for Belgian school holidays. | Published ODbL data and attribution are shown in the holiday settings when this source contributes. School-group verification does not enable school imports. Regional data without a matching regional row is labelled partial. |

#### Verification and visual review

- Frontend `npm test` passed 1,179 tests across 156 files. TypeScript, token lint and Git whitespace checks passed. The baseline collection error was traced to linked dependencies outside the worktree and resolved by cloning the existing installed dependencies into the checkout.
- Backend `npm test` passed 547 cases with one real PostgreSQL isolation case skipped.
- Playwright ran the production build and synthetic backend in Chrome. Ten desktop/mobile checks passed. They cover keyboard range selection, mobile touch, narrow controls, recovery after an entitlement read fails, Calendar travel-window search and the existing Dashboard flow. Calendar subscription links are masked in screenshot output. The `calendar-baseline` and `calendar-after` screenshot folders are under this chat’s visualization directory. The latter also contains the desktop and mobile travel-window screenshots.
- The eight viewport/theme pairs used 10 API requests each up to the named leave record appearing. They are single local observations with a synthetic two-member household. The visual review found clipping at 320 px in the baseline toolbar and date navigation, and confirmed the correction in the changed build.
- Synthetic ledger timings after the change were median 0.65 ms for 1 member/100 entries, 5.90 ms for 5/1,000 and 60.40 ms for 20/10,000. The 24-month single-budget optimizer returned 49 days off in 18.09 ms in one run. Matching baseline optimizer input took 17.73 ms. The two-year travel-window search produced the same four results on repeat runs and took 15.59, 42.35 and 232.26 ms for those three datasets with 2–5-day dates. These are local Node 24 calculation samples. Browser stress, cancellation and NAS measurements remain open.

#### Migration and rollback

Optional JSON fields `LeaveEntry.approvalSource` and `SavedConfig.provider` require no schema change and are carried by existing backup records. New legacy restores preserve original leave IDs and approval states. Unedited linked entries from older migrations have a deterministic ID that allows conservative inference without writing to the original record. The original migrations remain in place. Existing feed tokens and event UID format remain compatible. A source-provider rollback should retain a supported Nager endpoint after the published v3 sunset.

#### Continuation

Phase 1 dependencies still include a status-aware transaction ledger, persistent holiday reference snapshots across modules and transactional half-day scenario application. Then build the Leave Dashboard and Annual/Family planning workspaces on the canonical projection, extend the solver's constraints and alternatives, integrate the existing Trips proposal flow, and complete calendars/imports and the full release acceptance suite. The pending tasks retain their original scope.

## 17. Final definition of done

All in-scope features implemented or explicitly documented as blocked by genuine dependencies with honest fallback; all confirmed audit issues resolved; original approved leave decisions preserved or explicitly revised with authorization; no competing calculation engine; same daily costs across modules; no phantom availability, approval, entitlement or holiday; exact persisted optimizer output; deterministic feasibility and clear optimality claims; safe migration/restore/undo; private and authorized calendar imports/feeds; no unapproved external writes; accessible responsive visual evidence; test and performance outcomes recorded; clean isolated PR and handover. Never declare completion based only on compilation. No merge or deployment without approval.
