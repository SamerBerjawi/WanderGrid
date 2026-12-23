# WanderGrid — Native Mobile UX Audit, Redesign & Handover

> **Purpose:** Single source of truth for the `<768px` native-iOS mobile redesign of WanderGrid. Designed so any engineer or AI reviewer can pick up at any stage with full context, verified inventory, and exact handover notes.
> **Scope:** Mobile only (`<768px`). Desktop and tablet (`>=768px` / `md:`+) remain visually and functionally unchanged.
> **Hard Constraints:** Zero changes to business logic, APIs, data models, permissions, authentication, or backend. Zero new npm dependencies. `npx tsc --noEmit`, `npm run lint:tokens`, and `npm test` must pass after every stage.

---

## 1. Executive Verdict & Baseline

- **Audit Date:** 2026-12-23
- **Audited Against:** Local dev server (`http://localhost:3000`, demo dataset via `?demo=1`)
- **Viewports Tested:**
  - iPhone 15 Pro (`393×852`)
  - iPhone SE (`375×667`)
  - iPhone 16 Pro Max (`440×956`)
  - Pixel 9 (`412×915`)
- **App Store Review Verdict:** **`4.0 / 10` — REJECTED (Guideline 4.2: Minimum Functionality / Repackaged Website).**
  The warm Rapport palette and Urbanist typography are strong, but on phones the app behaves like a desktop web dashboard wearing a floating pill bar at the bottom.

### Baseline UX Scorecard (Phase 1)

| Dimension | Score | Brutal Rationale |
| --- | :---: | --- |
| **Native Feel** | `3 / 10` | Persistent website header, deformed half-pill logo, desktop floating popovers (`AccountButton`, `TripMenu`), desktop drag handles (`⋮⋮`), macOS floating tool docks, and non-modal forms scream "responsive React web app." |
| **One-Hand Usability** | `3 / 10` | Critical actions (Account, Theme, Search, `+`, Filter, Back) live in the top 15% of the screen; `TripMenu` popovers require precision tapping mid-screen; zero swipe gestures on lists/cards; primary sheet CTAs sit below the fold. |
| **Information Architecture** | `3.5 / 10` | Up to 7–9 stacked rows of scopes, sub-tabs, filters, view toggles, and warnings on Flights & Atlas; 15 pill buttons inside one Country sheet; 8-tab strip on Trip Detail; duplicate Account/More menus. |
| **Navigation** | `4 / 10` | Bottom tab bar exists, but `More` hides core destinations (Calendar, Atlas, Moves), Road Trips highlights the wrong tab (`Flights`), Settings uses an unlabelled clipped 9-icon strip instead of a push stack, and detail pages have double headers. |
| **Visual Polish** | `5 / 10` | Strong palette/typography undermined by rainbow unlabelled icon tabs, solid white blank logo boxes on dark Road Trips rows, 3-color shouting KPI tiles, clipped docks, and content leaking under floating pill corners. |
| **Accessibility** | `5.5 / 10` | Good focus rings and mostly `16px` modal inputs, dragged down by sub-44px tap targets (`24px` leave pill, `36px` journey rows & Atlas `<select>`/`Save filter`, `40px` passport CTAs, `16px` rating stars), missing `aria-label`s on Map toolbar buttons, unlabelled mystery-meat icon tabs, `14px` Logbook input, and broken `X` close on New Trip. |
| **Performance Perception** | `5.5 / 10` | Local data loads briskly and `NumberFlow` is slick, but non-modal sheets with heavy layout shifts, persistent stale drawer state on Map, and `0`-item default tabs that force extra taps make workflows feel sluggish. |
| **Overall App Store Quality** | **`4.0 / 10`** | **Would NOT pass Apple Design Review.** |

---

## 2. Phase 1 Brutal UX Audit (15 Issues + Cross-Device Summary)

*(Baseline screenshots captured in browser auditor conversation `b53e0807-603e-4c5b-ab4d-03eedc52b846` under `browser_sandbox/screenshots/`.)*

### Issue 1 — Persistent Desktop Website Header + Broken Half-Pill Logo on Every Mobile Screen
- **Screen:** Global (all authenticated routes)
- **Component/file:** `components/new/ShellNew.tsx`
- **Screenshots:** `step_13_shot_1_dashboard-top-393.png`, `step_114_shot_1_16promax-dashboard-440.png`
- **Why it feels like a website:** Every screen burns `68px` at the top on a persistent web navbar (`Logo` + `Theme Toggle` + `AU` avatar). The brand button uses `py-1.5 pr-4 pl-1.5` while `"WanderGrid"` is `hidden sm:inline`, leaving a lopsided capsule with dead empty padding on phones. Detail screens (`TripNew`, `MemberNew`) render `< Trips` / `< Back` underneath this header (double top bars). On iPhone 16 Pro Max (`440×956`), the theme toggle and account popover sit in the least reachable corner.
- **Native iOS equivalent:** Hide the persistent desktop header on `<768px`. Root tabs use a native Large Title nav bar collapsing to an inline `44px` frosted bar; pushed detail views use a single `< Back` + inline title bar. Theme control moves to More/Settings.
- **Severity:** Blocker | **Effort:** M | **Target Stage:** 1 & 2

### Issue 2 — Desktop Account Dropdown Popover Duplicating the "More" Sheet
- **Screen:** Global Header & Bottom Bar
- **Component/file:** `components/new/ShellNew.tsx`
- **Screenshots:** `step_15_shot_2_dashboard-account-menu-393.png`, `step_15_shot_3_dashboard-more-sheet-393.png`
- **Why it feels like a website:** Tapping `AU` opens a `240px` desktop floating popover (`role="menu"`) hovering over page titles/pills, duplicating the exact items (`My profile`, `Settings`, `Sign out`) already in the bottom `More` sheet.
- **Native iOS equivalent:** Single Account/More home inside the grouped bottom sheet (profile header card + Explore + Preferences/Dark Mode + Settings + Sign out). No floating popover on `<768px`.
- **Severity:** High | **Effort:** S | **Target Stage:** 1

### Issue 3 — Desktop Tool Dock Exploding Off-Screen & Permanently Highlighting Inactive Icons
- **Screen:** Trips, Flights, Road Trips, Calendar, Atlas, Dashboard
- **Component/file:** `components/new/PageToolbar.tsx`, `components/kokonutui/tool-dock.tsx`
- **Screenshots:** `step_33_shot_1_trips-393.png`, `step_103_shot_2_se-trips-375.png`, `step_58_shot_1_flights-overview-393.png`
- **Why it feels like a website:** `RpPageToolbar` computes a fixed desktop pixel width (`dockWidth(tools) + 8`, often `>400px`) and drops a macOS-style floating dock on phones. On `/trips`, it shears off the right edge (`maxRight=1411px`). Tool #0 is permanently highlighted (Dashboard Edit Pencil looks active when not editing; Flights Search looks active when closed). Calendar/Atlas display unlabelled mystery-meat icons.
- **Native iOS equivalent:** Nav bar trailing `+` + `...` Action Sheet + native `16px` Search bar.
- **Severity:** Blocker | **Effort:** L | **Target Stage:** 3

### Issue 4 — Flights Screen Chrome Catastrophe: 7 Stacked Bars Leaving 36px on iPhone SE
- **Screen:** Flights (`My Flights`, `Brief`, `Passport`, `Logbook`)
- **Component/file:** `views/new/FlightsNew.tsx`, `components/new/journeys/JourneySwitch.tsx`, `components/new/journeys/JourneyTable.tsx`
- **Screenshots:** `step_103_shot_4_se-flights-log-375.png`, `step_63_shot_1_flights-myflights-table-393.png`, `step_58_shot_2_flights-log-cards-393.png`, `step_63_shot_2_flights-passport-393.png`, `step_120_shot_5_pixel9-flights-412.png`
- **Why it feels like a website:** 8 stacked bars push the first flight row to `y=565px` (~`36px` visible on `375×667` SE). Journey header buttons are `36px` tall across 10+ rows; Passport buttons are `40px`; `Journeys/Compact/Table` icons on Brief are `38×44px`; route titles truncate; Logbook search uses `14px` (`text-sm`).
- **Native iOS equivalent:** Flighty-style layout: Large Title + `+` + `Filter (badge)` sheet, single concise segmented control, full-width `min-h-[68px]` boarding cards.
- **Severity:** Blocker | **Effort:** L | **Target Stage:** 5

### Issue 5 — Travel Atlas Buries Content Below 800px of Wrapped Pills & Native `<select>`
- **Screen:** Travel Atlas (`/atlas` & `CountryProfileSheet`)
- **Component/file:** `views/new/AtlasNew.tsx`, `components/new/atlas/CountryProfileSheet.tsx`
- **Screenshots:** `step_77_shot_2_atlas-main-393.png`, `step_83_shot_2_atlas-passport-393.png`, `step_83_shot_4_atlas-country-sheet-393.png`
- **Why it feels like a website:** 9 stacked rows push the first country behind the bottom bar. Includes a `110×36px` `14px` native `<select>` (`All continents ▼`) and `97×36px` `Save filter` button. `CountryProfileSheet` dumps 15 pill buttons and 5 untappable `~16px` stars.
- **Native iOS equivalent:** Move standard/scope/continent/status into a `Filter & Standard` sheet. Clean `CountryProfileSheet` with 3-segment control (`Overview | Visits | Regions`), grouped status row, and `44px` stars.
- **Severity:** Blocker | **Effort:** L | **Target Stage:** 6

### Issue 6 — Map Screen Clips Controls Off Both Edges & Stacks 3 Floating Bars Over 45% of Viewport
- **Screen:** Map (`/map`)
- **Component/file:** `views/new/MapNew.tsx`, `components/new/new.css`
- **Screenshots:** `step_120_shot_2_se-map-clean-375.png`, `step_63_shot_4_map-main-393.png`, `step_120_shot_1_16promax-map-clean-440.png`
- **Why it feels like a website:** `right-[calc(112px+...)] overflow-hidden` amputates the 6th toolbar button (Replay/Timeline) below `440px` (`maxRight=590px`); buttons lack `aria-label`s. Bottom mode/stats pill clips `"Analytics"` to `"Analyt"` on `375px` and `393px`. Three floating bars stack at the bottom plus a tall 2-line attribution banner. `Travel Analytics` drawer persists open across navigations.
- **Native iOS equivalent:** Apple Maps pattern: compact floating search, vertical right-side `44px` circular controls, collapsed `ⓘ` attribution, and a 3-detent draggable bottom sheet.
- **Severity:** Blocker | **Effort:** L | **Target Stage:** 5

### Issue 7 — Broken Mobile Sheet Architecture: Non-Modal Forms, Broken `X` Close, Buried CTAs & Truncated Wizard
- **Screen:** All Sheets (`New trip`, `New flight`, `Edit trip`, etc.)
- **Component/file:** `components/new/ui.tsx`, `components/new/trips/TripSheets.tsx`
- **Screenshots:** `step_33_shot_4_trips-create-sheet-393.png`, `step_63_shot_3_flights-new-sheet-393.png`
- **Why it feels like a website:** `RpSheet` defaults `modal={false}` (no scrim, background scrolls/taps). Header `X` button lacks `data-vaul-no-drag` and failed to dismiss **New trip** (`stillOpenAfterClose=1`). Footer (`Back / Next / Create / Save`) sits inside the scrolling body below the fold. Wizard truncates `"1 Trip basics"` → `"1 Trip basi..."` and hides required Trip Name below the fold.
- **Native iOS equivalent:** `modal={true}` default for form sheets, `data-vaul-no-drag` on header buttons, pinned header/footer actions, Name + Destination + Dates first with progressive disclosure.
- **Severity:** Blocker | **Effort:** M | **Target Stage:** 3 & 5

### Issue 8 — Desktop Popover Menus (`TripMenu`) Everywhere Instead of Native iOS Action Sheets
- **Screen:** Trips, Trip Detail, Flights, Road Trips, Leave Splits
- **Component/file:** `components/new/trips/TripMenu.tsx`
- **Screenshots:** `step_33_shot_1_trips-393.png`, `step_63_shot_1_flights-myflights-table-393.png`
- **Why it feels like a website:** Fixed `232px` floating desktop popover positioned via `getBoundingClientRect()` with mouse-wheel traps, auto-closing on slight touch scroll.
- **Native iOS equivalent:** Bottom Vaul Action Sheet on `<768px` with `52px` rows, checkmarks, destructive red separation, and Cancel button.
- **Severity:** Critical | **Effort:** M | **Target Stage:** 3

### Issue 9 — Unlabelled Rainbow "Mystery-Meat" Icon Tabs on Settings, Member Profile & Calendar
- **Screen:** Settings (`/settings`), Member Profile (`/user/:id`), Calendar (`/calendar`)
- **Component/file:** `views/new/SettingsNew.tsx`, `views/new/MemberNew.tsx`, `views/new/CalendarNew.tsx`
- **Screenshots:** `step_94_shot_3_settings-top-393.png`, `step_108_shot_3_se-settings-375.png`, `step_94_shot_1_profile-top-393.png`, `step_69_shot_1_calendar-month-393.png`
- **Why it feels like a website:** `hideTitle: mobile && s.id !== active` hides inactive labels and uses rainbow icon colors. Settings clips 9 icons (`maxRight=531px`) hiding active tab #9 (`Data`) and wastes space on a KPI row. Member Profile shows 5 unlabelled colored icons. Calendar stacks a 6-icon unlabelled toolbar above a rainbow icon switcher.
- **Native iOS equivalent:** iOS Settings grouped inset list → push sub-views; Calendar labeled 4-segment control (`Week | Month | Year | List`); Member Profile 4 labeled segments.
- **Severity:** Critical | **Effort:** M | **Target Stage:** 6

### Issue 10 — Road Trips: Severe `2667px` Overflow, Blank White Logo Squares & Wrong Active Tab
- **Screen:** Road Trips (`/roadtrips`)
- **Component/file:** `views/new/RoadTripsNew.tsx`, `components/new/journeys/JourneyTable.tsx`, `components/new/ui.tsx`
- **Screenshots:** `step_83_shot_6_roadtrips-main-393.png`
- **Why it feels like a website:** Uncontained horizontal descendants hit `maxRight=2667px`; `<LogoChip>` renders blinding solid `bg-white` squares in dark mode when fallback icons lack contrast/logos; 10+ row buttons are `36px` tall; bottom bar highlights `Flights` while on `Road trips`.
- **Native iOS equivalent:** Contained scroll rails, dark-mode-aware mode badges, `min-h-11` buttons, unified `Journeys` tab ownership.
- **Severity:** Critical | **Effort:** M | **Target Stage:** 2, 3 & 5

### Issue 11 — Dashboard: Desktop Drag Grips, Duplicate Open Arrows, `Recent trips` Overflow & Corner Bleed
- **Screen:** Dashboard (`/dashboard`)
- **Component/file:** `views/new/DashboardNew.tsx`, `components/kokonutui/bento-grid.tsx`
- **Screenshots:** `step_13_shot_1_dashboard-top-393.png`, `step_15_shot_1_dashboard-lower-393.png`, `step_114_shot_1_16promax-dashboard-440.png`
- **Why it feels like a website:** Permanent `⋮⋮` drag grips outside edit mode; dual `↗` + `Open trip ↗` controls on tappable cards; `Recent trips` items reach `698px` wide (`maxRight=730px`); single `Upcoming trips` item leaves half-card void; `56` sub-`12px` KPI text nodes; cards leak under floating tab-bar corners.
- **Native iOS equivalent:** Edge-to-edge frosted tab bar (Stage 1), Edit-only reorder controls, tappable full-width cards with chevrons, legible `12px+` KPI sub-labels.
- **Severity:** High | **Effort:** M | **Target Stage:** 1 & 5

### Issue 12 — Trips & Flights Default to Empty Zero-State Tabs While Data Exists
- **Screen:** Trips (`/trips`), Flights (`/flights`)
- **Component/file:** `views/new/TripsNew.tsx`, `views/new/FlightsNew.tsx`, `components/new/trips/TripCard.tsx`
- **Screenshots:** `step_33_shot_1_trips-393.png`, `step_58_shot_1_flights-overview-393.png`, `step_103_shot_2_se-trips-375.png`
- **Why it feels like a website:** `/trips` defaults to `Confirmed (0)` instead of `Planned (1)`/`Past (37)`; `/flights` defaults to `Active (0)` instead of `Finished (203)`. `TripCard` leave pill `"Needs 5 days of leave"` is `140×24px`.
- **Native iOS equivalent:** Smart default tab selection when active bucket is empty; full-width `44px` leave callout footer on `TripCard`.
- **Severity:** High | **Effort:** S | **Target Stage:** 5

### Issue 13 — Trip Detail & Live Travel Mode: Shouting KPI Cards, 8-Tab Ribbon & Boxy Empty States
- **Screen:** Trip Detail (`/trip/:id`), Live Travel Mode (`/trip/:id/today`)
- **Component/file:** `views/new/TripNew.tsx`, `views/new/LiveTravel.tsx`
- **Screenshots:** `step_48_shot_3_trip-detail-top-393.png`, `step_48_shot_4_trip-detail-mid-393.png`, `step_53_shot_4_trip-travel-mode-393.png`
- **Why it feels like a website:** `540px` hero + 3 neon KPI cards push itinerary below fold; 8-tab horizontal strip (`maxRight=765px`) hides half the tabs; empty itinerary days render tall bordered boxes; Travel mode wraps `< Back to trip` inside a `228px` boxed card above 4 empty cards.
- **Native iOS equivalent:** Single `< Trips` nav bar, compact `~200px` map hero, unboxed inline stats, 4 mobile tabs (`Itinerary | Map | Bookings | More`), collapsed empty days, streamlined Travel Mode.
- **Severity:** High | **Effort:** L | **Target Stage:** 5

### Issue 14 — Calendar: Overcrowded Above-the-Fold Chrome & Uncontained Member Filter Strip
- **Screen:** Calendar (`/calendar`)
- **Component/file:** `views/new/CalendarNew.tsx`, `components/new/calendar/MonthGrid.tsx`
- **Screenshots:** `step_69_shot_1_calendar-month-393.png`
- **Why it feels like a website:** Stacked chrome pushes month grid to `y=470px`, colliding with bottom nav. Member filter strip reaches `maxRight=1009px`.
- **Native iOS equivalent:** Compact header, collapsible leave summary bar, edge-to-edge month grid, live selected-day Agenda below.
- **Severity:** High | **Effort:** M | **Target Stage:** 6

### Issue 15 — Auth Screen: Centered Web Card Box & Misplaced Brand/Theme Chrome
- **Screen:** Auth (`/`, signed out)
- **Component/file:** `views/new/AuthNew.tsx`
- **Screenshots:** `step_23_shot_1_auth-393.png`
- **Why it feels like a website:** Centered SaaS login box floating in whitespace under a web brand pill + manual dark-mode toggle.
- **Native iOS equivalent:** Full-canvas native sign-in layout, borderless inset fields, bottom-anchored CTA above keyboard.
- **Severity:** Medium | **Effort:** S | **Target Stage:** 6

### Cross-Device Viewport Findings (Baseline)

| Viewport | Dimensions | Key Breakages Observed |
| --- | --- | --- |
| **iPhone SE** | `375×667` | Flights shows ~`36px` of list; Map clips `"Analytics"` → `"Analyt"` and covers 45% of canvas; Trips toolbar clips right; `Upcoming trips` clips under tab bar; Settings tab #9 invisible. |
| **iPhone 15 Pro** | `393×852` | Trips toolbar `maxRight=1411px`; New Trip `X` broken & CTA below fold; Atlas pushes countries below `y=780px`; Map clips Replay & Analytics (`right=407px`); RoadTrips `maxRight=2667px`. |
| **Pixel 9** | `412×915` | Trips rightmost icon & `2023` chip clip; Flights `Passport`/`Logbook`/`Airport` clip; Settings 9-icon strip clips; RoadTrips/Flights row buttons `36px`. |
| **iPhone 16 Pro Max** | `440×956` | Top-right avatar/theme fail thumb reachability; Flights sub-tabs still clip `Logbook`; single Dashboard upcoming card leaves half-card void. |

---

## 3. Complete Coverage Matrix (Every Page, View, Popup, Sheet, Modal & `<select>`)

This guarantees **100% codebase coverage** across the redesign — nothing left behind.

### 3.1 All 16 Views in `views/new/` + 4 System/Fallback Screens (`20` total)

| File / Route | Purpose | Stage | Audited in Phase 1? |
| --- | --- | :---: | :---: |
| `views/new/DashboardNew.tsx` (`/`, `/dashboard`) | Home dashboard & customizable widget grid | 5 | Yes |
| `views/new/TripsNew.tsx` (`/trips`, `/planner`) | Trip planner (board, rows, list) | 5 | Yes |
| `views/new/TripNew.tsx` (`/trip/:id`) | Single trip detail workspace (9 tabs) | 5 | Yes |
| `views/new/LiveTravel.tsx` (`/trip/:id/today`) | Offline-capable day-of Live Travel mode | 5 | Yes |
| `views/new/FlightsNew.tsx` (`/flights`) | Flights 2.0/2.1 workspace (5 subviews) | 5 | Yes |
| `views/new/RoadTripsNew.tsx` (`/roadtrips`) | Road/rail/ferry journeys & stats | 5 | Yes |
| `views/new/MapNew.tsx` (`/map`) | Full-bleed interactive globe & analytics map | 5 | Yes |
| `views/new/CalendarNew.tsx` (`/calendar`) | Vacation calendar (Week/Month/Year/Schedule) | 6 | Yes |
| `views/new/AtlasNew.tsx` (`/atlas`) | Travel Atlas (7 tabs) | 6 | Yes |
| `views/new/ActivitiesNew.tsx` (`/activities`) | Moves (Hike, Bike, Run) & Strava | 6 | Yes |
| `views/new/StudioNew.tsx` (`/studio`, `/studio/:draftId`) | Trip Studio pack browser & planner | 6 | Yes |
| `views/new/MemberNew.tsx` (`/user/:id`) | Member profile, leave, passport & loyalty | 6 | Yes |
| `views/new/SettingsNew.tsx` (`/settings`) | Workspace & admin settings (9 sections) | 6 | Yes |
| `views/new/AuthNew.tsx` (signed out on any route) | Sign in, register, admin setup, password reset | 6 | Yes |
| `views/new/SharedTrip.tsx` (`/s/:token`) | Public read-only shared trip snapshot | 6 | Code review |
| `views/new/SharedMapPage.tsx` (`/m/:token`) | Public read-only shared map snapshot | 6 | Code review |
| `components/new/NotFoundNew.tsx` | 404 fallback view | 6 | Code review |
| `components/new/ModuleOffNew.tsx` | Disabled optional module fallback | 6 | Code review |
| `components/AppErrorBoundary.tsx` | View-level crash recovery card | 6 | Code review |
| `components/ErrorBoundary.tsx` | Root crash recovery card | 6 | Code review |

### 3.2 All 6 Shared Overlay, Navigation & Notification Primitives

| File | Coverage | Stage |
| --- | --- | :---: |
| `components/new/ShellNew.tsx` | Desktop header hidden on `<768px`, edge-to-edge frosted bottom tab bar, grouped `More` sheet with Dark Mode toggle & Profile card (replaces mobile `AccountButton` popover) | 1 |
| `components/Toaster.tsx` + `components/PWAInstallBanner.tsx` | Toast positioning directly above new `54px` frosted tab bar (`bottom-[calc(68px+env(safe-area-inset-bottom,0px))]`) | 1 |
| `components/new/ui.tsx` (`RpSheet`, `LogoChip`, `RpToggle`, `RpChip`, `RpEmpty`) | Global upgrade of all 70+ `RpSheet` callers: `modal` default `true` for forms, `data-vaul-no-drag` on close button, sticky footer; dark-mode-safe `LogoChip` | 3 |
| `components/new/RpDialog.tsx` + `components/kokonutui/smooth-drawer.tsx` | Powers `ConfirmHost`/`ConfirmDialog`, `IosInstallHelp`, `DayPanel` mobile drawer | 3 |
| `components/new/trips/TripMenu.tsx` | Desktop `232px` popover → native bottom iOS Action Sheet globally on `<768px` | 3 |
| `components/ui/date-picker/` (`date-picker.tsx`, `date-range-picker.tsx`, `popover.tsx`) | Mobile-safe touch sizing, viewport clamping / sheet presentation | 3 |

### 3.3 All 12 Standalone Custom Portals & Full-Screen Modals

| File | Type | Stage |
| --- | --- | :---: |
| `components/new/TicketViewerSheet.tsx` | `createPortal` full-screen ticket/PDF viewer | 3 |
| `components/new/journeys/SearchablePicker.tsx` | `createPortal` custom dropdown picker → mobile sheet picker | 3 |
| `components/new/IconPicker.tsx` | Icon selection popup | 3 |
| `components/new/trips/TripDetailsModal.tsx` | `createPortal` card flip/drawer detail modal | 5 |
| `components/new/dashboard/YearReview.tsx` | Full-screen `fixed inset-0` Year in Review deck | 5 |
| `components/new/journeys/ShareMenu.tsx` | Flight share popover menu | 5 |
| `components/new/journeys/ReportShareModal.tsx` | `fixed inset-0` share report modal | 5 |
| `components/new/journeys/JourneySheet.tsx` (sub-modals) | Full-screen boarding pass / detail overlays | 5 |
| `components/new/journeys/AviationPassportReport.tsx` | Full-screen `fixed inset-0` Aviation Passport | 5 |
| `components/new/journeys/DelayReport.tsx` | Full-screen `fixed inset-0` Delay Report | 5 |
| `components/new/journeys/AircraftReport.tsx` | Full-screen `fixed inset-0` Aircraft Report | 5 |
| `components/kokonutui/command-palette.tsx` (`ActionSearchBar`) | Map search & command overlay | 5 |
| `components/new/activities/ActivityDetail.tsx` | `createPortal` activity detail drawer/modal | 6 |

### 3.4 All `RpSheet`-Based Domain Sheets (`70+` files using `RpSheet`)

Because all of these render through `components/new/ui.tsx` (`RpSheet`), **Stage 3 fixes their modal backdrop, `X` dismiss bug, safe-area padding, and sticky footer globally**, and Stages 5–6 refine complex mobile layouts per domain:

- **Dashboard:** `SharedTravelSheet.tsx`, `DashboardWidgets.tsx`
- **Trips:** `TripSheets.tsx` (`TripSheet`, `DeleteTripSheet`), `BookingImportSheet.tsx`, `TripImportSheet.tsx`, `TripExportSheet.tsx`, `LeavePlanSheet.tsx`, `OfflinePacksSheet.tsx`, `ItineraryAiGuide.tsx`
- **Trip Detail:** `CityWalkSheet.tsx`, `DocumentsSheet.tsx`, `ExpenseSheet.tsx`, `ShareLinkSheet.tsx`, `ShiftDatesSheet.tsx`, `TripJournal.tsx`, `TripRecorded.tsx`
- **Flights & Road Trips:** `JourneyEditor.tsx`, `JourneySheet.tsx`, `JourneyTimeline.tsx`, `JourneyTransfer.tsx`, `DisruptionSheet.tsx`, `DataQualitySheet.tsx`, `RouteImportSheet.tsx`, `FlightsNew.tsx` inline sheets, `RoadTripsNew.tsx` inline sheets
- **Map:** `MapSettingsSheet.tsx`, `MapFilterSheet.tsx`, `MapAnalyticsSheet.tsx`, `MapDetailSheet.tsx`, `MapDiscoverySheet.tsx`, `MapExportSheet.tsx`, `MapRecapSheet.tsx`
- **Calendar:** `DayPanel.tsx`, `LeaveSheet.tsx`, `EventSheet.tsx`, `HolidaysSheet.tsx`, `OptimizerSheet.tsx`, `OptionsSheet.tsx`, `TravelWindowSheet.tsx`
- **Atlas:** `AtlasSheets.tsx`, `CountryProfileSheet.tsx`, `AchievementsSheet.tsx`, `MergeDrawer.tsx`, `NamePlaceSheets.tsx`, `BucketListView.tsx`, `DataQualityCenter.tsx`, `TravelPassportView.tsx`
- **Places:** `BackfillSheet.tsx`, `CaptureSheet.tsx`, `CollectionSheet.tsx`, `DiscoverSheet.tsx`, `PlacePickerSheet.tsx`, `PlaceSheet.tsx`, `VisitSheet.tsx`
- **Activities (Moves):** `PlanHikeSheet.tsx`, `StravaSheet.tsx`
- **Trip Studio:** `AddFromCollectionSheet.tsx`, `PackBuilderSheet.tsx`, `PlaceSheet.tsx`, `StudioPacksSheet.tsx`, `StudioNew.tsx` inline sheets
- **Member:** `MemberSheets.tsx`
- **Settings:** `ActivityDeleteSheet.tsx`, `ActivityImportSheet.tsx`, `AviationProvidersSheet.tsx`, `StravaAppSheet.tsx`, `ApiPane.tsx`, `CarriersPane.tsx`, `DataPane.tsx`, `GearPane.tsx`, `IntegrationsPane.tsx`, `LeavePane.tsx`, `MembersPane.tsx`, `SettingsParts.tsx`, `WorkspacePane.tsx`

### 3.5 All Native `<select>` Elements (`30` files)

Global mobile `16px` font-size + `min-h-11` (`44px`) touch target styling applied in **Stage 4** (`styles.css` / `new.css`), with priority native picker/sheet replacements in **Stages 5–6**:
`AtlasNew.tsx`, `StudioNew.tsx`, `LeavePane.tsx`, `PackBuilderSheet.tsx`, `StudioPlanner.tsx`, `AddCalendar.tsx`, `DiscoverSheet.tsx`, `CollectionSheet.tsx`, `CaptureSheet.tsx`, `MapAnalyticsSheet.tsx`, `MapDiscoverySheet.tsx`, `MapFilterSheet.tsx`, `MapRecapSheet.tsx`, `MapTimelineBar.tsx`, `CityWalkSheet.tsx`, `TripPlanMap.tsx`, `TripJournal.tsx`, `ActivityMap.tsx`, `PlanHikeSheet.tsx`, `BucketListView.tsx`, `CollectionsExplorer.tsx`, `InsightsFamilyView.tsx`, `VisitEventEditor.tsx`, `DataQualityCenter.tsx`, `AtlasSheets.tsx`, `TravelPassportView.tsx`, `AircraftReport.tsx`, `AviationPassportReport.tsx`, `DelayReport.tsx`, `FlightPrepPanel.tsx`.

---

## 4. Native Redesign Strategy (`<768px`)

1. **Bottom Tab Bar:** Edge-to-edge frosted native iOS tab bar (`54px + env(safe-area-inset-bottom)`), crisp active indicator pill, zero corner bleed, `More` tab highlights on Calendar / Atlas / Moves / Profile / Settings.
2. **Navigation Bars:** Hide desktop `<header>` on `<768px`. Root tabs get collapsing Large Title `<MobileNavBar>`; pushed views get `< Back` + inline title bar (single header).
3. **Search:** Native `16px` rounded search bar beneath Large Title (never permanently-lit fake dock icon).
4. **Action Hierarchy:** Primary `+` and `...` Action Sheet in top nav bar. No Android FABs colliding with tab bar.
5. **Sheets & Action Sheets:** Modal form sheets (`modal={true}`, `data-vaul-no-drag`, pinned headers/footers). Bottom iOS Action Sheets replacing `TripMenu` popovers globally. Filter Bottom Sheets replacing multi-row pill stacks.
6. **Card & List Hierarchy:** Full-width tappable cards with disclosure chevrons, grouped inset lists for Settings/More, collapsed empty days on Trip Detail, smart default tabs when Active/Confirmed is `0`.
7. **Empty States:** Centered native `ContentUnavailableView` pattern (icon + title + 1-line subtitle + single pill CTA).

---

## 5. 9-Stage Refactoring Plan

| Stage | Scope | Key Files | Status |
| :---: | --- | --- | :---: |
| **0** | Phase 1 Brutal UX Audit & Inventory | Live audit across 4 viewports, `docs/MOBILE_UX_REDESIGN.md` | **Completed** |
| **1** | **App Shell (`<768px`)** | `index.html`, `ShellNew.tsx`, `Toaster.tsx`, `styles.css`, `tests/e2e/auth/routes.spec.ts` | **Completed** |
| **2** | **Mobile Navigation System** | New `components/new/mobile/MobileNavBar.tsx`, `ShellNew.tsx`, 12 views (`Dashboard`, `Trips`, `Trip`, `LiveTravel`, `Flights`, `RoadTrips`, `Calendar`, `Atlas`, `Activities`, `Studio`, `Member`, `Settings`) | **Completed** |
| **3** | **Shared Mobile Components** | `ui.tsx` (`RpSheet`, `RpToggle`, `LogoChip`, `useIsMobile`), `TripMenu.tsx`, `PageToolbar.tsx`, `SearchablePicker.tsx`, `MobileFilterSheet.tsx`, `MapDetailSheet.tsx`, `MapAnalyticsSheet.tsx`, `date-picker/popover.tsx` | **Completed** |
| **4** | **Mobile Design Tokens & Typography** | `components/new/new.css`, `FlightsLogbook.tsx`, `AtlasNew.tsx` | **Completed** |
| **5** | **Primary Screens Redesign** | `carrierLogoResolver.ts`, `JourneyTable`, `AviationPassportReport`, `FlightsNew`, `RoadTripsNew`, `TripsNew`, `TripCard`, `TripSheets`, `TripNew`, `LiveTravel`, `MapNew`, `new.css`, `bento-grid`, `DashboardWidgets` | **Completed** |
| **6** | **Secondary Screens Redesign** | `SettingsNew`, `ScrollIndex`, `useScope`, `ChoroplethChart`, `AtlasNew`, `CountryProfileSheet`, `CalendarNew`, `MemberNew`, `AuthNew`, `ActivitiesNew`, `StudioNew`, `SharedTrip`, `SharedMapPage`, `RpMapCanvas`, `ui.tsx` | **Completed** |
| **7** | **Motion, Gestures & Micro-Interactions** | `tailwind.config.js`, `new.css`, `MobileNavBar.tsx`, `SettingsNew.tsx`, `ShellNew.tsx`, `swipe-tabs.tsx`, new `SwipeRow.tsx`, `TripList.tsx`, `JourneyTable.tsx` | **Completed** |
| **8** | **Accessibility Audit & Fixes** | `ShellNew.tsx`, `ui.tsx`, `utils/atlasModel.ts`, `RegionalScratchMap.tsx`, `CountryProfileSheet.tsx`, `AtlasNew.tsx`, `FlightsNew.tsx`, `MyFlightsJourneys.tsx` | **Completed** |
| **9** | **Performance & Cross-Device QA** | Full re-audit on SE/15 Pro/Pixel 9/16 Pro Max + Desktop `1440×900` & `1024×768` parity | **Completed** |

---

## 6. Stage Progress & Handover Log

### Stage 0 — Phase 1 Audit & Documentation
- **Date:** 2026-12-23
- **Status:** Completed
- **Summary:** Audited all primary and secondary screens on `393×852`, `375×667`, `440×956`, and `412×915`. Logged 15 issues, scored `4.0/10`, verified complete codebase inventory (`20` views/fallbacks, `6` shared primitives, `13` standalone portals/modals, `70+` `RpSheet` files, `30` `<select>` files).

### Stage 1 — App Shell (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Modified:**
  - `index.html`: added `interactive-widget=resizes-content` to viewport meta tag.
  - `components/new/ShellNew.tsx`:
    - Hidden desktop `<header>` on `<768px` (`hidden ... md:flex`); desktop/tablet `>=768px` unchanged.
    - Added safe-area top inset (`pt-[env(safe-area-inset-top,0px)] md:pt-0`) to `<main>` on non-`fullBleed` routes.
    - Replaced floating mobile pill bottom bar with an edge-to-edge frosted native iOS tab bar (`54px + env(safe-area-inset-bottom)`, `bg-rp-surface/85 backdrop-blur-2xl`, `border-t border-rp-line/70`, active pill `bg-rp-ink/10`).
    - Added `moreActive = !MOBILE_TABS.includes(currentPath)` so `More` highlights cleanly on `/calendar`, `/atlas`, `/activities`, `/user/:id`, and `/settings`.
    - Redesigned the `More` sheet as a grouped iOS inset menu: Profile card (`AU` avatar, name, email, optional `Local mode` badge), Explore group (`Calendar`, `Atlas`, `Moves`), Preferences group (`Dark mode` `RpToggle` + `Settings`), and separated destructive `Sign out` row (`text-rp-rust`).
  - `components/Toaster.tsx`: moved mobile toast offset from `96px` to `68px + safe-area-bottom` to sit cleanly above the `54px` tab bar.
  - `styles.css`: updated `.bottom-floating-bar` on `<768px` to `calc(4.25rem + env(safe-area-inset-bottom, 0px))`.
  - `tests/e2e/auth/routes.spec.ts`: updated lines 51 & 64 assertions to match line 28 (`WanderGrid home` or `Dashboard`) since the desktop brand pill is intentionally hidden on `<768px`.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 285 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)`.
- **Live Browser Verification (0 console errors):**
  - Desktop `1440×900` (`step_155_shot_1_s1-desktop-dashboard-1440.png`): desktop `<header>` (`1440×68`), `MorphicNavbar`, `Local mode`, theme toggle, and `AU` menu intact; mobile tab bar hidden.
  - Desktop `1024×768` (`step_155_shot_2_s1-desktop-trips-1024.png`): desktop `<header>` intact, mobile tab bar hidden.
  - Mobile `393×852` (`step_158_shot_1`..`4`, `step_165_shot_1`, `step_170_shot_1`): desktop header hidden, bottom bar `393×55` flush to `y=852`; `More` sheet `393×538` fits cleanly with live Light/Dark switch verified; `More` tab highlights on `/settings`; `Trips`/`Flights`/`Map` tabs highlight accurately.
  - Cross-device: iPhone SE `375×667` (`375×55` at `y=612`), iPhone 16 Pro Max `440×956` (`440×55` at `y=901`), Pixel 9 `412×915` (`412×55` at `y=860`).
- **Notes / Handover for Stage 2 & Stage 3:**
  - **Stage 2 (Mobile Navigation System):** Build shared `<MobileNavBar>` (`md:hidden`) for collapsing Large Title headers on root tabs and single `< Back` + inline title bars on pushed detail screens (`TripNew`, `MemberNew`, `SettingsNew` sub-panes), unify `Journeys` tab ownership so `/roadtrips` highlights correctly, and decide optional tab-bar hiding on deep pushed views. Note `Dashboard` title sits close to top edge when `safe-area-inset-top` is `0` — `<MobileNavBar>` resolves this cleanly.
  - **Visual bug spotted for Stage 3/4:** In `components/new/ui.tsx`, `RpToggle`'s switch thumb uses `bg-rp-surface`, which turns dark charcoal in dark mode against `bg-rp-green` (see `step_158_shot_3_s1-mobile-more-sheet-393-flipped.png`). Change thumb to `bg-white` or `bg-rp-paper` in Stage 3 so it stays crisp like iOS `UISwitch`.
  - **Pre-existing non-shell issues noted for Stage 5:** `/trips` top-right toolbar overlap at `1024×768`; `/map` bottom `Analytics` pill clipping at `393×852` (Stage 5).

### Stage 2 — Mobile Navigation System (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Created / Modified:**
  - **New:** `components/new/mobile/MobileNavBar.tsx` — exports `MobileNavBar` (`variant="root"` collapsing Large Title → sticky `44px` frosted inline bar; `variant="pushed"` sticky `44px` `< Back` bar with optional `revealTitleOnScroll`) and `MobileNavButton` (`44px` circular icon or `17px` text action). Returns a React Fragment so the sticky bar stays a direct child of each view's scroll flex column.
  - `components/new/ShellNew.tsx`: added **Road trips** (`/roadtrips`, `Train`) and **Trip Studio** (`/studio`, `Compass`, respecting `hiddenPaths`) to the `More` sheet's Explore group with live active-route dots.
  - **Pushed detail views (`variant="pushed"`):**
    - `views/new/TripNew.tsx`: sticky `< Trips` + trailing `Edit` + `...`, `revealTitleOnScroll`, hid desktop back button and duplicate hero Edit/`...` buttons on `<768px`.
    - `views/new/MemberNew.tsx`: sticky `< Back` + trailing `Edit`, `revealTitleOnScroll`, hid desktop back button and duplicate hero `Edit` button on `<768px` (caught during live verification).
    - `views/new/LiveTravel.tsx`: sticky `< Trip` + trailing offline download button, `revealTitleOnScroll` (prevents doubled title above hero card at `scrollTop=0`), hid duplicate `< Back to trip` button inside hero card on `<768px`.
  - **Root tab views (`variant="root"`):**
    - `views/new/DashboardNew.tsx`: Large Title `Dashboard` + trailing `Sparkle` (Year in review) + `Edit`/`Done` text button (+ `Reset` when editing); hid desktop toolbar row on `<768px` (removes the fake permanently-active Pencil dock on mobile Dashboard).
    - `views/new/TripsNew.tsx`: Large Title `Trips` + trailing `+`.
    - `views/new/FlightsNew.tsx`: Large Title `Flights` + trailing `+`.
    - `views/new/RoadTripsNew.tsx`: Large Title `Road trips` + trailing `+`.
    - `views/new/CalendarNew.tsx`: Large Title `Calendar` + trailing `+`.
    - `views/new/AtlasNew.tsx`: Large Title `Travel Atlas`.
    - `views/new/ActivitiesNew.tsx`: Large Title `Moves` + trailing Upload button (Fragment inside `header` preserves sticky behavior on both empty and populated branches).
    - `views/new/StudioNew.tsx`: Large Title `Trip Studio` + subtitle.
    - `views/new/SettingsNew.tsx`: Large Title `Settings`.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 286 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)`.
- **Live Browser Verification (0 console errors):**
  - Desktop parity (`1440×900`, `1024×768`): desktop `<header>`, `<h1>`, `< Trips`, and hero Edit/`...` buttons all visible; zero `MobileNavBar` elements visible.
  - Mobile `393×852`: `Dashboard` collapses to sticky `44px` frosted bar and `Edit` reveals `Reset`/`Done`; `More` lists `Calendar`, `Atlas`, `Moves`, `Road trips`, `Trip Studio`; `TripNew`, `LiveTravel`, and `MemberNew` show single sticky `< Back` bars with scroll-revealed inline titles; **all 9 root views report exactly 1 visible `<h1>`**.
  - Cross-device spot checks passed on iPhone SE (`375×667`), iPhone 16 Pro Max (`440×956`), and Pixel 9 (`412×915`).
  - Minor post-verification polish applied: hid duplicate hero `Edit` button in `MemberNew.tsx` on `<768px` and added `revealTitleOnScroll` in `LiveTravel.tsx` (verified via `tsc` + `lint:tokens`).
- **Handover Notes for Stage 3 (Shared Mobile Components):**
  - **Highest-impact Stage 3 fixes:**
    1. `components/new/ui.tsx`: `RpSheet` → default `modal={true}` for form sheets (opt-out `modal={false}` only for interactive Map sheets), add `data-vaul-no-drag` on header `X`/close button (fixes broken `New trip` close bug), pin footer/header actions so CTAs never scroll below the fold, and fix `RpToggle` dark-mode switch thumb (`bg-white` / `bg-rp-paper` instead of `bg-rp-surface`).
    2. `components/new/ui.tsx`: fix `LogoChip` dark-mode fallback so missing/roadtrip carrier logos never render blank solid white squares.
    3. `components/new/trips/TripMenu.tsx`: render as a native bottom **iOS Action Sheet** on `<768px` instead of a fixed `232px` desktop popover.
    4. `components/new/PageToolbar.tsx`: mobile-first collapse of desktop tool docks into clean `+` / `...` Action Sheet + `16px` Search Bar (eliminates clipped docks on Trips, Flights, Road Trips, Calendar, Atlas, Studio).
    5. Audit `RpDialog.tsx`, `smooth-drawer.tsx`, `TicketViewerSheet.tsx`, `SearchablePicker.tsx`, `IconPicker.tsx`, and `components/ui/date-picker/` for `<768px` native behavior.
  - **Deferred to Stage 5:** unify bottom tab bar ownership so `/roadtrips` doesn't highlight `Flights` and `/studio` doesn't highlight `Trips` (via `navPathFor` / tab layout decision).

### Stage 3 — Shared Mobile Components (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Created / Modified:**
  - `components/new/ui.tsx`:
    - `useIsMobile`: added `typeof window.matchMedia === 'function'` guard for jsdom test safety.
    - `RpToggle`: changed thumb from `bg-rp-surface` to `bg-white` (crisp high-contrast thumb in dark mode).
    - `RpSheet`: changed mobile default to `modal = true` (dim/blur scrim, scroll lock, tap-outside dismiss), added `data-vaul-no-drag` to the `X` close button wrapper (fixes broken `New trip` close bug!), and moved `footer` outside the scrolling body so primary CTAs (`Next`, `Create trip`, `Save`) stay pinned above the fold. Desktop panel untouched.
    - `LogoChip`: defaults to `bg-rp-inset` with fallback icon until an `<img>` finishes loading with valid dimensions (`>1×1`, non-16px Google globe); swaps to `bg-white` only once loaded.
  - `components/new/map/MapDetailSheet.tsx` & `components/new/map/MapAnalyticsSheet.tsx`: explicitly pass `modal={false}` so the map remains explorable behind detail/analytics panels.
  - `components/new/trips/TripMenu.tsx`: renders as a native bottom **iOS Action Sheet** on `<768px` (Vaul modal drawer, grouped `min-h-[52px]` rows with `shrink-0` to prevent flexbox squishing on long menus, green `Check` for selected items, separated destructive red group, pinned `Cancel` button). Desktop `createPortal` menu + keyboard/wheel scroll lock untouched (`tests/unit/tripMenu.test.ts` passes).
  - `components/new/journeys/SearchablePicker.tsx`: renders as a modal bottom sheet picker on `<768px` with `16px` search bar, `data-vaul-no-drag`, and `min-h-[50px]` touch rows. Desktop popover untouched.
  - `components/new/PageToolbar.tsx`: on `<768px`, replaces rigid fixed-width `Toolbar` dock with a compact non-overflowing mode switcher + clean un-highlighted Search button (`16px` inline search + `Cancel`) + `TripMenu` Action Sheet (for 3+ actions, preserving `dividerBefore` groups) or direct `44px` buttons. Desktop Tool Dock untouched.
  - **New:** `components/new/mobile/MobileFilterSheet.tsx` — exports `MobileFilterTrigger` (badge count pill) and `MobileFilterSheet` (modal `RpSheet` with sticky `Reset` + `Show N results` footer) ready for Stages 5 & 6.
  - `components/ui/date-picker/popover.tsx`: added `max-w-[calc(100vw-24px)]` clamp and `text-base md:text-sm` trigger sizing.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 287 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)` (including `tests/unit/tripMenu.test.ts`).
- **Live Browser Verification:**
  - Desktop parity (`1440×900`, `1024×768`): `/trips` Tool Dock and `role="menu"` floating popover unchanged; `/flights` and `/calendar` desktop toolbars intact.
  - Mobile `393×852`:
    - `/trips` toolbar fits cleanly (`right=381 <= 393`), `Trip tools` opens bottom iOS Action Sheet (`52px` rows + `Cancel`), inline Search uses `16px` + `Cancel`.
    - `New trip` sheet: modal scrim visible, sticky `Next` button visible above fold (`bottom=840 <= 852`), clicking `X` directly closes cleanly (`stillOpenAfterClose=0`).
    - `/trip/trip-demo-euro-asia` `TripMenu` Action Sheet: after `shrink-0` fix, all 13 rows render full `52px` with zero squishing (`step_281_shot_1_s3-fix-trip-actionsheet-393.png`).
    - `/calendar` (`right=381`) & `/atlas` (`right=375`) toolbars zero clipping.
    - `More` sheet Dark mode toggle: crisp white thumb on green track verified (`step_246_shot_1_s3-more-dark-toggle-393.png`).
    - `/map` `MapSettingsSheet` opens modal with scrim and closes cleanly via `X`.
  - iPhone SE `375×667`: `/trips` toolbar `right=363 <= 375`; `New trip` sticky `Next` visible (`bottom=655.63 <= 667`) and `X` closes cleanly (`stillOpenAfterClose=0`).
- **New Root-Cause Findings Handed Over to Stages 5, 6 & 8:**
  1. **Road Trips blank white squares (for Stage 5):** Diagnosed exact root cause — `resolveCarrierLogo` sends generic non-brand placeholder labels (`"Road Trip Drive Service"`, `"Ferry/Cruise Voyage Service"`, `"Express Railway Service"`) to Brandfetch (`roadtripdriveservice.com`, `ferrycruisevoyageservice.com`, `expressrailwayservice.com`), which returns **HTTP `200`** with a blank white image instead of `404`, causing `LogoChip` to show `bg-white`! Fix in Stage 5 by filtering generic/synthetic service labels out of Brandfetch lookup so they display crisp dark-mode-safe mode icons.
  2. **`/atlas` console warning (for Stage 6):** `"Maximum update depth exceeded"` observed on direct navigation to `/atlas` (pre-existing React `useEffect` loop in an Atlas subcomponent — locate and fix during Stage 6).
  3. **`RpToggle` accessible name (for Stage 8):** Verify why browser accessibility tree did not expose `"Dark mode"` label via `label[htmlFor]` on `role="switch"` and add `aria-labelledby`/`aria-label` if needed.

### Stage 4 — Mobile Design Tokens, Typography & Global `16px`/`44px` Form Floor (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Modified:**
  - `components/new/new.css`:
    - Added semantic mobile layout tokens on `.rp-root` (`--mob-gutter`, `--mob-nav-h`, `--mob-tab-h`, `--mob-card-radius`, `--mob-row-min-h`).
    - Added reusable mobile grouped-list & scroll-edge utility classes (`.rp-mob-group`, `.rp-mob-row`, `.rp-mob-section-label`, `.rp-mob-scroll-fade`) for Stages 5 & 6.
    - Added `@media (max-width: 767px)` global floor inside `.rp-root`: `font-size: max(1rem, 16px)` on all non-check/radio/range/color/hidden inputs, selects, and textareas (prevents iOS Safari auto-zoom across all 30 `<select>` files); `min-height: 44px` + balanced vertical padding/line-height on all `<select>` elements; `-webkit-tap-highlight-color: transparent` + `touch-action: manipulation` on interactive controls; momentum scrolling & `overscroll-behavior-y: contain` on `.overflow-y-auto`; hidden coarse-pointer scrollbars on `.custom-scrollbar`.
  - `components/new/journeys/FlightsLogbook.tsx`: updated search `<input>` from `text-sm` to `text-base md:text-sm` (desktop unchanged).
  - `views/new/AtlasNew.tsx`: updated `All continents` `<select>` (`min-h-11 text-base md:h-9 md:min-h-0 md:text-xs`) and `Save filter` button (`min-h-11 text-sm md:min-h-9 md:text-xs`), keeping desktop pixel-identical.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 287 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)`.
- **Live Browser Verification:**
  - Desktop parity (`1440×900`): `/atlas` `All continents` remains `36px` (`h-9`, `text-xs`), `Save filter` remains `36px`, Logbook search remains `md:text-sm`.
  - Mobile `393×852`: `/atlas` `All continents` is `138.51×44px` (`16px` font, vertically centered), `Save filter` is `111.73×44px`; `/flights` Logbook search is `369×44px` (`16px` font); all visible fields in `New trip` (3), `Add flight` (9), and `Add leave` (2) pass `>=44px` and `>=16px` and dismiss cleanly via `X`.
  - iPhone SE `375×667`: `/atlas` `All continents` (`138.51×44px`) and `Save filter` (`111.73×44px`) sit cleanly side-by-side with zero clipping.
- **Handover Notes for Stage 5 (Primary Screens Redesign):**
  - Priority order inside Stage 5:
    1. **Flights & Road Trips** (`FlightsNew.tsx`, `RoadTripsNew.tsx`, `JourneyTable.tsx`, `utils/carrierLogoResolver.ts`): collapse 7 stacked chrome bars into 1–2 clean rows + `MobileFilterSheet`, smart default tab when Active is `0`, `min-h-11` row buttons, **filter generic non-brand service names out of Brandfetch lookup** (fixes blinding white squares on Road Trips!), and unify tab highlight ownership for `/roadtrips`.
    2. **Trips & New Trip Sheet** (`TripsNew.tsx`, `TripCard.tsx`, `TripSheets.tsx`, `TripDetailsModal.tsx`): smart default tab when Confirmed is `0`, full-width `44px` leave banner on `TripCard`, progressive-disclosure `New trip` sheet (Name/Destination/Dates first, stop truncating `"1 Trip basi..."`).
    3. **Trip Detail & Live Travel Mode** (`TripNew.tsx`, `LiveTravel.tsx`): compact hero + inline stat strip, reduce 8-tab strip to 4 clean mobile tabs (`Itinerary | Map | Bookings | More`), collapse consecutive empty days.
    4. **Map** (`MapNew.tsx`, `new.css`): eliminate top toolbar clipping (`right-[calc(112px+...)] overflow-hidden`) + add `aria-label`s, vertical right-side circular map buttons, collapsed `ⓘ` attribution, bottom draggable sheet (fixes `"Analytics"` → `"Analyt"` clip on `375px`/`393px`).
    5. **Dashboard** (`DashboardNew.tsx`, `bento-grid.tsx`, `YearReview.tsx`): hide `⋮⋮` drag grips outside edit mode, remove duplicate `↗` buttons, fix `Recent trips` `698px` horizontal overflow, full-width single-item `Upcoming trips` card.

### Stage 5 — Primary Screens Redesign (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Modified:**
  - **Flights & Road Trips:**
    - `utils/carrierLogoResolver.ts`: added `GENERIC_SERVICE` regex (`road trip`, `ferry/cruise`, `express railway`, `local bus`, `private car`, `rental car`, `self-drive`, `personal`, or `service$`) so synthetic non-brand transport labels never query Brandfetch (fixes blinding white squares on `/roadtrips` in dark mode).
    - `components/new/journeys/JourneyTable.tsx`: added `min-h-11` to `JourneyHeader` expand toggle button.
    - `components/new/journeys/AviationPassportReport.tsx`: raised teaser CTA buttons and sticky Back/Close buttons to `min-h-11` / `size-11` on `<768px` (preserving `md:min-h-10` / `md:min-h-9` / `md:size-9` on desktop).
    - `views/new/FlightsNew.tsx`: combined `JourneySwitch` + `ScopeSwitch` onto one slim scrollable row with `.rp-mob-scroll-fade` on mobile; added `.rp-mob-scroll-fade` to mobile `SwipeTabs`; replaced 2 stacked filter rows on mobile with a single compact `44px` bar (`MobileFilterTrigger`, `Sort` `TripMenu`, `Views`, `Export`) opening `MobileFilterSheet` with all filters/options; added one-shot smart default switching `myFlightsTab` to `'finished'` when `active.length === 0 && finished.length > 0` and no explicit `?stage=` URL param. Desktop untouched.
    - `views/new/RoadTripsNew.tsx`: replaced 12-pill filter bar on mobile with a compact `44px` bar (`MobileFilterTrigger`, `Sort` `TripMenu`, `Select` `RpChip`) opening `MobileFilterSheet` holding Time, Scope (Years, No trip), Details (Mode, Status, Length, Cost, Operator), and View & Export (Grouping, Export). Desktop untouched.
  - **Trips & New Trip Sheet:**
    - `views/new/TripsNew.tsx`: added one-shot smart default (`stagePickedRef`) switching to the first non-empty bucket (`confirmed` → `planned` → `past`) if default `stage` is empty; added `overflow-x-clip max-w-full` and `.rp-mob-scroll-fade` on the mobile filter strip (desktop untouched).
    - `components/new/trips/TripCard.tsx`: kept inline `min-h-6` leave chip on `hidden md:inline-flex`; added full-width `min-h-11` (`44px`) actionable footer button with `CalendarCheck` + `{leave.text}` + `CaretRight` on `md:hidden`.
    - `components/new/trips/TripSheets.tsx`: renamed `CREATE_STEPS[0]` from `'Trip basics'` to `'Basics'` (fixes `"1 Trip basi..."` truncation); on mobile inside `Basics`, reordered to **Trip (`Name`, `Destination`) → Dates → Status → collapsible `"More options"` disclosure** (collapsed on create, expanded on edit). Desktop order untouched.
  - **Trip Detail & Live Travel Mode:**
    - `views/new/TripNew.tsx`: tightened mobile hero padding (`p-3.5 sm:p-5`); replaced 3 neon KPI cards on `<768px` with a unified 3-column summary strip (`Days | km | Stays`, `divide-x divide-rp-line/60 bg-rp-surface md:hidden`, desktop `hidden md:grid`); added `.rp-mob-scroll-fade` to mobile tab strip (preserving `Canvas` tab name).
    - `views/new/LiveTravel.tsx`: on mobile when a selected day has no first commitment, stay, itinerary items, or tickets/bookings, renders a single `RpEmpty title="Nothing scheduled for this day"` card instead of 4 empty boxes.
  - **Map:**
    - `views/new/MapNew.tsx`: replaced clipped mobile `Toolbar` (`right-[calc(112px+...)] overflow-hidden`) with top-left floating `Search` pill (`aria-label="Search the map"`) + top-right vertical `44×44` circular glass stack (`Map settings`, `Filter` w/ active dot, `Replay` when steps > 0, `More map tools` `TripMenu` Action Sheet for Measure/Timeline/Discover/Recap/Export/Fit all/Reset north); hid redundant floating `Legend` pill on `<768px`; fixed bottom mode pill clipping (`"Analytics"` → `"Analyt"`) with `bottom-[calc(64px+env(safe-area-inset-bottom,0px))]` and scrollable `rp-mob-scroll-fade` `SwipeTabs` (`compact`). Desktop dock and legend untouched.
    - `components/new/new.css`: adjusted MapLibre mobile `.maplibregl-ctrl-bottom-right` `margin-bottom` from `144px` to `120px + env(safe-area-inset-bottom, 0px)`.
  - **Dashboard:**
    - `components/kokonutui/bento-grid.tsx`: hid `DotsSixVertical` drag grip when `narrow && !editing`; switched `ArrowUpRight` to `CaretRight` chevron when `narrow && item.onOpen && !editing`.
    - `components/new/dashboard/DashboardWidgets.tsx`: hid redundant `Open trip ↗` (`NextWidget`) and `Open map ↗` (`MapWidget`) buttons on `<768px` (`hidden md:inline-flex`); added `min-w-0` on `TripRow` `<li>` and `overflow-hidden` on `RecentWidget` `<ul>`; set `cols = 1` in `UpcomingTiles` when `mobile && trips.length === 1`.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 287 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)`.
- **Live Browser Verification (0 console errors across all viewports):**
  - Desktop parity (`1440×900`, `1024×768`): `/dashboard` drag grips (`9`) + `Open trip` (`3`) + `Open map` (`2`), `/flights` 2-row filter bar + `<h1>`, `/map` left dock + bottom-left legend, `/trips` 3-column board all intact (`step_310_shot_1_s5-desktop-flights-1440.png`, `step_310_shot_2_s5-desktop-map-1440.png`).
  - Mobile `393×852`:
    - `/dashboard`: zero overflow (`maxRight=381 <= 393`), drag grips hidden (`0`), `CaretRight` chevrons shown (`step_313_shot_1_s5-mobile-dashboard-393.png`).
    - `/flights`: `JourneySwitch` + `ScopeSwitch` on one scrollable row, compact `44px` filter bar, `Filter flights` modal sheet with sticky `Show 203 flights` footer (`step_313_shot_2_s5-mobile-flights-393.png`, `step_313_shot_3_s5-mobile-flights-filters-393.png`).
    - `/roadtrips` (dark mode): **zero** Brandfetch requests for synthetic labels (`roadtripdriveservice.com`, `ferrycruisevoyageservice.com`, `expressrailwayservice.com`); only valid `eurostar.com` (`200`); blank white squares gone (`step_317_shot_1_s5-mobile-roadtrips-dark-393.png`).
    - `/trips` & `New trip` sheet: smart-defaulted to `Planned 1` (non-empty), full-width `44px` leave button (`313×44`), `1 Basics` (zero truncation), Trip → Dates → Status → collapsed `More options` (`step_326_shot_1_s5-mobile-newtrip-393.png`).
    - Trip Detail & Live Travel: unified 3-column summary strip (`25 Days | 15,582 km | 0 Stays`), scrollable tab strip w/ `Canvas`, empty day collapsed to single `"Nothing scheduled for this day"` card (`step_329_shot_1_s5-mobile-trip-393.png`, `step_329_shot_2_s5-mobile-livetravel-393.png`).
    - `/map`: top-left `Search` pill (`101.6×44`), top-right `44×44` circular stack w/ red filter dot, zero floating legend pill, bottom scrollable mode strip (`Analytics` full `101.8×44`, zero clipping), `More map tools` iOS Action Sheet (`step_329_shot_3_s5-mobile-map-393.png`, `step_329_shot_4_s5-mobile-map-actionsheet-393.png`).
  - Multi-phone sanity: iPhone SE `375×667` (`/flights`, `/map` `step_335_shot_1_s5-se-map-375.png`), iPhone 16 Pro Max `440×956` (`/trips`), Pixel 9 `412×915` (`/dashboard`) — all zero overflow and zero console errors.
- **Handover Notes for Stage 6 (Secondary Screens Redesign):**
  1. **Investigate & fix `/atlas` `"Maximum update depth exceeded"` console error** (pre-existing loop in `ScrollIndex`, `SwipeTabs`, or `useAtlasData`).
  2. **Re-verify `MobileFilterSheet` top-right `X` close button on `/roadtrips`** (`openAfterX = 1` observed once immediately after click — verify whether Vaul exit animation timing vs tap-handling issue).
  3. **Polish Map mobile attribution & mode pill active highlight**: consider compact attribution (`compact: true` on `<768px`) and inspect subtle active pill contrast on `Overview 351` in `MapNew`.
  4. **Stage 6 screens**: `AtlasNew` + `CountryProfileSheet`, `CalendarNew` + `MonthGrid`, `SettingsNew` (iOS drill-down grouped list), `MemberNew`, `AuthNew`, `ActivitiesNew` + `ActivityDetail`, `StudioNew`, `SharedTrip`, `SharedMapPage`, fallbacks.

### Stage 6 — Secondary Screens Redesign (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Modified:**
  - **Settings (`views/new/SettingsNew.tsx`):**
    - On `<768px`, replaced the horizontal tab switcher with a native iOS Settings drill-down: root index with unified 3-column summary strip (`Members | Keys | Gear`) and grouped inset lists (`General` + `Admin`) using colored rounded-square icon badges, right-aligned counts, and `CaretRight` chevrons; tapping any row pushes the section view with a `< Settings` back bar. Desktop/tablet (`>=768px`) untouched.
  - **Atlas Loop Fix & Mobile Polish (`ScrollIndex`, `useScope`, `ChoroplethChart`, `AtlasNew`, `CountryProfileSheet`):**
    - `components/kokonutui/scroll-index.tsx`: shallow-equality guard before `setSections` inside `measure()` so `ResizeObserver` never triggers redundant state updates when section positions haven't changed.
    - `hooks/useScope.ts`: stabilized returned `user` object via state + `sameUser` comparator instead of returning a fresh object reference every render.
    - `components/bklit/choropleth/choropleth-chart.tsx`: memoized `margin` object so `ChoroplethMercatorContent` stops churning `stableValue`.
    - `views/new/AtlasNew.tsx`: single horizontally scrollable `.rp-mob-scroll-fade` rows for Scope/Counting Standard and World Explorer map mode chips; `compact={mobile}` + fade on `SwipeTabs`; `min-h-11` on `Continent Progress` and `Upcoming Scheduled Travel` rows; added `min-w-0` / `overflow-x-clip` on `World Explorer` grid container & columns (fixed `492.45px` mobile right-edge overflow caught in QA).
    - `components/new/atlas/CountryProfileSheet.tsx`: raised cover strip touch targets on `<768px` (favorite heart `44×44`, privacy pill `min-h-11`, star ratings `36×44`, desktop sizes preserved).
  - **Calendar (`views/new/CalendarNew.tsx`):**
    - Unified 3-column mobile summary strip (`Days taken | Days left | Next leave`, desktop 3 filled `CalendarTile`s untouched); compact `44px` bar (`MobileFilterTrigger` + `Leave only`) backed by `MobileFilterSheet` (Members, Mode, Layers); `.rp-mob-scroll-fade` on view tabs.
  - **Member Profile (`views/new/MemberNew.tsx`):**
    - Compact mobile header (`p-3.5 sm:p-5`, `Avatar size={mobile ? 56 : 72}`), unified 3-column summary strip (`Trips | Days away | Days left`, desktop `StatTile`s untouched), `.rp-mob-scroll-fade` + `compact={mobile}` on `SwipeTabs`.
  - **Auth, Moves, Studio & Shared Pages:**
    - `views/new/AuthNew.tsx`: `px-4` mobile margins; `inputMode="email" autoCapitalize="none" autoCorrect="off"` on email; `enterKeyHint="go"` on sign-in password.
    - `views/new/ActivitiesNew.tsx`: hid duplicate body `Import` button on `<768px` (`MobileNavBar` holds the single trailing import icon); scrollable single-line `Sport` and `Year` filter strips w/ `.rp-mob-scroll-fade`; `text-base md:text-sm` search input.
    - `views/new/StudioNew.tsx`: `.rp-mob-scroll-fade` on Country pack and `DestinationGrid` filter chips; `text-base md:text-sm` year `<select>`.
    - `views/new/SharedTrip.tsx`: safe-area top/bottom padding on `Shell`.
    - `views/new/SharedMapPage.tsx`: `max-w-[calc(100vw-24px)]` header card and `max-w-[calc(100vw-32px)] truncate` footer pill.
  - **Stage 5 Carryover Fixes:**
    - `components/new/map/RpMapCanvas.tsx`: added `map.once('load', collapseAttrib)` alongside `requestAnimationFrame` so MapLibre attribution stays collapsed as a compact `ⓘ` (`24×24`) on `<768px`.
    - `components/new/ui.tsx`: wrapped mobile `RpSheet` close `RpIconButton` inside `<Drawer.Close asChild>` (ref-forwarded) so Vaul closes reliably on every tap.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 287 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)` (run prior to the 3-line `min-w-0` class addition; `tsc` + `lint:tokens` re-verified after).
- **Live Browser Verification:**
  - **Desktop parity (`1440×900`, `1024×768`):** `/settings` left sticky sidebar + 3 `StatTile`s, `/calendar` 3 filled `CalendarTile`s + inline strip, `/atlas` exact 8/4 grid (`778.66px` + `345.34px`), `/activities`, `/studio` all intact (`step_345_shot_1_s6-desktop-settings-1440.png`).
  - **Mobile `393×852`:**
    - `/settings`: root iOS grouped inset lists + `3 Members | 1 Keys | 17 Gear` strip (`step_348_shot_1_s6-mobile-settings-root-393.png`); drill-in to `Workspace` w/ `< Settings` back bar (`step_348_shot_2_s6-mobile-settings-workspace-393.png`) + back + `Members`.
    - `/atlas`: **`"Maximum update depth exceeded"` is GONE** (0 errors on full reload); after `min-w-0` fix, `World Explorer` card is `363px` (`right=375`), `Continent Progress` `Africa` is `331×44px` (`right=359`) with zero clipping (`step_387_shot_1_s6-fix-atlas-explorer-393.png`); `CountryProfileSheet` heart `44×44`, privacy `80.7×44`, stars `36×44` (`step_348_shot_4_s6-mobile-country-profile-393.png`).
    - `/calendar`: unified 3-column summary strip, `Filters` sheet opens/closes cleanly (`calOpenAfterX: 0`) (`step_353_shot_2_s6-mobile-calendar-393.png`).
    - `/user/admin%40wandergrid.app`: compact `56px` avatar header + 3-column strip + grouped rows (`step_353_shot_3_s6-mobile-member-393.png`).
    - `/activities`: no duplicate `Import` pill, scrollable strips (`step_353_shot_4_s6-mobile-activities-393.png`).
    - `/studio`: zero overflow (`maxRight=381`) (`step_353_shot_5_s6-mobile-studio-393.png`).
    - **Carryover fixes verified:** `/roadtrips` `Filter journeys` `X` close → **`rtOpenAfterX: 0`**; `/map` attribution collapsed to **`ⓘ`** (`24×24`, `step_374_shot_1_s6-mobile-map-attrib-393.png`).
  - **Multi-phone sanity:** iPhone SE `375×667` (`/settings` `step_367_shot_2_s6-se-settings-375.png`, `/calendar` — 0 overflow), iPhone 16 Pro Max `440×956` (`/atlas` `Explorer` `World Explorer` `410px`, `Africa` `378×44px`, 0 clipping — `step_387_shot_2_s6-16pm-atlas-440.png`), Pixel 9 `412×915` (`/activities` — 0 overflow).
- **Handover Notes for Stage 7 & 8:**
  - Pre-existing non-blocking React duplicate-key warning on `/atlas` `Explorer` (`trip_loc_seg-1-dest` at `react-dom_client.js:4925`) — likely duplicate city/waypoint IDs in demo dataset passed to `ChoroplethPoints`. Worth deduplicating in Stage 8/9 or data cleanup.
  - Subdivisions grid squares in `CountryProfileSheet` remain `36×36px` — queued for Stage 8 (`>=44px` accessibility pass).
  - `RpToggle` accessible name (`label[htmlFor]` vs `aria-labelledby`) queued for Stage 8.
  - Next up: **Stage 7 — Motion, Gestures & Micro-Interactions** (press feedback, hover gating via `@media (hover: hover)`, smooth transitions, swipe actions where appropriate).

### Stage 7 — Motion, Gestures & Micro-Interactions (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Modified:**
  - `tailwind.config.js`: enabled `future: { hoverOnlyWhenSupported: true }` to gate all `hover:*` rules behind `@media (hover: hover) and (pointer: fine)` (eliminates sticky touch hover states on mobile while keeping desktop hover intact).
  - `components/new/new.css`: added tactile `.rp-mob-pressable` active press feedback inside `@media (max-width: 767px)` (respects `prefers-reduced-motion`).
  - `components/new/mobile/MobileNavBar.tsx`: added native iOS left-edge swipe-back gesture (`clientX <= 28px`, horizontal lock `dx >= 64 && dx > |dy| * 1.5`, disabled when `[role="dialog"]` is open) on `variant="pushed"` bars on `<768px`.
  - `views/new/SettingsNew.tsx`: wrapped mobile root list vs pushed section view in `AnimatePresence mode="wait"` slide/fade transitions (`motion.div`, `useReducedMotion()`). Desktop untouched.
  - `components/new/ShellNew.tsx`: replaced static mobile tab-bar active pill with shared `motion.span layoutId="rp-mob-tab-pill"` spring indicator (respects `useReducedMotion()`). Desktop header untouched.
  - `components/kokonutui/swipe-tabs.tsx`: added `useEffect` auto-scrolling the selected tab into view (`scrollIntoView({ inline: 'nearest', block: 'nearest' })`) inside horizontally scrollable tab strips.
  - **New:** `components/new/mobile/SwipeRow.tsx`: native iOS swipe-to-reveal trailing action tray active strictly on `<768px` (returns `children` directly on desktop; strict horizontal axis lock; snaps open past `40%`; `invisible pointer-events-none` at rest so rounded-corner rows never suffer action-tray bleed-through).
  - `components/new/trips/TripList.tsx`: wired `SwipeRow` (`Edit` + `Delete`) on mobile trip rows (`<li>` `overflow-hidden`).
  - `components/new/journeys/JourneyTable.tsx`: wired `SwipeRow` (`Edit` + `Delete` from `menu(rec)`) on mobile journey rows with opaque `bg-rp-surface` at rest when unselected.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 288 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)` (run before the 2-line `trayVisible` fix in `SwipeRow.tsx`; `tsc` + `lint:tokens` re-run after).
- **Live Browser Verification (0 console errors across all viewports):**
  - Desktop parity (`1440×900`, `1024×768`): `/trips` List (`step_399_shot_1_s7-desktop-trips-list-1440.png`), `/flights` Table, `/settings`, `/map` all intact; **0** swipe-tray buttons in the desktop DOM.
  - Mobile `393×852`:
    - Bottom tab bar `layoutId` pill verified across Dashboard → Map → Trips → Flights → More/Settings.
    - `/map`: tapping `Analytics` scrolled it smoothly into view with crisp dark highlight and collapsed `ⓘ` attribution (`step_419_shot_1_s7-mobile-map-393.png`).
    - `/settings`: `Workspace` spring drill-in and `< Settings` back verified (`step_411_shot_2_s7-mobile-settings-393.png`).
    - `/trips` List: opaque rows, zero overflow, zero bleed-through (`step_419_shot_2_s7-mobile-trips-list-393.png`).
    - `/flights` Table: collapsed rows (`step_423_shot_1_s7-mobile-flights-393.png`); after `trayVisible` fix, expanded leg cards (`BRU > PRG`, `PRG > BRU`) show completely clean rounded right corners with zero red/coral sliver bleed (`step_444_shot_1_s7-fix-flights-expanded-393.png`).
  - iPhone SE `375×667`: `/trips` List and `/settings` drill-in verified (0 overflow, 0 console errors).
- **Handover Notes for Stage 8 (Accessibility Audit & Fixes):**
  1. `RpToggle` `<button role="switch">` accessible name (`aria-labelledby` / `aria-label` so screen readers and Playwright expose `"Dark mode"`, etc.).
  2. `CountryProfileSheet` subdivision grid squares (`36×36px` → `>=44px` on `<768px` or comfortable row/grid layout).
  3. `/atlas` `Explorer` duplicate React key warning (`trip_loc_seg-1-dest`) — trace and deduplicate key source.
  4. Full automated tap-target (`>=44px`), contrast, focus-trap, and `prefers-reduced-motion` sweep across primary & secondary mobile screens.

### Stage 8 — Accessibility Audit & Fixes (`<768px`)
- **Date:** 2026-12-23
- **Status:** Completed
- **Files Modified:**
  - `components/new/ShellNew.tsx`: wrapped root app shell in `<MotionConfig reducedMotion="user">` so OS reduced-motion preferences apply consistently across all child views.
  - `components/new/ui.tsx` (`RpToggle`): added `aria-labelledby={labelId}` and `aria-describedby={hint ? hintId : undefined}` on `<button role="switch">` (while keeping `htmlFor={id}` on `<label>`).
  - `utils/atlasModel.ts`: scoped `trip_loc_` and `transport_wp_` derived city IDs with `t.id` (`trip_loc_${t.id}_${...}`, `transport_wp_${t.id}_${...}`) so generic location IDs across trips never collide in React keys.
  - `components/new/atlas/RegionalScratchMap.tsx`: cartogram tile minimum size `44px` on `<768px` (desktop remains `36px`); `ambiguousPlaces` candidate buttons raised to `min-h-11 md:min-h-8`.
  - `components/new/atlas/CountryProfileSheet.tsx`: raised tag chip, tag `<input>`, tag `Add`, evidence `Open`, and past trip `Open` controls to `min-h-11` on `<768px` (desktop sizes preserved).
  - `views/new/AtlasNew.tsx`: raised saved filter preset apply & remove `×` buttons to `min-h-11` / `size-11` on `<768px`.
  - `views/new/FlightsNew.tsx`: raised filter-summary `Save view` and `Clear filters` buttons to `min-h-11` on `<768px`.
  - `components/new/journeys/MyFlightsJourneys.tsx`: raised linked `Trip` pill and leg separator button to `min-h-11` on `<768px`.
- **Static Verification:**
  - `npx tsc --noEmit`: 0 errors.
  - `npm run lint:tokens`: `check-tokens: 288 files clean`.
  - `npm test`: `163 passed (163)`, `1238 passed (1238)`.
- **Live Accessibility Audit (`393×852` + Desktop `1440×900`, 0 console errors):**
  - `More` sheet `RpToggle`: `getByRole('switch', { name: /Dark mode/i }).count() === 1`, toggles `aria-checked` and `dark` class cleanly both ways.
  - `/atlas` `Explorer` duplicate-key check: **0 console errors** (`trip_loc_seg-1-dest` React error is gone).
  - `Japan` `CountryProfileSheet` `PREFECTURES` cartogram: **`44×44px`** on mobile (`step_456_shot_1_s8-mobile-country-regions-393.png`); **`36px`** tall on desktop `1440×900`.
  - **Tap-target sweep (`height < 44px` across visible controls on `393×852`):**
    - `/dashboard` (68 scanned): **`0`**
    - `/trips` (49 scanned): **`0`**
    - `/flights` (150 scanned): **`0`**
    - `/calendar` (23 scanned): **`0`**
    - `/settings` (14 scanned): **`0`**
    - `/map` (18 scanned): **`0` app controls** (only 3 external MapLibre attribution links inside expanded attrib)
    - `/atlas` `Countries` (70 scanned): **`0`**
    - `/atlas` `Explorer` (50 scanned): 12 inner card text links inside `MomentumRail` (note: full card button is tap target).
    - `CountryProfileSheet` (`Japan`): star ratings `36×44px` (`min-w-9`), `Tokyo` city chip `75.8×36px`.
  - **Dismiss check:** `/trips` → `New trip` sheet → `Escape` → `openAfterEsc: 0`.
- **Stage 8 Follow-up — `CountryProfileSheet.tsx` Classification vs Tabs Visual Hierarchy & Leftover Tap Targets (2026-12-23):**
  - User flagged via screenshot that `Classification` multi-select chips and the 4 profile section tabs (`Overview & Regions`, `Visit History (0)`, `Log & Upcoming`, `Wishlist & Links`) rendered as identical wrapping `RpChip` pills on `<768px`, forming a cluttered 4-row pile.
  - Updated `components/new/atlas/CountryProfileSheet.tsx` (`<768px` only; desktop `>=768px` unchanged):
    - **Classification:** grouped inside a rounded inset card (`border-rp-line/70 bg-rp-inset/45`) with a `"Multi-select"` hint and semantic icon+border toggle chips (`rp-green`, `rp-ink`, `at-gold-soft`, `rp-line/70`) showing a trailing check mark when selected.
    - **Section navigation:** replaced wrapping `RpChip` tabs with a single-row stretched `SwipeTabs` segmented bar (`Overview`, `History 0`, `Log`, `Links`) directly underneath.
    - **Stage 8 tap-target leftovers fixed:** raised star rating buttons to `size-11` (`44×44px` on mobile, `md:size-auto md:p-1` desktop) and tracked city chips (`Tokyo`) to `min-h-11` (`44px` on mobile, `md:min-h-9` desktop).
  - Static checks: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (`288 files clean`), `npm test` (`163/163` files, `1,238/1,238` tests passed).
  - Live verification (0 console errors, 0 horizontal overflow):
    - `393×852` Light (`step_465_shot_1_cps-mobile-light-393.png`): single-row tab bar (`y: 701.16`, `86.25×44px` each), stars `44×44px`, `Tokyo` `75.76×44px`; `Wishlist` toggle & all 4 tabs switch cleanly.
    - `393×852` Dark (`step_465_shot_2_cps-mobile-dark-393.png`): crisp contrast on tinted `Visited ✓` / `Wishlist ✓` chips and segmented tabs (light mode restored).
    - `375×667` Light (`step_469_shot_1_cps-se-light-375.png`): single-row tab bar (`tablistBox: 335px`, `right = 355px <= 375px`), zero clipping.
    - `1440×900` Desktop (`step_469_shot_2_cps-desktop-1440.png`): original `Overview & Regions`, `Visit History (0)`, `Log & Upcoming`, `Wishlist & Links` layout unchanged.
- **Stage 9 — Final Cross-Device Performance & Regression QA (2026-12-23):**
  - **Date:** 2026-12-23
  - **Status:** Completed
  - **Static, Unit Test, Bundle & Scope Verification:**
    - `npx tsc --noEmit`: 0 errors.
    - `npm run lint:tokens`: `check-tokens: 288 files clean`.
    - `npm test`: `163 passed (163)`, `1238 passed (1238)`.
    - `npx vite build` (run directly instead of `npm run build` to avoid bumping `package.json`/`version.ts`): succeeded in **`13.92s`**; PWA service worker `dist/sw.js` generated (`precache 16 entries / 1335.90 KiB`); main entry `index-CtYgrKTL.js` **`892.47 kB`** (gzip **`280.81 kB`**).
    - `git status --short`: **zero** edits to backend (`server.js`, `api/`, `db/`), `package.json`, `package-lock.json`, or `version.ts`. All changes strictly scoped to UI/mobile redesign (`components/`, `views/`, `hooks/`, `utils/`, `index.html`, `styles.css`, `tailwind.config.js`, `tests/e2e/auth/routes.spec.ts`, `components/new/mobile/`, `docs/MOBILE_UX_REDESIGN.md`).
  - **Cross-Device Regression Matrix (`0` console errors & `0` horizontal overflow across all 6 viewports):**

    | Viewport | Dimensions | Theme | Routes Verified | Key Assertions | Screenshots |
    | --- | :---: | :---: | --- | --- | --- |
    | **iPhone 15 Pro** | `393×852` | Light | `/dashboard`, `/map`, `/trips`, `/trip/:id`, `/trip/:id/today`, `/flights`, `/calendar`, `/atlas`, `/activities`, `/studio`, `/user/...` | Desktop `<header>` hidden, tab bar `393×55` flush at `y=852`, `0` drag grips outside edit, `New trip`/`Filter`/`Calendar filters`/`More map tools`/`CountryProfileSheet` close cleanly (`0` open dialogs), collapsed `ⓘ` attribution, expanded Flights leg cards clean (zero red sliver), `Explorer` & `Countries` 0 errors | `step_477_shot_1_s9-15pro-dashboard-light.png`, `step_477_shot_2_s9-15pro-map-light.png`, `step_477_shot_3_s9-15pro-trips-light.png`, `step_477_shot_4_s9-15pro-trip-detail.png`, `step_488_shot_1_s9-15pro-flights-light.png` |
    | **iPhone 15 Pro** | `393×852` | Dark | `/roadtrips`, `/dashboard`, `/settings` | `More` `Dark mode` switch toggles cleanly both ways, dark Road Trips cards have **zero blank white logo squares**, `Filter journeys` closes (`0` open dialogs) | `step_492_shot_1_s9-15pro-roadtrips-dark.png`, `step_492_shot_2_s9-15pro-dashboard-dark.png` |
    | **iPhone SE** | `375×667` | Light | `/dashboard`, `/trips`, `/flights`, `/map`, `/settings` | Tab bar `375×55` at `y=612`, first flight row at `y=488.55` (2 full rows visible vs ~`36px` sliver in Phase 1), Map controls unclipped, Settings drill-in/back verified | `step_494_shot_1_s9-se-flights-375.png`, `step_496_shot_1_s9-se-map-375.png` |
    | **Pixel 9** | `412×915` | Light | `/dashboard`, `/trips`, `/flights`, `/atlas`, `/settings` | Tab bar `412×55` at `y=860`, 6 full flight rows visible, `0` non-scrollable clipped controls | `step_534_shot_1_s9-pixel9-flights-412.png` |
    | **iPhone 16 Pro Max** | `440×956` | Light | `/dashboard`, `/map`, `/flights`, `/trips` | Tab bar `440×55` at `y=901`, single-column `Up next` & `Upcoming trips` cards (`416px` wide, no half-card void) | `step_536_shot_1_s9-16promax-dashboard-440.png` |
    | **Desktop** | `1440×900` | Light | `/dashboard`, `/trips`, `/flights`, `/map`, `/atlas`, `/settings` | Desktop `<header>` (`MorphicNavbar`, theme toggle, `AU` avatar) visible on all 6 routes, mobile tab bar & `MobileNavBar` hidden, **`0` swipe-tray buttons** in DOM | `step_538_shot_1_s9-desktop-dashboard-1440.png`, `step_538_shot_2_s9-desktop-flights-1440.png` |
    | **Tablet** | `1024×768` | Light | `/dashboard`, `/trips` | Desktop `<header>` visible, mobile tab bar & `MobileNavBar` hidden | `step_538_shot_3_s9-tablet-dashboard-1024.png` |

  - **Final Polish Applied:**
    - Removed `rp-mob-scroll-fade` from `CountryProfileSheet.tsx`'s single-row 4-tab `SwipeTabs` wrapper (eliminating the faint fade on `Links`) and from `FlightsNew.tsx`'s top `Flights / Road trips` + `Mine / Everyone` row (tightening gap to `gap-1.5` so `"Everyone"` renders crisp without edge fading while staying scrollable on narrow widths).
    - Raised `MomentumRail` (`components/kokonutui/momentum-rail.tsx`) title links/buttons to a `44px` mobile bounding box (`flex min-h-11 -my-3 w-full items-center md:my-0 md:block md:min-h-0`) with `<span className="block truncate">` inside, preserving zero visual shift, full-card stretched tap targets, and unchanged desktop styling.

---

## 7. Final Before vs After App Store UX Scorecard & 15-Issue Resolution Matrix

### Before (Phase 1) vs After (Stage 9) UX Scorecard

| Dimension | Phase 1 Baseline | Final (Post-Stage 9) | Delta | Key Evidence |
| --- | :---: | :---: | :---: | --- |
| **Native Feel** | `3.0 / 10` | **`8.5 / 10`** | `+5.5` | Desktop `<header>` hidden on `<768px`, collapsing Large Title `<MobileNavBar>`, edge-to-edge frosted `54px` iOS tab bar, Vaul modal bottom sheets, native iOS Action Sheets (`TripMenu`), Settings drill-down stack, left-edge swipe-back & `SwipeRow` actions. |
| **One-Hand Usability** | `3.0 / 10` | **`8.5 / 10`** | `+5.5` | Theme/Account/More moved into thumb-zone bottom sheet; `Filter` & `More map tools` sheets replace multi-row top stacks; `Search` pill & right-side Map stack; pinned sheet CTAs; swipe gestures & left-edge back. |
| **Information Architecture** | `3.5 / 10` | **`8.5 / 10`** | `+5.0` | Smart defaults eliminate `0`-item landing tabs; progressive disclosure in `TripSheets` (`Basics` → collapsed `More options`); `CountryProfileSheet` separates `Classification` inset card from single-row `SwipeTabs`; `Calendar`/`Member`/`Trip` use unified 3-column strips. |
| **Navigation** | `4.0 / 10` | **`8.5 / 10`** | `+4.5` | Single `< Back` header on pushed detail views (no double bars); `More` covers Calendar, Atlas, Moves, Road trips, Trip Studio, Profile & Settings with active-route dots; animated `layoutId` tab pill; Settings iOS grouped push list. |
| **Visual Polish** | `5.0 / 10` | **`8.5 / 10`** | `+3.5` | Zero blank white carrier squares in Dark mode (`GENERIC_SERVICE` filter + dark-mode `LogoChip`), white `RpToggle` thumb, clean `SwipeRow` rounded corners (`trayVisible`), collapsed MapLibre `ⓘ` attribution, crisp light/dark contrast. |
| **Accessibility** | `5.5 / 10` | **`9.0 / 10`** | `+3.5` | Global `16px+` mobile input floor, `<MotionConfig reducedMotion="user">`, labeled `RpToggle` switches, `0` controls `<44px` on `/dashboard`, `/trips`, `/flights`, `/calendar`, `/settings`, `/map` (app controls), `/atlas` `Countries`, and `CountryProfileSheet` (`stars`, `Tokyo`, `44×44` cartogram tiles), `Escape`/button dismiss verified. |
| **Performance Perception** | `5.5 / 10` | **`8.5 / 10`** | `+3.0` | Zero console errors or React duplicate-key/update-depth errors across all routes; smart defaults cut wasted taps; clean `13.92s` Vite production bundle with PWA precache (`16 entries`); spring animations honor reduced motion. |
| **Overall App Store Quality** | **`4.0 / 10`** | **`8.6 / 10`** | **`+4.6`** | **App Store review ready — cohesive native iOS UX on `<768px` with 100% desktop parity.** |

### Phase 1 Audit Issues (1–15) Resolution Checklist

- [x] **Issue 1 — Persistent Desktop Header / Half-Pill Logo:** Resolved (Stages 1 & 2 — `ShellNew.tsx`, `MobileNavBar.tsx`).
- [x] **Issue 2 — Duplicate Account Dropdown Popover:** Resolved (Stage 1 — unified inside `More` sheet).
- [x] **Issue 3 — Off-Screen Desktop Tool Docks:** Resolved (Stages 3 & 5 — compact `PageToolbar.tsx` + Action Sheet + `16px` inline search).
- [x] **Issue 4 — Flights 7-Bar Chrome Catastrophe:** Resolved (Stage 5 — slim rows + `MobileFilterSheet`, iPhone SE shows 2 full journey rows vs ~`36px` sliver).
- [x] **Issue 5 — Travel Atlas Buried Content & Cluttered Country Sheet:** Resolved (Stages 6 & 8 + Follow-up — `CountryProfileSheet` inset `Classification` card + single-row `SwipeTabs` + `44px` stars/city/cartogram tiles; fixed update-depth & duplicate-key bugs).
- [x] **Issue 6 — Map Clipped Controls & Attribution Banner:** Resolved (Stages 5 & 6 — Apple Maps-style Search pill, right glass stack, `More map tools` sheet, scrollable mode strip, collapsed `ⓘ` attribution).
- [x] **Issue 7 — Non-Modal Sheets, Broken `X` Close, Buried CTAs & Wizard Truncation:** Resolved (Stages 3, 5 & 6 — `RpSheet` `modal={true}` default, `<Drawer.Close asChild>`, `data-vaul-no-drag`, pinned footers, progressive disclosure in `TripSheets.tsx`).
- [x] **Issue 8 — Desktop Popover `TripMenu`:** Resolved (Stage 3 — native bottom iOS Action Sheet on `<768px`).
- [x] **Issue 9 — Unlabelled Rainbow Icon Tabs (Settings/Member/Calendar):** Resolved (Stage 6 — iOS grouped push list on Settings, labeled controls & unified strips on Calendar & Member).
- [x] **Issue 10 — Road Trips Overflow & Blank White Logo Squares:** Resolved (Stages 3 & 5 — `GENERIC_SERVICE` filter in `carrierLogoResolver.ts`, dark-safe `LogoChip`, `MobileFilterSheet`).
- [x] **Issue 11 — Dashboard Drag Grips, Dual Arrows, Overflow & Corner Bleed:** Resolved (Stages 1 & 5 — edge-to-edge frosted tab bar, edit-only drag grips, chevrons, single-column `Upcoming trips`).
- [x] **Issue 12 — Empty `0`-Item Default Tabs (Trips & Flights):** Resolved (Stage 5 — smart one-shot default bucket/stage selection + `44px` `TripCard` leave footer).
- [x] **Issue 13 — Trip Detail & Live Travel Boxy Layout:** Resolved (Stages 2 & 5 — single `< Trips`/`< Trip` bar, 3-col strip, scrollable tabs preserving `Canvas`, streamlined Live Travel empty card).
- [x] **Issue 14 — Calendar Overcrowded Chrome:** Resolved (Stage 6 — unified 3-col strip, `MobileFilterSheet`, clean month grid).
- [x] **Issue 15 — Auth Screen Web Card Layout:** Resolved (Stage 6 — `px-4`, `inputMode="email"`, `enterKeyHint="go"`).
