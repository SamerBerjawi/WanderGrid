# Changelog

All notable changes to WanderGrid are listed here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow the tags in this repository
(v0.1 to v0.5, then 1.0.0, 1.1.0, 1.2.0, 1.2.1 and 1.2.2).

## [1.2.2] - Unreleased

Fixes and upgrades from using 1.2.1: Plan leave, Import a booking and Route replay.

### Fixed

- **Trip Studio map labels were hard to read in dark mode**: light names had a light outline. Names and dots now
  use the page's surface colour as their outline, dark in dark mode and light in light mode.
- **Deleting one source deleted the whole workout** when Strava and Apple Health had both recorded it. Removing a source
  now keeps the activity with its other source (with that source's figures); the activity card asks whether to remove
  one source or delete it completely, and Delete activities says how many will stay.
- **A trip showed two or three times on the Calendar** once leave was added for it: the trip, then the leave named after
  it. Leave linked to a trip now shares the trip's bar (marked with a small sun) when it falls within the trip's dates;
  the day's detail shows them as one card, with the leave inside the trip. The Calendar also shows each trip's chosen icon instead of a plain suitcase.
- **Plan leave did nothing** for a workspace with no leave types, which is every workspace the new app has not set up
  (there is no screen for leave types yet). It now always opens: it shows the days a trip needs, and **Add Annual leave**
  creates a starter leave type right there (your yearly allowance, or 25 days). A trip with no travellers says to add one.
- **Leave figures disagreed between pages.** The Member page and Year in review counted every calendar day of a leave
  trip (weekends included) and put it all in the year it started; the Dashboard ignored weekends, holidays and half days.
  Every page now counts leave the Calendar's way, so a Monday-to-Sunday week off is 5 days everywhere, not 7.
- **The same day could be counted twice.** Time off and a trip over the same dates (or two trips) took a day each; a
  working day now costs at most one day in all. The leave sheet says when new leave overlaps other leave, and Plan leave
  shows days already covered by time off as covered rather than asking for them again.
- **Two weekend holidays could land on the same Monday** under the "next working day" rule (Christmas on a Saturday and
  Boxing Day on a Sunday). Each now moves to the next working day no other holiday holds.
- **"Day in lieu" did nothing.** A counted holiday on a weekend now adds a day to the member's time-in-lieu type (or
  their annual leave when there is none).
- **Carry-over never expired.** Carried days are now used first and are lost after their expiry date (some months into
  the year, or a fixed date); the balance warns before the date.
- **Import a booking read almost nothing from real emails.** The reader now follows the layouts that are actually sent:
  a date heading above the flight, airports and times on separate lines, ticket receipts with `03MAR` dates and
  `0830` times, three-letter airline codes (EZY, BAW), labelled Departure and Arrival lines, Check-in and Checkout with the date
  on the next line, and Arrival and Departure for a stay. A stay is no longer dropped for lacking a hotel name, and trains
  (Eurostar, SNCF, Trenitalia and more) are read from "Brussels-Midi → London St Pancras" lines.

### Changed

- **The activity card is a neutral sheet with colour where it counts.** The sport's colour is now an accent (a stripe
  and a badge); each kind of figure has its own colour (time, pace, climb, heart rate, calories,
  cadence, power) in the key figures, chart titles and charts; heart rate zones run cool to hot and the fastest split
  stands out.
- **New date pickers everywhere.** Every date field (trips, stays, legs, activities, leave, events, holidays,
  expenses, journeys, members, the Atlas and the Map filter) now opens a calendar in a popover, built on the Untitled UI
  date pickers, instead of the browser's own date input. Dates show in the format chosen in Settings, the calendar starts
  the week on the day chosen on the Calendar page, and a picked date only counts once you press **Apply**. Date ranges
  (trip dates, check-in and check-out, leave) are picked in one calendar; the Map's filter keeps separate From and To
  dates, so either can be left open.
- The Dashboard's **Reset widgets** button only shows in Edit mode, and uses the list-restart icon.

### Added

- **Move a whole trip to other dates.** When you change a planned trip's start date, the trip form offers to move
  everything on it by the same number of days: flights and other legs, stays, activities, stops, the planned days
  and any leave taken for it. Times stay as they were; what was recorded on a flight's old day (actual times, gates,
  aircraft) is cleared, and spending you already logged keeps its dates. Turn it off to keep the plan's dates.
- **Trip Studio (first part).** A new page, **Trips > Explore in Trip Studio** (`/studio`), to plan from sourced
  information: pick a month and browse destinations (with that month's average weather and what is in season) and
  their places (sights, seasonal variants such as cherry blossom at a temple, festivals and experiences), filter them,
  open one to see what is known and what is not, with its sources, and mark places Must do, Save or Skip in a draft
  that saves as you go. An admin installs the bundled **Japan pack** (13 destinations, about 130 places, 24 seasons and
  events) from Settings > Integrations > Destination packs; nothing is fetched while planning and no AI is involved.
  Drafts are private to their owner and included in backups. Maps show where the destinations are (with day trips
  from each base) and where a destination's places are, with nearby destinations by distance; sites show their
  OpenStreetMap opening hours where mapped, and every destination has its average weather.
- **Trip Studio planner.** **Plan the days** turns a draft into a day-by-day plan: choose a start date and nights (or
  pick from the best date windows of a month, ranked by what is in season, the leave days it costs with your public
  holidays, and the weather), a pace and who is coming. It shares the nights between stays, turns nearby places into
  day trips, keeps closed days and out-of-season picks off the plan, and says why each place is on its day; pin a place
  to a day to move it. Everything comes from the installed pack. Travel between stays uses real rail or road routes
  when the server has them (or your own time), and every leg says where its time comes from. Destinations near a city
  in your Atlas say "Been here", and the list can hide them.
- **Make a trip from a Trip Studio plan.** The plan becomes an ordinary trip (stops, unbooked stays, days with the places
  in order, proposed train or car legs and day trips), shown in the itinerary import preview before anything is saved.
  Making it again updates the same trip and keeps your own changes; the trip links back to its plan.
- **Trip Studio: Lebanon.** A second country pack: Beirut, Byblos, Batroun, Tripoli, the Qadisha Valley and the
  Cedars, Baalbek, the Bekaa, the Chouf, Sidon and Tyre, with sourced sites, climate and the summer festivals. With two
  packs installed, Trip Studio shows the countries as chips; a draft stays in its own country.
- **Trip Studio: live details.** A place's sheet can check what Tripadvisor, Google Maps and Wikipedia say about it
  now: ratings, rankings, hours, whether it is open or closed, and a summary, each source on its own with its credit
  and link. Admins add the Tripadvisor and Google Places keys in Settings > Integrations (Wikipedia needs none).
  Only each source's id for the place is stored; nothing is fetched until someone asks.
- **Trip Studio: finishing touches.** A trip made from a plan now has its places on the map, so the trip map, the Route
  tab and routed legs work at once. Admins can download an installed pack (it installs again elsewhere) and its credits
  (every source and image with its licence). Lebanon's legs show a car, screen readers hear which leg or dates a button
  changes, and long plans render about three times faster on phones.
- **Trip Studio: open travel sources.** A destination now shows the UK and US official travel advice for its country,
  the next 16 days' forecast (your trip's days outlined) and its Wikivoyage guide. The plan marks public holidays on
  the days they fall and shows the public transport journey between stays from published timetables (Transitous).
  Live details add OpenStreetMap facts (hours, entry fee, wheelchair access) and nearby Wikimedia Commons photos with
  their authors. None of these sources needs a key, and each is shown with its credit and a link.
- **Trip Studio: duplicate a draft.** Copy a draft (from its name in the draft panel, or from Your drafts) to try another
  itinerary while the original stays as it is: same dates, stops, nights, choices, pinned days and own travel times.
  Your drafts now shows each draft's stops and nights. Duplicating a trip made from a draft (or imported from a file)
  gives a copy that is no longer linked to it, so making the draft or importing the file again still updates the original only.
- **Trip Studio: Read more and Editor's picks.** Destinations and places link to searches on Lonely Planet, Atlas
  Obscura, Time Out, Culture Trip (and Rick Steves in Europe) and the Nomadic Matt, Earth Trekkers and Wanderlust
  blogs, plus a few hand-picked articles from the pack (Tokyo, Kyoto, Osaka, the Three Star Road towns, Beirut,
  Byblos, Baalbek). Nothing from those sites is copied.

- **Import from Apple Health.** Hike, Bike, Run's Import sheet (and Settings > Data) reads the Health app's
  "Export All Health Data" archive, even one of several gigabytes, in the browser. Every workout comes in: walks,
  hikes, runs and rides, and also yoga, strength training, HIIT, tennis and the rest, with its route, calories, climb
  and the watch's heart rate (as a chart line too).
- **One workout, one activity, whatever its sources.** A run that reaches WanderGrid from Strava and from Apple Health
  (or a file) is stored once. The activity already here stays as it is and takes what the other source adds: the
  watch's heart rate (also as a chart line on a phone recording), calories, a route it lacked. Each source's own
  figures are kept with it. This works in every import and in the Strava sync.
- **Hike, Bike, Run is now Moves**, with a running-shoes icon in the top bar; the page's heading reads "Run, Bike, Hike,
  and More!". Its address stays /activities, and /moves opens it too.
- **Delete activities.** An activity's details card has **Delete activity**, and **Delete activities** (in the Import
  sheet and Settings > Data) removes all of yours from one source (Strava export, Strava sync, Apple Health, files) or
  all of them, for instance to import again from scratch. Nothing changes on Strava or in Apple Health.

- **Leave is its own record.** Time off no longer hides inside trips: each member's leave is an entry with its own dates,
  day length, days worked, leave type, state and note, optionally linked to a trip (its dates can differ from the
  travel dates). Your existing leave moves over by itself when the server starts (and when an older backup is restored).
- **Where leave stands**: an idea, planned, requested, approved (confirmed), rejected or cancelled. Ideas show on the
  calendar but never count; requests count as pending. Turn on **Track requests and approvals** for a member in
  Settings › Leave to use the request flow.
- **The Calendar shows trips and leave apart**, with a Leave layer, an **Add leave for this trip** action on a trip, and
  in the leave sheet the trip it is for, a note, and what each balance would have left before you save.
- **A year plan in the leave optimizer.** Say how many leave days to spend, the kind of breaks you like and your
  favourite months: it picks the breaks that give the most days off ("Take 4 days off to enjoy 9 days in a row"),
  shows the total ("66 days off for 20 leave days"), lists the long weekends that need no leave, and can add the whole
  plan to the calendar as ideas.
- **Leave over time, and reminders.** The Member page's Leave tab shows leave by month, what the year's leave bought
  ("21 days off for only 11 leave days") and a year-by-year table (offered, taken, planned, carried in, lost, left). The
  Calendar has a Reminders card (leave coming up, carried-over days expiring, leave left late in the year, requests still
  waiting), the Dashboard's leave widget shows the most pressing one, and Year in review says what the leave bought.
  Each reminder can be switched off in Settings › Leave.
- **Drag on the Calendar, and a week view.** Drag across days to add leave for them, or drag a leave bar to other days
  to move it (with Undo); Shift + arrow keys pick days from the keyboard. A new **Week** view shows every item of a week
  (a list of days on a phone).
- **Trips and leave check each other.** A trip shows when its leave was refused, is still waiting, sits on other dates,
  or leaves working days uncovered; the Calendar lists the trips whose leave needs a look; leave with no trip offers
  **Plan a trip for these days**, and the new trip takes that leave over.
- **Holiday calendars for every year, and regions.** Follow a country or a region once and its holidays count every
  year: a missing year is fetched when the Calendar opens. A region (for example Bavaria) adds its own holidays to the
  country's. Admins can add days by hand to a calendar (kept when it is refreshed).
- **Company days count.** An event marked "not a working day" is a day off for everyone (leave over it costs nothing);
  a working Saturday costs leave like any other working day.
- **The balance ledger** in Settings › Leave: a leave year that starts in any month (a June start makes "2026" run
  June 2026 – May 2027), an opening balance, adjustments with a note (+ a bonus day, − days taken elsewhere),
  "accrued so far" for monthly allowances, and each member's own working week for part-time schedules.
- **The old yearly allowance is retired.** Each member's "days a year" and "days taken" become an Annual leave allowance
  and an adjustment (once, when the server starts or a backup is restored). New members start with each leave type's
  default allowance.
- **Settings › Leave**: leave types (name, kind, colour, default allowance, carry-over and its expiry) for admins, and each
  member's allowance per type and year, with what is left, carried over or about to expire beside it, **Copy to next
  year**, and the weekend-holiday rule. Members set their own allowances; admins set anyone's.
- **PDF tickets in Import a booking.** Choose or drop one or more PDFs (e-tickets, boarding passes, hotel vouchers); the text is
  read in your browser and never leaves the device. A scanned PDF with no text says so.
- **Choose where a booking goes before you import it**: match by dates, a new trip, or any trip. A trip's own menu also has
  **Import a booking**, which adds to that trip.
- **Flights found without their airports** (a flight number and date only) are looked up from the number, or you type the
  airports; **Add a flight by hand** is there when nothing could be read.
- **Route replay, richer.** A **0.5x** speed; a plane that flies each new route while it draws; a caption for each step with its
  route, airline and distance and anything reached for the first time (a country with its flag, a place, an airline) plus
  milestones such as 10,000 km or once round the world; countries that fill in as you first reach them; running totals of
  countries, places, airlines, flights and the longest route; and a camera that frames each new route or flies in to where it
  ends. A gear button on the replay bar switches each of these on or off, and the choice is remembered on the device.

## [1.2.1] - 2026-11-08

Every 1.2.0 feature is now on for everyone, and the feature-flag system is gone.

### Changed

- **All twelve 1.2.0 features are always on**: booking import, Year in review, Leave meets trips, Where next ideas,
  Achievements, Route replay, Offline trip packs, Entry requirements, Trip expenses, Jet lag helper, Loyalty wallet
  and Public trip links. Nothing needs turning on, and the `VITE_FF_*` build variables no longer do anything.
- The forgot-password flow and the Archived planner view, which were behind flags that defaulted to on, are plain
  features now.

### Removed

- **The feature-flag system** (`config/featureFlags.ts`, `isFeatureEnabled` and the `VITE_FF_*` variables).
- **The `GEV_*` feature flags and the map layers they hid.** OpenFreeMap vector basemaps are now always on
  (`VITE_FF_GEV_P04B_OPENFREEMAP` no longer exists). The "Daily satellite" (NASA GIBS true colour) and
  "3D elevation" map layers, both off by default and never shown in production, are gone with
  `VITE_FF_GEV_P04C_GIBS_DAILY` and `VITE_FF_GEV_P04D_TERRAIN`. Relief shading and the Night lights basemap are
  unchanged; saved map settings for the removed layers are dropped when they load.

### Upgrading from 1.2.0

- No action is needed. If you built the app with `VITE_FF_*` variables, they are ignored; remove them from your
  build settings.

## [1.2.0] - 2026-11-08

Twelve new features for planning, travelling and sharing a trip. Each one is behind its own `VITE_FF_*` flag and is
off by default, so nothing changes until you turn it on (1.2.1 turns them all on). The build number now reads `v1.2-YYMMDD.N`.

### Added

- Public trip links (behind `VITE_FF_PUBLIC_TRIP_LINKS`, off by default): Share link on a trip creates a read-only page for family, no account
  needed, with the map, the plans by day and each flight's status. Costs, booking references, seats and notes are never
  included, and turning the link off ends it at once.
- **Route replay on the Map** (behind `VITE_FF_MAP_REPLAY`, off by default): a clock tool on the Map's dock plays your
  past journeys back in the order you made them, from your first route to your latest, with the newest strongest and
  the date, route count and distance so far. Play, pause and scrub, at 1x, 2x or 4x; it follows the map's filters,
  so you can replay a single year. A long history still takes about twenty seconds.
- **Offline trip packs** (behind `VITE_FF_OFFLINE_PACKS`, off by default): **Save for offline** in a trip's menu keeps the
  trip on your device: its dates, every leg with its booking reference, seat, terminal and gate, your stays with their
  references and addresses, activities and notes, and the map tiles of the area, fetched ahead. A saved trip opens
  without a connection from the **Saved for offline** tool (or from "Open saved trips" when the trips fail to load),
  follows the trip when it changes while you are online, and is removed from the same place. The map tile cache holds
  up to 2,500 tiles for 60 days, enough for several trips.
- Loyalty wallet (behind `VITE_FF_LOYALTY_WALLET`, off by default): add frequent-flyer and hotel numbers to a member under Documents. They appear
  on the back of the matching airline's boarding pass and on the trip's bookings and stays. Set your own status levels
  to see how far this year's flights are towards the next one.
- **Leave meets trips** (behind `VITE_FF_LEAVE_PLANNER`, off by default): a trip now shows what it costs in leave
  and whether the leave is there. A chip on the trip's card and page says "Needs 4 days of leave", "4 days of
  Annual leave" or, in red, "3 days over Annual leave". **Plan leave** opens a day-by-day view of the trip with the
  weekends and public holidays left out (and the days per year when a trip crosses New Year), each leave type with
  what it has left and would have after, and a suggested type; one button books it, with Undo. It counts exactly as
  the Calendar does, and also checks everyone else on the trip.
- **Jet lag and time-zone helper** (behind `VITE_FF_JET_LAG_HELPER`, off by default): a journey's sheet now shows how far ahead
  or behind the destination is, the time there now, and when it lands on both clocks. A flight gets a **Jet lag** section
  with a sleep and light plan for the days after: when to start shifting, when to sleep on the flight, what to do on
  landing for the hour you arrive, which hours to seek and avoid light, and about how many days it takes to catch up. It
  follows daylight saving, so a crossing when the US and Europe are on different clocks shows the real gap.
- **Where next ideas** (behind `VITE_FF_WHERE_NEXT_IDEAS`, off by default): the Dashboard's Where next widget can show your
  coming days off, each with a wishlist place that is worth the trip in that time: three days off suggest somewhere
  within a couple of hours' flight, a long break somewhere farther. Long weekends come from your public holidays (or a
  weekend plus one leave day when there are none), skip dates you are already away, and open a new trip with the
  dates and place filled in.
- **Trip expenses with exchange rates** (behind `VITE_FF_TRIP_EXPENSES`, off by default): the Costs tab of a trip gets a ledger.
  Log what you spend in the currency you paid in; it is converted at the European Central Bank's rate for that day
  (looked up for you, and yours to change), shared equally or by amount between the travellers, and totalled with the
  budget. **Who owes whom** shows the fewest payments that settle everyone up. New `GET /api/proxy/fx/:date?from=&to=`
  on the server (Frankfurter, cached for a month per past day). Expenses are saved on the trip with the rate they were
  entered at, so totals never drift.
- **Entry requirements and document checks** (behind `VITE_FF_ENTRY_REQUIREMENTS`, off by default): a chip on a trip's page
  checks each traveller's passport against every country the trip goes to: too short for a destination that asks for six
  months (or three after leaving the Schengen area), ending before the trip does, or a permit to arrange (ESTA, UK ETA,
  eTA, eVisitor, NZeTA, an e-Visa or a visa). The **Documents** sheet lists it per traveller and country and sends you to
  the passport details to fix what is missing. The visa table is a small starter set for common passports and destinations,
  dated, and says to confirm with the official site.
- **Achievements in the Atlas** (behind `VITE_FF_ATLAS_ACHIEVEMENTS`, off by default): a trophy tool opens the stamps you
  have earned, in the look of a passport page, each with levels: continents, countries, trips, nights away, a run of
  months with a trip, distance (laps round the Earth), your longest flight, aircraft types, airlines, the 25 busiest
  airports, rail kilometres, ferry crossings, crossing the equator and going inside a polar circle. They are counted
  from your trips, flights and places, so they stay right as your log changes, and "Next up" shows what is closest.
- **Year in review** (behind `VITE_FF_YEAR_IN_REVIEW`, off by default): a Dashboard tool that opens a story of a
  year of travel, one slide at a time: distance (with the times round the Earth and the split by flights, rail,
  road and sea), nights away by month, countries (and the new ones), the longest flight, favourite route, airline,
  airport and aircraft, estimated CO₂, leave used, and a summary you can copy. Pick any year that has travel; a
  quiet year skips the slides it has no figures for. Nothing advances by itself.
- **Import a booking** (behind `VITE_FF_BOOKING_IMPORT`, off by default): Trips › Import a booking reads a
  confirmation email, pasted or saved as `.eml` / `.html`, and adds its flights, trains, buses, ferries, car hire,
  hotel stays and restaurant or event reservations to the trip whose dates they fall in, or to a new trip named
  after the destination. It reads the schema.org booking data most airlines, rail operators and hotels put in their
  emails, and otherwise finds flight segments and check-in/check-out dates in the text. Items already in the trip
  are skipped; a flight already in the log as an independent flight moves into the trip. Undo takes it all back.

### Fixed

- A country typed as "France" was read as the retired code FX (and "Germany" would have been DD, "United Kingdom"
  UK) wherever a country name is turned into a code.

### Upgrading from 1.1

- No action is needed. The server creates the new `trip_shares` table (public trip links) when it starts, and `GET
  /api/proxy/fx/:date` (trip expenses) and `GET /api/public/trips/:token` (public trip links) are new routes.
- Turn a feature on by setting its flag, for example `VITE_FF_TRIP_EXPENSES=true`, when building the app.

## [1.1.0] - 2026-10-25

The first update after the redesign: fixes found while using 1.0, a Sankey chart for airports and a much more
detailed calendar feed. The release line is also what the app shows in its build number now (`v1.1-YYMMDD.N`).

### Added

- An airport or place sheet draws a vertical Sankey of its routes: arrivals across the top, departures across
  the bottom, each as wide as the number of times you travelled it, with the top 8 per side and a "+N others"
  node. Hover, focus or tap a node to see the count or open the route; the routes list stays below.
#### Calendar sync
- The subscribable feed and the app's own `.ics` files now list **individual events** instead of one block per
  trip: each flight (and, if you turn them on, train, bus and ferry legs) at its real time with booking details,
  a check-in and a check-out per stay (or one event for the stay), timed activities, and optionally your time off
  and public holidays. Times are written in UTC when the airport or place time zone is known and as floating
  local times otherwise, so your calendar never shifts them. Items keep a stable UID, so editing a flight updates
  its event, and the trip's version is the `SEQUENCE`.
- **What to sync** in Calendar > Options chooses what the feed holds and builds the link as you change it.
  Query parameters (one link, one choice): `trips`, `flights`, `transport`, `stays`, `activities`, `leave`,
  `holidays`, `planning` (each `0` or `1`), `stay=split|span`, `cost=1`, `reminders=1` with `remindFlight`,
  `remindStay` and `remindActivity` in minutes, and `private=full|busy|hide`. Without parameters the feed holds
  trips, flights and stays. Your choice is remembered per person (`GET`/`PUT /api/calendar/prefs`).
- The feed sends an `ETag` (so a poll that finds nothing new gets `304`), a refresh hint, and cancelled trips drop
  out of it. Semicolons in trip text are now escaped properly in the feed.


### Fixed

- **Hidden widgets only while editing.** The dashboard's list of hidden widgets shows only in Edit mode (phones
  included), animates in and out, and leaves nothing behind otherwise. Restoring a widget keeps keyboard focus
  in a sensible place.
- **"+N more" opens the rest.** On the member page's Passport, "+N more" is now a button that reveals the
  remaining stamps in place ("Show fewer" closes them). The same fix applies to the flight alerts, the flights
  offered to a trip and the Flights page's "Who flew" and airline breakdowns, where "+N more" was only text.
- **Carrier logos on the Flights page now come from Settings > Carriers.** The Flights page, Road trips, trip pages, map sheets and the flight finder share one lookup that finds the carrier you set up (by code, name or the letters of the flight number, so "KLM Royal Dutch Airlines" finds "KLM") and draws its logo the way the Carriers section does. Changing a carrier shows up without a reload. A carrier you have not set up shows the mode icon instead of a guessed Clearbit or favicon image, unless Brandfetch knows it.
- The Dashboard World map showed wrong points: a trip to "California" pinned in Central America, dots in the
  ocean and at (0, 0), straight dark lines across the US and Scandinavia. Points now need real coordinates,
  a trip's pin must fit its own legs and sit on land, land and sea legs follow their traced route, and the
  place search ranks a state above a village of the same name.
- **Scratch map filters.** Lived in no longer washes lived countries in a flat fill (they get their own
  colour), a Visited toggle joins the scratch filters, Layovers now finds layover-only countries (a connecting flight's next origin was
  counted as a stay) and hides them, and City pins Off removes every pin and route-end marker.
- Still maps (Flights, Road trips, trip header, dashboard World) draw the real road, rail and sea routes
  instead of straight lines once they are known.
- The scratch map is drawn with finer 10m borders when zoomed in, and the Night lights basemap stays sharp at
  high zoom (vector streets and labels over the lights, since the imagery ends at level 8).
- **Atlas: merging many duplicates no longer fails.** Merging 250+ duplicate records stopped halfway with
  "Too many requests" (one request per record, and four reloads per write). The merge is now planned once and
  applied in a few atomic steps with progress, Stop, Retry and Undo, the review list is grouped by country and
  paged, and the page reloads once at the end. New route `POST /api/visited/merge`.
- **Atlas: places with no name.** Unknown places are kept apart by their coordinates instead of being folded
  into one city. Open one to type a name or press **Find the name** (new `GET /api/proxy/reverse-geocode`);
  saving writes the name into the atlas and into every trip, stop and transport it came from, with Undo, and
  never changes coordinates. **Find names** does it for all unnamed places at once, after you review the
  proposals.

### Removed

- **The Google Gemini API and every AI feature built on it.** The server route `POST /api/ai/generate`, the
  Gemini key in Settings › Integrations (field, Test button, status), its key tester and the
  `GEMINI_API_KEY` / `GEMINI_MODEL` environment variables are gone. The trip AI guide, AI flight analysis and AI
  packing list had already left with the original interface, so no page loses a control. Plain tools such as
  the master packing list, the leave optimizer and place search are unchanged.
- **The CARTO basemap key.** The Settings field, the CARTO raster tile source and its service-worker cache rule.
  The default basemaps are OpenFreeMap vector styles and never used CARTO; the optional raster path only
  applied with a key and `VITE_FF_GEV_P04B_OPENFREEMAP=false`, and now uses Esri.
- Upgrade note: stored Gemini and CARTO keys are ignored. Workspaces and backups that still contain
  `googleGeminiApiKey` or `cartoApiKey` load and restore normally; the server never sends them to a browser or
  exports them, and drops them the next time settings are saved. Remove `GEMINI_API_KEY` from your
  environment if you set it.

## [1.0.0] - 2026-10-23

The redesign release. Every page, dialog and message of the app was rebuilt in one new design language
(the "New" pages, specified in [UI_UX_DESIGN_REFERENCE.md](UI_UX_DESIGN_REFERENCE.md)), and the new
pages are the only interface. The original interface was removed before release; the git tag `classic-final`
holds the last commit that has it.

### Upgrading from 0.5

- **URLs.** The new pages answer at the original paths: `/` and `/dashboard`, `/planner` and `/trips`,
  `/trip/:id`, `/flights`, `/roadtrips`, `/map`, `/atlas`, `/calendar`, `/user/:id` and `/settings`. The
  preview URLs used during development (`/trips-new`, `/trip-new/:id` and so on) redirect to them, and old
  aliases such as `/flights-2` and `/planner-2` still resolve.
- **The old interface is gone.** Old `/classic/...` bookmarks redirect to the same page (for example
  `/classic/planner` opens `/planner`). There is no way back to the old pages in the app; see *Removed* below
  for what only they did.
- **Interface themes.** The Golden Hour and Departure Board themes were removed with the old interface. The
  pages offer Light, Dark and Auto. A stored theme value from the old picker is ignored (and left in the
  browser's storage).
- **Data.** No migration is needed. Two optional fields were added to stored records (a trip's `targetBudget`,
  and `originGeoKey` / `destGeoKey` on transports, which record which text a leg's coordinates belong to).
  Older records without them keep working.
- **Server.** Additive API changes only: `GET /api/settings` also returns where each key comes from
  (`keySources`), administrators can test a stored key on the server (`POST /api/integrations/test-key/:service`),
  and country holiday calendars are served through the backend (`GET /api/proxy/holidays/countries` and
  `/api/proxy/holidays/:year/:countryCode`, Nager.Date with OpenHolidays as a fallback). No existing route
  changed shape.
- **Requirements** are unchanged: Node 20, PostgreSQL 15, and `JWT_SECRET` set in production.

### Added

#### Interface themes and the map dock (between 0.5 and the redesign)
- Interface themes **Golden Hour** and **Departure Board**, with a theme QA pass over every page, a map dock
  for the view modes, and a Docker image published for every pull request. These themes now apply to the
  original interface under `/classic`.

#### Design system
- One design language for the whole app: Outfit typeface, a warm light theme and a derived warm dark theme,
  colour tokens (`rp-*`) with a fixed meaning (mustard planned, green confirmed, rust needs action, ink
  travelling now), compact filled stat tiles, and 44 px touch targets throughout.
- KokonutUI components ported to the app's tokens and icon set: Split Nav, Tool Dock, Swipe Tabs, Command
  Palette, Smooth Drawer, Hold Button, Particle Button, Undo Button, Switch Button, Momentum Rail, Throw Deck,
  Scroll Index, Morph Popover, Stack Panel, Flick Card, Metric Card, Spending Ring and Widget Grid. Charts use
  BklitUI.
- A new shell: a pill menu bar on tablets and desktops, a bottom tab bar with a quick-action button on phones,
  an account menu, a theme switch and a command palette.
- Three more accent colours for transport (sea, navy and plum), so each of the seven modes of transport has
  its own colour and icon. Ferry and Cruise now have different icons.
- Hugeicons everywhere, with a searchable icon finder (the whole free set, loaded only when used).

#### Sign-in (AuthNew)
- One card for sign in, register, first-run administrator setup and password reset, with a one-tap demo setup
  in local mode and a Particle Button submit.
- Deep links survive sign-in: open `/trip/abc` signed out, sign in, and you land on it.

#### Dashboard (DashboardNew)
- A bento of widgets you arrange yourself (lift by the grip or a long press, drag, resize, keyboard
  support), saved per user: up next, upcoming trips, travel stats, leave balance, a world map of where you
  have been, passport stamps, a "where next?" card deck from your wishlist, and year-over-year analytics
  (distance, nights and spend over time, with trips pinned as events).
- Layouts per screen size, an "Edit widgets" mode for phones, and a useful first-time view with no data.

#### Trips (TripsNew) and a single trip (TripNew)
- Trips as a board (columns or rows) or a list. Drag a card to change its status with Undo; drop zones for
  Archive and Delete (a Hold Button confirms). Sort, search, year filter, cancelled and archived views,
  duplicate trip, and capped lists with "Show all" and year grouping for long histories.
- A three-step New trip flow (Trip basics, Transport, Stays) with place search, an icon finder, leave type
  and allocations, privacy, and members.
- A trip page with a compact header (status colour, stops with their weather, total cost) and the trip's map
  beside it on a plain light or dark basemap, three filled stat tiles (days and nights booked, kilometres,
  stays and activities), and sections:
  - **Itinerary**, day by day, with logos and costs.
  - **Canvas**: the whole plan on one grid. Drag activities, legs and stays between days with Undo;
    overlapping stays sit side by side.
  - **Route planner**: a main journey of legs (own car, rental, train, bus, ferry, cruise) and day trips from
    any stop (Amsterdam to Delft and back). Each leg shows an estimated distance and time, each stop its
    nights and weather. Saving writes ordinary transports and stops.
  - **Bookings**, **Costs** (total, per person, per day, breakdown, and a target budget with a progress bar),
    **Gear** (packing list with progress) and **Notes**.
- Leg details in the editor: class, seat, exit row, terminals and gates, aircraft registration, vehicle,
  pick-up and drop-off, distance, website, notes, custom fields, and stops along a road leg (which also count
  as visited places).
- From and To on every leg are place searches tuned to the kind of transport (airports for flights, stations
  for trains and buses, ports for ferries), saving exact coordinates and keeping airport codes for flights.

#### Flights (FlightsNew) and Road trips (RoadTripsNew)
- A flight log as a table with a detail sheet, a boarding-pass card that flips, journey timelines that group
  flights automatically (connections, round trips), a seat map, and one hero card with every number.
- Find a flight by number and date (FlightStats, AeroDataBox, AviationStack and ADSBdb), live tracking within
  hours of departure with real progress, the route actually flown from the transponder track, flight alerts
  for flights leaving soon, and "next flight" on a trip.
- Filters (time, year, class, status, airline, airport, length, cost), grouping, large logs that stay fast,
  who flew when a trip has several members, and phone layouts.
- A three-step import wizard with column mapping, export, a calendar export and share, and spend and
  carbon-footprint figures shared with Road trips.
- Road trips is a sibling page for trains, buses, rentals, your own car, ferries and cruises, with real ferry
  lines from OpenStreetMap on its map; journeys added anywhere in a trip appear in both places.

#### Map (MapNew) and Atlas (AtlasNew)
- A full-screen map with a tool dock, flights, land and sea and scratch-map views, a globe with atmosphere
  and elevated route arcs, day and night shading, relief, basemap cards (light, dark, satellite and more),
  per-route detail sheets with airline logos, filters, and route colours by region or frequency. Animated
  routes move at one speed, so longer routes take longer.
- Place names are in proper case, and a place shows the weather where it is.
- A travel atlas with a world map coloured by status (lived, visited, wishlist, layover), country and city
  lists as grids or rails, a scroll index, a wishlist deck with "Been there", a review drawer for merging
  duplicate places, and a country sheet that lists the trips, flights and road trips for it.

#### Calendar (CalendarNew)
- A month and a year view of leave, trips, public holidays, weekends and events, with a roving-focus
  keyboard grid, a day drawer on phones, a ring for leave by type, leave-type colours, and per-member filters.
- Leave editing with half days and allocations across types and years, a leave optimizer, country holiday
  calendars per year (with holidays you can switch off), trip calendar export and a subscribe link.

#### Members (MemberNew) and Settings (SettingsNew)
- A member page: passport-style overview with country stamps and flags, places split into countries and
  cities, leave by type, documents, and profile and account panels. Removing a member is a Hold Button.
- Settings as nested panels: Workspace (preferences, default basemaps, theme), Members, Integrations (keys
  masked, each testable on the server, with the source of each key shown), Gear (master packing list),
  Carriers, and Data (backup with merge or replace, restore, global data refresh with progress).

#### Messages, dialogs and loading
- Toasts as one ink pill with Undo, confirm dialogs (a Smooth Drawer on phones, a Hold Button for
  destructive actions), calm error screens, install and update banners, skeletons and popovers in the same
  language, on both the new pages and `/classic`. Existing code keeps calling `toast.*` and `confirmDialog`.
- Overlays trap focus, close on Escape, restore focus and respect reduced motion.

#### Weather
- A weather pill (open-meteo, no key, cached, silent on failure) at every route stop and day trip, on a
  trip's header and on a place on the map: the day's high and low within two weeks, otherwise right now.

### Changed

- The new pages are the default routes and the only shell; the Sidebar, Golden Hour and Departure Board
  shells are under `/classic`.
- Route logic moved from `App.tsx` into a tested `utils/routes.ts` (canonical paths, aliases, redirects and
  `/classic`), with a calm not-found screen instead of silently opening the Dashboard.
- Saving a trip no longer looks up every leg's coordinates again; legs remember the text their coordinates
  were found for and are looked up only when it changes. A picked airport is no longer replaced by a text
  lookup.
- Tab strips on phones keep their pill and the selected tab when they scroll.
- Removing a leg hands its price to another leg of the same booking.
- Numbers roll when they change (distances, counts and totals).

### Fixed

- A production build failure caused by the 6 MB Hugeicons set being matched by the service worker's
  precache; it is now a separately named, runtime-cached chunk.
- Overlapping stays no longer draw on top of each other.
- Several merge regressions between the stacked redesign branches (a lost route-colour mode, import
  restorations and renumbered decision references).

### Security

- The flight tracker no longer sends a masked API key, and integration keys are tested on the server so they
  never need to reach the browser in full. Keys are shown masked in Settings.

### Removed

- The original interface under `/classic` and its themes (Golden Hour, Departure Board), with the shell,
  the old pages, the liquid-glass components and the dependencies only they used (`recharts`, `leaflet`,
  `react-simple-maps`, `@google/genai`, `html2canvas` and others). Recover any file from the tag
  `classic-final`: `git show classic-final:<path>`.
- Features that existed only there (§5.5 of the design reference): the trip AI guide and AI flight analysis,
  flight import directly on a trip page, the full-screen cinematic map, the Departure Board view of flights,
  the old Dashboard widgets (achievements, cabin donut, top airports and airlines, earth-orbits hero), the
  Road trips hub tabs, per-trip edit buttons on the member page and the page-wide Save button in Settings.

### Known limitations

- **Testing.** The end-to-end specs for the original pages were deleted with them; only the route spec
  remains, so there are almost no end-to-end specs for the pages yet. The new features were exercised in local mode and against the
  real server on an in-memory database, not against a real PostgreSQL server.
- Live flight tracking, provider key tests and the holiday providers were not exercised against the live
  services during development.

## [0.5] - 2026-10-14

### Added
- Unified, ranked place search for cities, airports and stations, with a city registry that merges and cleans
  duplicate cities and a country registry for map matching and atlas analytics.
- Natural Earth country borders, aviation airport categories with filters and zoom-gated labels, an opacity
  slider for aviation dots, and a dedicated city size setting.
- Reliable road and rail tracing (multi-profile rail routing, throttled queue with retries, server-side route
  persistence) and a consistent Light / Dark basemap grouping with themes that follow the basemap.
- Build versioning shown in the sidebar (`v0.5-yymmdd.x`).

### Changed
- Reusable Tabs component, an accessible custom dropdown replacing native selects, a tabbed member page,
  and removal of the redundant Planner-2 view.
- Performance work: smaller initial bundle and precache, scoped refetches, atomic bulk deletes, in-memory
  search, and glass effects reserved for hero surfaces.

### Fixed
- Audit remediation across security and data integrity (single Tailwind source and Content-Security-Policy,
  session handling, and more), unintended logout during backup restore, and many map and routing fixes
  (road geometry, runways across basemaps, airport labels and dots).

## [0.4] - 2026-10-03

### Added
- Trip setup board for creating trips with transport legs, layovers, carrier detection, airline logos,
  stays and existing-booking suggestions, plus a daily planner board with half-day stay spans.
- Granular backup and restore with merge and replace modes; excursion grouping and route-managed transports;
  pit stops and waypoints for road trips.
- 3D globe horizon culling and a celestial atmosphere option; glass date and date-range pickers, custom
  dropdown portals and a refreshed form language.

### Changed
- Glass component set rolled out across forms, drawers (with focus trapping) and transport forms; Ferry and
  Cruise combined into one transport component.

### Fixed
- Several broken imports after the glass migration and bundling regressions.

## [0.3] - 2026-08-20

### Changed
- Tailwind moved from the CDN to a compiled PostCSS build; response compression and cache headers; debounced
  cache persistence; lazy loading for the flight import wizard, spreadsheet library and runway dataset;
  throttled map animation and parallelised geographic data fetches.

### Fixed
- Stabilised the data-sync hook and de-duplicated in-flight requests.

## [0.2] - 2026-08-19

### Added
- A Deck.gl GPU map engine with multi-source tiles, basemap customisation (solar, weather, airport
  runways), heatmap density by frequency, and 100% reset and fit-to-bounds controls.
- Multi-modal routing for road and rail (OSRM and BRouter), a route-corridor intelligence service, and a
  route-flights cache.
- A vacation calendar, a road trips module, a Travel Atlas view with a visited-locations API, PWA support and
  better session management.
- Database pre-population, database tuning and a refactored backend.

## [0.1] - 2026-05-29

First tagged version of the self-hosted travel planner, flight log and leave manager.

### Added
- Trips with flights, stays and activities; flight bundling, multi-select and filtering; sorting.
- PostgreSQL storage with retrying start-up, local-to-server migration, a flights table, health check and
  seeded administrator; authentication; a connection-mode indicator.
- Carrier management and global airport and carrier data; live flight tracking; flight and trip export to
  calendars and calendar sync.
- Route and transport management, road trip waypoints, a 3D expedition map with cinematic mode and timezone
  slider, a packing list with AI help, and member profiles.
- Docker and Docker Compose deployment (configurable for NAS), Node 20, lazy-loaded views.
