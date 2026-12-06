# Domain rules

> Status: first draft from the 2026-11-12 audit. Each rule names where it is enforced today. A rule enforced in
> more than one place is a duplication risk; the preferred single home is marked **→ home**.

## Entities

| Entity | Stored in | Owner field | Meaning |
| --- | --- | --- | --- |
| User | `users` | itself | A member of the one workspace. `role` is `Admin` or `Partner`. Leave balances live on the record |
| Trip | `trips` | `participants[]` (user ids; migration 0003 converted stored emails) | A journey with dates. **Also** used for flight bundles (`isBundleOnly`). Leave is no longer stored on trips (migration 0004) |
| Leave entry | `leave` | `memberId` (the member or an admin writes; everyone reads) | Time off for one member: dates, day length, days worked, a leave type or a split, a state (draft, planned, requested, approved, rejected, cancelled), an optional `tripId` and a note |
| Transport (leg) | embedded in `trip.transports[]` **or** a row in `flights` with `tripId` | `ownerId` on `flights` rows | One flight, train, ferry, bus, car leg. The `flights` table holds every mode, not only flights |
| Visited item | `visited` | `ownerId` | Atlas entry: a country or city with a residence status |
| Sport activity | `activities` | `ownerId` (only the owner reads and writes; others read it only when `shared`) | One recorded hike, ride, run, walk or swim (Hike, Bike, Run, D-09): sport, start time, distance, times, elevation, heart rate, an encoded track, its bounding box, the H3 cells it passed through and, from imported files, resampled streams (D-11) |
| Entitlement type | `entitlements` | admin-managed | A leave category with accrual and carry-over policy |
| Config | `configs` | admin-managed | A saved public-holiday calendar |
| Event | `events` | admin-managed | A custom workspace day (offsite, working Saturday) |
| Workspace settings | `settings` (key `workspace`) | admin-managed | Currency, formats, defaults, integration keys, sign-up switch |
| Trip share | `trip_shares` | trip writers | Token for the public read-only trip page |

## Rules

### Identity and access
1. The first account becomes `Admin`; later self-registered accounts are `Partner`. Server: `/api/auth/register`.
2. Public sign-up is **open unless** `settings.allowSelfRegistration === false`. Server, `AuthNew.tsx`,
   `WorkspacePane.tsx`. (Open question: should the default be closed? See DECISIONS D-01.)
3. The workspace always keeps at least one Admin; an Admin cannot delete themself. Server: `PUT/DELETE /api/users`.
4. Non-admins may edit only their own user record and never their own role. Server.
5. A logout, password change or role change revokes every session of that user (`tokenVersion`). Server.

### Trips
6. A participant is matched by user id **or** email, case-insensitive. Server `isTripParticipant`; client code
   mostly matches id only (`participants.includes(user.id)`). **→ home:** one `isParticipant(trip, user)` shared
   helper, and store ids only.
7. A new trip always includes its creator. Server `OWNERSHIP.trips.prepareNew`.
8. Any participant may edit every field of a trip, including the participant list and privacy. Server.
9. `status` mixes user intent (`Planning`, `Cancelled`) with a date-derived phase (`Upcoming`, `Past`). It is
   re-derived in at least four places: `utils/tripsModel.ts`, `utils/calendarModel.ts`, `utils/dashboardModel.ts`,
   `hooks/useExpeditionMapData.ts`. **→ home:** `utils/tripsModel.ts` (see STATE_MACHINE.md).
10. Archive hides a trip from planning boards (`archived: true`); Delete removes it.
10a. A plan is not a booking. Imported or planned items carry `plan` metadata (`types.ts` `ItemPlan`, `TripPlan`);
    a leg or activity whose `plan.bookingStatus` is `unbooked`/`candidate` and that has no number or booking reference
    is *proposed* (`utils/tripPlan.ts` `isProposed`): labelled "Not booked", and kept out of the flight log and the
    next-flight card. Hotel candidates live in `trip.plan.stays` and become an `Accommodation` only when booked.
    A budget estimate (`trip.plan.budget`) never creates `Expense` records. Import and export rules:
    `docs/TRIP_INTERCHANGE.md` (home: `utils/tripInterchange.ts`).

### Transports and flights
11. "Is this leg a flight?" Server restore and `useFlightLog` move logic: `!mode || mode === 'Flight'`. Flights
    page list: `mode === 'Flight'` only, so a flight saved without `mode` is stored but never shown.
    **→ home:** one `isFlightLeg()` in `utils/`, and make `mode` required on write.
12. A leg lives either inside a trip or as a standalone `flights` row (`tripId` empty or `unassigned`). Moving
    between the two goes through `/api/batch` so it is atomic.
13. Flights and visited rows are a shared household log: every signed-in member can read all of them; only the
    owner or an Admin can change them. Server `OWNERSHIP.flights`. Every page that counts or lists them goes through
    `utils/scope.ts`: "Mine" (default) or "Everyone", chosen with the switch on the Dashboard, Flights and Atlas (D-02).

### Leave
14. Leave is recorded as leave entries (`leave` collection, one per member, `tripId` links one to a trip; its dates may
    differ from the trip's). Planned, requested (as pending) and approved entries count; drafts, rejections and
    cancellations never do. Deleting a trip unlinks its leave; deleting a member deletes theirs. Leave is counted only by
    `utils/calendarModel.ts` (`memberLeaveDays`, `balancesFor`) against the member's policies, the working week and their
    public holidays; pages get those rules from `hooks/useLeaveRules.ts`. A working day costs at most one day across a
    member's entries. Carried-over days are used first and expire on the source policy's date; weekend holidays under
    the "lieu" rule add a day to the Lieu type (else the first Annual type).
15. `User.allowance` / `leaveBalance` / `takenLeave` are legacy: migration 0005 turned them into an Annual allowance and
    an adjustment (`legacyLeaveConverted`), and nothing reads them. A balance is the type's allowance for the leave year
    (its `yearStartMonth`), plus the policy's opening balance, the member's `leaveAdjustments`, carry-over and days in
    lieu; monthly allowances report what has accrued so far. A member's own `workingDays` replace the workspace's.
15a. Sport activities are personal (D-09). Only the owner reads one unless they mark it `shared`; admins are not
    exempt, because a route shows where someone lives and moves. Only the owner changes or deletes one, and the server
    keeps `ownerId`. Admin backups and restores still carry every activity, like every other table.
15b. Activities synced from the Strava API (D-10) belong to the member who connected Strava. Each Strava activity is
    stored once, as `strava-<id>`, whether it came from the export or the API; the sync only adds missing ones. Strava
    tokens stay on the server and out of backups.
15c. One workout is one activity, whatever its sources (D-12). An imported workout whose time mostly overlaps one of
    the member's stored activities, with an agreeing sport, is that activity and is not added again
    (`utils/activityMatch.ts`); it is merged into it instead (`utils/activityMerge.ts`, server copy
    `backend_files/activityMatch.js` for the Strava sync): the stored activity keeps its own figures and edits, takes
    only what it lacks (`filledFrom` says from where), and keeps the other source's figures in `alsoFrom`, whose ids
    count as its own. Apple Health workouts are stored as `apple-<start seconds>-<sport>`.

### Data hygiene
16. Every write is shape-checked by `validateRecord` (ids, dates, list fields, sizes). Rules are thin: unknown
    fields pass, `mode`, `status` and `privacy` enums are not all checked.
17. Every write bumps `version`; a write that names a stale `version` gets 409.
18. Backups never contain password hashes, calendar tokens, reset codes or paid API keys. Restored users without
    a password must be given a reset code by an Admin.

## Glossary

- **Journey**: Flights page grouping of legs (round trip, multi-city), computed by `utils/journeysModel.ts`.
- **Bundle**: a trip created only to hold flights (`isBundleOnly`).
- **Road trip**: a trip whose legs are land/sea modes; the Road trips page.
- **Atlas**: the visited countries/cities view (`visited` collection).
- **Local mode**: dev-only `VITE_LOCAL_MODE=true`, all data in localStorage.
