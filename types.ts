import type { LoyaltyProgram } from './utils/loyalty';

export interface User {
  id: string;
  name: string;
  email?: string; // New: Auth identifier
  password?: string; // Write-only: sent when setting a password, never returned by the API
  passwordResetRequired?: boolean; // Set by the API when the account has no usable password
  version?: number; // Server-managed edit counter for conflict detection
  role: 'Admin' | 'Partner' | 'Child';
  leaveBalance: number; // in days
  takenLeave: number;
  allowance: number; // Keep for backward compatibility / aggregate view
  lieuBalance?: number; // Added for Lieu Rule
  policies?: UserPolicy[]; // New: Granular policy configuration
  holidayConfigIds?: string[]; // Legacy: saved calendars followed one year at a time (SavedConfig.id); read when `holidayCalendars` is unset
  /** The holiday calendars followed, every year: a country ("BE") or a region ("DE-BY"). */
  holidayCalendars?: string[];
  holidayWeekendRule?: 'monday' | 'lieu' | 'none'; // Per-user rule for how to handle weekend holidays
  /** Track requests and approvals for this member's leave (Requested / Approved / Rejected) instead of Planned / Confirmed. */
  leaveApproval?: boolean;
  /** The member's own working week (0=Sun … 6=Sat); the workspace's when unset. Part-timers set theirs. */
  workingDays?: number[];
  /** Manual changes to a balance (days given or taken back), per leave type and leave year. */
  leaveAdjustments?: LeaveAdjustment[];
  /** Set once the old yearly fields (`allowance`, `takenLeave`) were turned into allowances (migration 0005). */
  legacyLeaveConverted?: boolean;
  /** Which leave reminders this member sees in the app (each on unless set to false). */
  leaveReminders?: Partial<Record<LeaveReminderKind, boolean>>;
  activeYears?: number[]; // New: Explicitly tracked years for UI persistence
  profilePicture?: string;
  nationality?: string;
  dateOfBirth?: string;
  passportNumber?: string;
  passportIssuingEntity?: string;
  passportIssueDate?: string;
  passportExpiryDate?: string;
  /** Frequent-flyer and hotel numbers, matched to the carrier or hotel they are for. */
  loyalty?: LoyaltyProgram[];
}

/** In-app leave reminders a member can turn off. */
export type LeaveReminderKind = 'upcoming' | 'expiring' | 'unused' | 'requests' | 'trips';

/** A manual change to a member's balance: + days given (a bonus day), − days taken back (days recorded elsewhere). */
export interface LeaveAdjustment {
  id: string;
  entitlementId: string;
  /** The leave year it applies to. */
  year: number;
  days: number;
  /** When it was made (YYYY-MM-DD). */
  date?: string;
  note?: string;
}

export interface UserPolicy {
  entitlementId: string;
  year: number; // Year-specific configuration
  isActive: boolean;
  /** Days already there when the year starts, before anything WanderGrid counts (a first year, or a balance from elsewhere). */
  openingBalance?: number;
  isUnlimited?: boolean; // New: Per-user override for unlimited allowance
  // Configuration moved from Global to User/Year specific
  accrual: {
    period: AccrualPeriod;
    amount: number;
  };
  carryOver: {
    enabled: boolean;
    maxDays: number;
    targetEntitlementId?: string; // "Existing category" or "Self"
    expiryType: CarryOverExpiryType;
    expiryValue?: number | string; // e.g., 3 (months) or "06-30" (fixed date)
  };
}

export interface TripAllocation {
  entitlementId: string;
  days: number;
  targetYear?: number; // New: specific year this allocation applies to
}

export type TransportMode = 'Flight' | 'Train' | 'Bus' | 'Car Rental' | 'Personal Car' | 'Cruise' | 'Ferry';

export interface GeoCoordinates {
  lat: number;
  lng: number;
  tz?: string; // Timezone ID (e.g. "America/New_York")
  country?: string;
  countryCode?: string;
  displayName?: string;
  city?: string;
}

export interface RoadTripWaypoint {
  id: string;
  name: string; // Location name
  type: 'Stop' | 'Food' | 'Lodging' | 'Sightseeing' | 'Fuel';
  notes?: string;
  coordinates?: GeoCoordinates;
  addToVisited?: boolean;
  visitDate?: string;
}

export interface Transport {
  id: string;
  itineraryId: string; // Grouping ID for round trips/multi-city
  type: 'One-Way' | 'Round Trip' | 'Multi-City';
  mode: TransportMode; // New: Transport Type
  provider: string; // airline, train operator, rental company
  identifier: string; // flightNumber, train number, plate number
  confirmationCode: string;
  origin: string;
  destination: string;
  departureDate: string;
  departureTime: string; // HH:mm
  actualDepartureTime?: string; // HH:mm (Actual)
  arrivalDate: string;
  arrivalTime: string;
  actualArrivalTime?: string; // HH:mm (Actual)
  travelClass?: 'Economy' | 'Premium Economy' | 'Business' | 'First';
  seatNumber?: string;
  seatType?: 'Window' | 'Aisle' | 'Middle';
  isExitRow?: boolean;
  /** New pages: which of the trip's members flew this leg. Absent means everyone on the trip. */
  passengers?: string[];
  /** Who paid for this leg (account user id or trip companion id). */
  paidBy?: string;
  /** Exclude this leg's cost from personal cost analytics (for example employer-paid travel). */
  excludeFromAnalytics?: boolean;
  /** New pages: overrides how the Flights page groups this leg. `alone` keeps it out of any journey; `j:<id>` joins every leg with the same key. */
  journeyKey?: string;
  /** New pages: the route actually flown, saved from the live transponder track: [longitude, latitude] pairs, about 80 points. */
  track?: [number, number][];
  /** Track validation & provenance summary (DATA-07). */
  trackMetadata?: {
    source: string;
    coverageRatio: number;
    isPartial: boolean;
    segmentCount: number;
    actualDistanceKm?: number | null;
    importedAt?: string;
  };
  cost?: number;
  
  // Car Rental Specifics
  pickupLocation?: string;
  dropoffLocation?: string;
  vehicleModel?: string;
  waypoints?: RoadTripWaypoint[]; // New: For road trips
  
  isLayover?: boolean; // True if this transport leg was a transit/layover
  isExcursion?: boolean; // True if this transport is an excursion or route journey
  website?: string;
  reason?: string; // Business/Personal
  
  // Metadata
  duration?: number; // in minutes (timezone corrected)
  distance?: number; // km
  logoUrl?: string; // URL to carrier logo

  // Coordinates for Map
  originLat?: number;
  originLng?: number;
  destLat?: number;
  destLng?: number;
  /** The origin / destination text the coordinates above were found for; they are looked up again only when the text changes. */
  originGeoKey?: string;
  destGeoKey?: string;
  
  // Helper for flight tracking
  providerCode?: string; // IATA code for airline (e.g. AA)
  /** New pages: set when the leg was filled in from a live-data lookup (AeroDataBox), so its row shows the antenna. */
  liveDataSource?: 'aerodatabox' | string;

  // AirTrail Explicit Fields
  departureTerminal?: string;
  departureGate?: string;
  arrivalTerminal?: string;
  arrivalGate?: string;
  tailNumber?: string;
  isApproximate?: boolean;
  approximateYear?: number;
  customFields?: Array<{ key: string; value: string }>;
  notes?: string;
  /** Planning metadata (status, priority, where it was imported from). Absent on legs entered as bookings. */
  plan?: ItemPlan;
  // Associated Trip (for flattened/query contexts)
  tripId?: string;
  tripName?: string;

  // Flights 2.0 Additive Operational, Timing, Identity, Provenance & Grouping Fields
  operationalStatus?: FlightOperationalStatus;
  bookingStatus?: FlightBookingStatus;
  divertedTo?: string;
  actualDepartureDate?: string;
  actualArrivalDate?: string;
  actualDepartureUtc?: string;
  actualArrivalUtc?: string;
  estimatedDepartureDate?: string;
  estimatedDepartureTime?: string;
  estimatedDepartureUtc?: string;
  estimatedArrivalDate?: string;
  estimatedArrivalTime?: string;
  estimatedArrivalUtc?: string;
  scheduledDepartureUtc?: string;
  scheduledArrivalUtc?: string;
  departureTimezone?: string;
  arrivalTimezone?: string;
  arrivalBaggage?: string;
  operatingCarrier?: string;
  operatingCarrierCode?: string;
  operatingFlightNumber?: string;
  marketingCarrierCode?: string;
  marketingFlightNumber?: string;
  flightInstanceId?: string;
  providerIds?: Record<string, string>;
  completionBasis?: FlightCompletionBasis;
  statusObservedAt?: string;
  statusFreshness?: FlightStatusFreshness;
  fieldProvenance?: Record<string, FlightFieldProvenance>;
  airborneMinutes?: number;
  actualBlockMinutes?: number;
  userConfirmedFlown?: boolean;
  originalCurrency?: string;
  fxRateDate?: string;
  fareScope?: 'segment' | 'journey' | 'booking' | 'per_passenger';
  ticketCostGroupId?: string;
  refundAmount?: number;
  taxesFees?: number;
  bookingGroupId?: string;
  rejectedJourneyPairs?: string[];

  // Flights 2.1 Additive Telemetry, Planned Path, Detailed OOOI & Aircraft Reference
  trackTelemetry?: Array<{
    lat: number;
    lng: number;
    timestampMs?: number;
    altitudeM?: number | null;
    speedKmh?: number | null;
    headingDeg?: number | null;
    source?: string;
    /** Starts a separate observed segment after a gap. */
    segmentStart?: boolean;
  }>;
  plannedRoutePath?: [number, number][];
  scheduledTakeoffTime?: string;
  actualTakeoffTime?: string;
  scheduledLandingTime?: string;
  actualLandingTime?: string;
  taxiOutMinutes?: number;
  taxiInMinutes?: number;
  aircraftReferenceDate?: string;

  // Flights 2.0 Personal Logbook & Attachment Metadata (UX-06)
  tags?: string[];
  favorite?: boolean;
  rating?: number;
  airlineRating?: number;
  aircraftRating?: number;
  diaryNote?: string;
  attachments?: Array<{ id: string; name: string; mime?: string; url?: string; addedAt: string }>;
}

export type FlightFieldConfidence =
  | 'verified_observed'
  | 'provider_reported'
  | 'inferred'
  | 'calculated'
  | 'user_confirmed'
  | 'user_entered'
  | 'legacy_unverified'
  | 'unknown';

export interface FlightFieldProvenance {
  source: string;
  providerRecordId?: string;
  observedAt?: string;
  fetchedAt?: string;
  eventTimestamp?: string;
  eventKind?: 'gate_out' | 'wheels_off' | 'wheels_on' | 'gate_in' | 'schedule' | 'estimate' | 'manual';
  confidence: FlightFieldConfidence;
  locked?: boolean;
  conflict?: { value: unknown; source: string; observedAt?: string };
}

export type FlightOperationalStatus =
  | 'scheduled'
  | 'boarding'
  | 'delayed'
  | 'departed'
  | 'en_route'
  | 'landed'
  | 'arrived'
  | 'diverted'
  | 'returned'
  | 'cancelled'
  | 'unknown';

export type FlightBookingStatus = 'planned' | 'booked' | 'cancelled' | 'refunded' | 'missed' | 'rebooked';
export type FlightCompletionBasis = 'verified' | 'estimated' | 'inferred' | 'user_confirmed' | 'unknown';
export type FlightStatusFreshness = 'live' | 'recent' | 'stale' | 'offline' | 'manual';

export interface Accommodation {
    /** A shared place (WG-03, /api/places). The item's own name and coordinates stay as the readable snapshot. */
    placeId?: string;
  id: string;
  name: string;
  address: string;
  type: 'Hotel' | 'Airbnb' | 'Resort' | 'Villa' | 'Apartment' | 'Hostel' | 'Campground' | 'Friends/Family';
  checkInDate: string;
  checkInTime: string;
  checkOutDate: string;
  checkOutTime: string;
  confirmationCode?: string;
  notes?: string;
  website?: string;
  cost?: number;
  /** Which trip travellers stay here. Absent means everyone travelling on the trip. */
  participants?: string[];
  /** Who paid for this stay (account user id or trip companion id). */
  paidBy?: string;
  /** Exclude this stay's cost from personal cost analytics. */
  excludeFromAnalytics?: boolean;
  logoUrl?: string; // URL to brand logo
  coordinates?: GeoCoordinates;
  /** Planning metadata (where it was imported from). */
  plan?: ItemPlan;
}

export type ActivityType = 
  | 'Activity' 
  | 'Reservation' 
  | 'Dining' 
  | 'Tour' 
  | 'Sightseeing' 
  | 'Museum' 
  | 'Outdoor' 
  | 'Entertainment' 
  | 'Shopping' 
  | 'Wellness' 
  | 'Nightlife'
  | string;

export interface Activity {
    /** A shared place (WG-03, /api/places). The item's own name and coordinates stay as the readable snapshot. */
    placeId?: string;
  id: string;
  date: string;
  time: string;
  title: string;
  cost?: number;
  /** Which trip travellers join this activity. Absent means everyone travelling on the trip. */
  participants?: string[];
  /** Who paid for this activity (account user id or trip companion id). */
  paidBy?: string;
  /** Exclude this activity's cost from personal cost analytics. */
  excludeFromAnalytics?: boolean;
  location?: string;
  description?: string;
  type?: ActivityType;
  coordinates?: GeoCoordinates;
  /** Planning metadata: priority (optional, alternative…), booking status, an unscheduled time, hidden gem. */
  plan?: ItemPlan;
}

export interface LocationEntry {
    /** A shared place (WG-03, /api/places). The item's own name and coordinates stay as the readable snapshot. */
    placeId?: string;
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    description?: string;
    coordinates?: GeoCoordinates;
    /** Planning metadata (the external id of an imported destination). */
    plan?: ItemPlan;
}

/* ---------------------------------------------------------------- planning metadata (docs/TRIP_INTERCHANGE.md) */

/** How much an item matters to the plan. Absent means planned. */
export type PlanPriority = 'planned' | 'recommended' | 'optional' | 'alternative';
/** Whether an item is booked. Absent means it was entered as a booking (the meaning before planning metadata existed). */
export type PlanBookingStatus = 'unbooked' | 'candidate' | 'booked' | 'paid';

/**
 * Planning metadata on a leg, stay, activity or stop. Every field is optional, so records without it read as before.
 * Written by the trip importer (utils/tripInterchange.ts) and read by the trip panels to show what isn't confirmed.
 */
export interface ItemPlan {
  /** The item's id in an interchange file, so importing the same file again updates it instead of adding a copy. */
  externalId?: string;
  priority?: PlanPriority;
  bookingStatus?: PlanBookingStatus;
  /** `unscheduled`: no time chosen (the item's time is empty). `tentative`: a suggested time. */
  timeStatus?: 'unscheduled' | 'tentative' | 'fixed';
  /** A transport mode as the file wrote it ("Shinkansen", "Train/Bus") when it maps to a broader native mode. */
  modeLabel?: string;
  hiddenGem?: boolean;
  /** A price the plan expects, kept apart from `cost` (which counts as booked spending) until it is booked. */
  estimatedCost?: number;
  /** Position within its day in the file. */
  order?: number;
  /** A fingerprint of the values as last imported: a re-import only updates fields nobody changed since. */
  importHash?: string;
  /** Stop only: the area to stay in and the country (ISO code). */
  area?: string;
  countryCode?: string;
  /** The member fixed this item: automated changes (a date shift, a replan) never move it (C-03). */
  locked?: boolean;
}

/** A day's heading in a plan: what the day is about. */
export interface DayPlan {
  date: string;
  externalId?: string;
  title?: string;
  summary?: string;
  notes?: string[];
  /** The stop (LocationEntry plan.externalId) the day belongs to; absent for travel days. */
  destinationId?: string;
  scheduleStatus?: string;
}

/** A hotel being considered for a stay. A candidate is never a booking; booking one adds an Accommodation. */
export interface HotelCandidate {
  externalId?: string;
  name: string;
  rank?: number;
  status: 'candidate' | 'booked' | 'rejected';
  /** The Accommodation created when it was booked. */
  accommodationId?: string;
}

/** Where the trip will sleep for a run of nights, before (or after) it is booked. */
export interface StayPlan {
  externalId?: string;
  destinationId?: string;
  checkIn: string;
  checkOut: string;
  nights?: number;
  status: 'unbooked' | 'booked';
  area?: string;
  targetPerNight?: number;
  requirements?: string[];
  notes?: string;
  candidates: HotelCandidate[];
}

export interface DayTripPlan {
  externalId?: string;
  date: string;
  origin?: string;
  destination: string;
  hours?: string;
  priority?: string;
  notes?: string;
}

export interface HiddenGemPlan {
  externalId?: string;
  name: string;
  destinationId?: string;
  date?: string;
  /** planned, optional or alternative, as the file wrote it. */
  status?: string;
  notes?: string;
}

/** The planned budget: an estimate by category, never spending (that is `Trip.expenses`). */
export interface BudgetPlan {
  currency: string;
  target?: number;
  categories?: Record<string, number>;
  note?: string;
}

export interface TripPlanTraveller { label: string; type: string; age?: string }

/** A trip's plan beyond its bookings: day headings, stay shortlists, day trips, hidden gems and the budget estimate. */
export interface TripPlan {
  /** Where it came from: the file's format, version and trip id, and when it was imported. */
  source?: { format: string; schemaVersion: string; externalId?: string; importedAt?: string };
  origin?: string;
  travellers?: TripPlanTraveller[];
  days?: DayPlan[];
  stays?: StayPlan[];
  dayTrips?: DayTripPlan[];
  hiddenGems?: HiddenGemPlan[];
  budget?: BudgetPlan;
  importNotes?: Record<string, string>;
  /** Fields of the file nothing in WanderGrid reads, kept so an export gives them back. */
  extra?: Record<string, unknown>;
  /** Changes applied from a proposal (C-04), newest last, at most 10: the trip's change history and what undo reads. */
  history?: ChangeRecord[];
}

/** One step into a record: a field name, a list position, or the list item with that id. */
export type ChangePathStep = string | number | { id: string };

/** One field changed by a proposal (C-04). `before`/`after` are the exact values; undefined means the field is absent. */
export interface ProposalOperation {
  record: 'trip' | 'leave';
  recordId: string;
  path: ChangePathStep[];
  before?: unknown;
  after?: unknown;
  /** What it is, in words ("Flight SA1", "Leave"), for previews and history. */
  label: string;
}

/** An applied proposal as the trip keeps it (audit history and undo). */
export interface ChangeRecord {
  id: string;
  source: 'shift' | string;
  summary: string;
  appliedAt: string;
  /** Who applied it (user id), when known. */
  by?: string;
  operations: ProposalOperation[];
  undoneAt?: string;
}

export interface PackingItem {
    id: string;
    text: string;
    category: string;
    isChecked: boolean;
}

/** How an expense is shared: equally among some travellers, or by amounts (in the expense's own currency). */
export interface ExpenseSplit {
  mode: 'equal' | 'custom';
  /** The travellers who share it (user ids). */
  among: string[];
  /** Custom mode: each person's share, in the expense's own currency. */
  shares?: Record<string, number>;
}

/** Spending logged on a trip, in the currency it was paid in, with the rate that turned it into the trip's ledger currency. */
export interface Expense {
  id: string;
  date: string;
  title: string;
  category: 'Food' | 'Transport' | 'Stay' | 'Activities' | 'Shopping' | 'Other';
  amount: number;
  currency: string;
  /** Ledger currency per one unit of `currency`, as of `date`. */
  rate: number;
  /** The traveller who paid (account user id or trip companion id). */
  paidBy: string;
  split: ExpenseSplit;
  /** Exclude this expense from personal cost analytics. */
  excludeFromAnalytics?: boolean;
  note?: string;
}

export type TripClassification = 'Personal' | 'Business' | 'Family' | 'Bleisure' | 'Other';
export type CompanionRole = 'Partner' | 'Family' | 'Friend' | 'Employer' | 'Colleague' | 'Other';

/** A person or payer without a WanderGrid account, attached to a trip for planning, Paid by, and cost analytics. */
export interface TripCompanion {
  id: string;
  name: string;
  role: CompanionRole;
  /** Non-travelling payer (such as an Employer): selectable in Paid by, omitted from traveller headcounts and passenger lists. */
  isPayerOnly?: boolean;
  /** Costs paid by this companion default to excluded from personal cost analytics. */
  excludeFromAnalytics?: boolean;
}

export interface Trip {
  /** Identifies a committed flight move when its acknowledgement is lost. */
  flightAdoptionId?: string;
  id: string;
  name: string;
  archived?: boolean; // Hidden from planning boards until restored (Archive is not Delete)
  version?: number; // Server-managed edit counter for conflict detection
  originalName?: string;
  subtitle?: string;
  description?: string;
  notes?: string;
  location: string;
  startDate: string;
  endDate: string;
  status: 'Planning' | 'Upcoming' | 'Past' | 'Cancelled';
  /** What was decided before the trip happened. `status` loses this once a trip is Past, so it is kept here. */
  intent?: 'planned' | 'confirmed' | 'cancelled';
  /** Trip classification (Personal, Business, Family, Bleisure, Other). Defaults to Personal when unset. */
  classification?: TripClassification;
  /** When true, booked costs on this trip default to excluded from personal cost analytics unless overridden on an item. */
  excludeCostsFromAnalytics?: boolean;
  participants: string[];
  /** Non-account members and external payers (family, partner, friend, employer) on this trip. */
  companions?: TripCompanion[];
  icon?: string;
  /** New pages: the name of a Hugeicons free icon (e.g. 'Airplane01Icon') chosen for this trip. Kept apart from `icon`, which older pages render as an emoji. */
  hugeicon?: string;
  /** The drawing of the chosen icon, saved with the trip so showing it never has to load the 6 MB icon set (audit F-09). */
  hugeiconData?: readonly (readonly [string, Record<string, string | number>])[];
  privacy?: 'Private' | 'Public' | 'Shared'; // 'Shared' is accepted by the server for old data; nothing sets it and it reads as Private
  /** What the trip is meant to cost, in the workspace currency (New trip page). */
  targetBudget?: number;
  
  // Legacy: leave stored on trips before leave Phase 1. Migration 0004 (and restores) move it into `LeaveEntry` records;
  // nothing writes these any more and only the conversion (utils/leaveEntry.ts, backend_files/leaveEntries.js) reads them.
  entitlementId?: string;
  durationMode?: 'all_full' | 'all_am' | 'all_pm' | 'single_am' | 'single_pm' | 'custom';
  startPortion?: 'full' | 'pm'; // for custom mode
  endPortion?: 'full' | 'am'; // for custom mode
  
  // Advanced Allocation (Multi-Category / Cross-Year)
  allocations?: TripAllocation[];
  excludedDates?: string[]; // specific dates to NOT count (e.g. working during vacay)

  // Logistics
  transports?: Transport[];
  accommodations?: Accommodation[];
  activities?: Activity[];
  locations?: LocationEntry[]; // Visual route planner entries
  packingList?: PackingItem[]; // Smart Gear List
  /** Spending logged on the trip (the ledger behind "who owes whom"), and the currency it is totalled in. */
  expenses?: Expense[];
  ledgerCurrency?: string;
  /** The plan beyond bookings (imported itineraries): day headings, stay shortlists, day trips, hidden gems, budget estimate. */
  plan?: TripPlan;

  // Map Data
  coordinates?: GeoCoordinates;

  /**
   * What this record is (D-04): a planned `trip`, calendar `timeoff`, or a flight `bundle` with no planner trip.
   * Read it through `tripKind()` (utils/tripKind.ts), which also understands records saved before it existed.
   */
  kind?: TripKind;
  /** Set by the server when the trip is created. Only the creator or an admin may change who is on it or its privacy. */
  createdBy?: string;
  /** Legacy flags, still written next to `kind` so older readers and the calendar feed keep working. */
  isBundleOnly?: boolean;
  hideInPlanner?: boolean;
}

export type TripKind = 'trip' | 'timeoff' | 'bundle';

/**
 * Where a leave entry stands. `draft` is an idea, `planned` is booked in your own plans, `requested` waits for an
 * answer, `approved` is confirmed; `rejected` and `cancelled` are kept for the record. Planned, requested and approved
 * leave counts against the balance (requested as pending); the others never do. Whether it is taken follows from the date.
 */
export type LeaveState = 'draft' | 'planned' | 'requested' | 'approved' | 'rejected' | 'cancelled';

/** The day-by-day shape shared by leave entries (and, before leave Phase 1, trips that carried leave). */
export interface LeaveSpan {
  startDate: string;
  endDate?: string;
  durationMode?: 'all_full' | 'all_am' | 'all_pm' | 'single_am' | 'single_pm' | 'custom';
  startPortion?: 'full' | 'pm';
  endPortion?: 'full' | 'am';
  excludedDates?: string[];
}

/**
 * Time off for one member (leave Phase 1): its own record in the `leave` collection, optionally linked to a trip.
 * The days it costs are counted by utils/calendarModel.ts against the member's working week and public holidays.
 */
export interface LeaveEntry extends LeaveSpan {
  id: string;
  memberId: string;
  /** A label ("Ski week"); time off with no label shows its leave type. */
  name?: string;
  endDate: string;
  /** One leave type, or `allocations` to split the days across types and years. */
  entitlementId?: string;
  allocations?: TripAllocation[];
  state: LeaveState;
  /** Approved was inferred during conversion from an older trip, without employer evidence. */
  approvalSource?: 'legacy-trip';
  /** The trip this leave is for, when there is one. Travel dates and leave dates may differ. */
  tripId?: string;
  note?: string;
  createdBy?: string;
  version?: number;
  updatedAt?: string;
}

export interface PublicHoliday {
  id: string;
  name: string;
  date: string;
  countryCode: string;
  isIncluded: boolean; // Toggle to include in calculation
  isWeekend?: boolean; // Helper from API
  configId?: string; // Link to SavedConfig
  /** Only a region's holiday (the calendar's `region`), not the whole country's. */
  regional?: boolean;
  /** Added by hand, not by the holiday service (kept when the calendar is refreshed). */
  custom?: boolean;
}

export interface SavedConfig {
    id: string; // countryCode-Year, or countryCode-REGION-Year for a region (e.g. DE-BY-2026)
    countryCode: string;
    countryName: string;
    /** An ISO 3166-2 region (e.g. "DE-BY") whose own holidays the calendar adds to the country's. */
    region?: string;
    regionName?: string;
    year: number;
    holidays: PublicHoliday[];
    updatedAt: string;
    provider?: { source: string; coverage: 'reported' | 'partial'; stale: boolean };
}

export interface CustomEvent {
  id: string;
  name: string;
  date: string;
  isWorkingDay: boolean; // Does this count as a working day? (e.g., Company Offsite vs Work Saturday)
}

export interface EntitlementRule {
    accrualPeriod: 'monthly' | 'yearly' | 'lump_sum';
    accrualAmount: number;
    carryOver: boolean;
    carryOverLimit?: number;
    carryOverExpiry?: number; // months
}

export type AccrualPeriod = 'monthly' | 'yearly' | 'lump_sum';
export type CarryOverExpiryType = 'none' | 'months' | 'fixed_date';

export interface EntitlementType {
  id: string;
  name: string;
  /** The month (1–12) its leave year starts; January when unset. A June start makes "2026" run June 2026 – May 2027. */
  yearStartMonth?: number;
  category: 'Annual' | 'Sick' | 'Unpaid' | 'Lieu' | 'Seniority' | 'Custom';
  color: 'blue' | 'green' | 'amber' | 'gray' | 'purple' | 'red' | 'indigo' | 'pink' | 'teal' | 'cyan';
  isUnlimited?: boolean; // New: If true, balance check is skipped
  
  // Default Policy Configuration
  accrual: {
    period: AccrualPeriod;
    amount: number;
  };
  carryOver: {
    enabled: boolean;
    maxDays: number;
    targetEntitlementId?: string; // "Existing category" or "Self"
    expiryType: CarryOverExpiryType;
    expiryValue?: number | string; // e.g., 3 (months) or "06-30" (fixed date)
  };
}

export interface Carrier {
  id: string;
  name: string;
  code: string; // Used as the "provider" (e.g., "delta", "DL")
  domain: string; // Brandfetch domain (e.g., "delta.com")
}

/** Settings the server holds as secrets and reports only as configured or not. */
export type ServerHeldKey = 'aviationStackApiKey' | 'aeroDataBoxApiKey' | 'openAipApiKey' | 'stravaClientSecret' | 'tripadvisorApiKey' | 'googlePlacesApiKey' | 'geoapifyApiKey' | 'ticketmasterApiKey' | 'geminiApiKey';

export interface WorkspaceSettings {
    /** Optional modules turned off for the whole workspace (WG-01, D-20; ids from backend_files/platform/apiCore.mjs). */
    modules?: { disabled?: string[] };
    orgName: string;
    currency: string;
    dateFormat: string;
    autoSync: boolean; // Sync with Google Calendar?
    theme: 'light' | 'dark' | 'auto';
    workingDays: number[]; // 0=Sun, 1=Mon...
    aviationStackApiKey?: string;
    aeroDataBoxApiKey?: string;
    aeroDataBoxEndpoint?: 'rapidapi' | 'direct';
    openAipApiKey?: string;
    brandfetchApiKey?: string;
    /** Public Mapbox token (pk.) for the 3D city map on Hike, Bike, Run; readable by members, like the Brandfetch id. */
    mapboxAccessToken?: string;
    /** The workspace's Strava app (strava.com/settings/api) for the Hike, Bike, Run sync. The id is readable; the secret is held by the server. */
    stravaClientId?: string;
    stravaClientSecret?: string;
    /** Trip Studio live place details (phase 4): server-held keys, returned only as a mask. */
    tripadvisorApiKey?: string;
    googlePlacesApiKey?: string;
    /** Trip Studio Tier-2 optional enrichers & grounded AI (phase 5): server-held keys, returned only as a mask. */
    geoapifyApiKey?: string;
    ticketmasterApiKey?: string;
    geminiApiKey?: string;
    masterPackingList?: PackingItem[]; // Global packing list template
    carriers?: Carrier[]; // Manageable custom carriers list
    defaultTravelClass?: 'Economy' | 'Premium Economy' | 'Business' | 'First';
    defaultStartingAirport?: string;
    defaultLandTransportMethod?: 'Train' | 'Bus' | 'Car Rental' | 'Personal Car';
    defaultBasemapLight?: 'liberty' | 'bright' | 'positron' | 'satellite' | 'snow' | 'vibrant' | 'ocean';
    defaultBasemapDark?: 'citylights' | 'ocean' | 'satellite' | 'onyx';
    allowSelfRegistration?: boolean; // Public "Sign Up" after the first admin exists (default off; ALLOW_SIGNUP=true on the server flips the default)
    savedCompanions?: TripCompanion[]; // Workspace-wide people/payers without accounts (family, partner, friend, employer)
    configuredKeys?: Partial<Record<ServerHeldKey, boolean>>; // Read-only, from the server
    /** Read-only, from the server: where each key comes from (saved in the workspace, or the host's environment). */
    keySources?: Partial<Record<ServerHeldKey, 'workspace' | 'env' | 'none'>>;
}

/** A member's Strava connection (GET /api/strava/status, backend_files/strava.js). Tokens never reach the browser. */
export interface StravaStatus {
    /** The workspace has a Strava app (client id and secret). */
    available: boolean;
    connected: boolean;
    /** Strava refused the stored access (revoked on strava.com): connect again. */
    revoked: boolean;
    athleteName: string | null;
    /** YYYY-MM-DD: activities from this day on are synced. */
    syncFrom: string | null;
    lastSyncAt: string | null;
    lastResult: { added: number; alreadyThere: number; /** Merged into an activity from another source (D-12). */ matched?: number; at: string } | null;
    lastError: string | null;
    syncing: boolean;
    /** A backfill paused for Strava's rate limit and carries on by itself. */
    pendingMore: boolean;
    /** New activities arrive by Strava's webhook; else every `pollMinutes`. */
    realtime: boolean;
    pollMinutes: number;
}

/** The workspace's Strava app as admins see it (GET /api/strava/app). */
export interface StravaAppInfo {
    configured: boolean;
    /** What to enter as "Authorization Callback Domain" on strava.com/settings/api. */
    callbackDomain: string;
    webhookUrl: string;
    realtime: boolean;
    subscribedUrl: string | null;
    pollMinutes: number;
}

/** Where a sport activity came from: a Strava bulk export, the Strava API, a single FIT/GPX/TCX file, an Apple Health export, or typed in. */
export type SportActivitySource = 'export' | 'strava' | 'file' | 'apple' | 'manual';

/**
 * Hike, Bike, Run (D-09): one recorded activity. Personal: only the owner reads it unless `shared` is true, and only
 * the owner changes it. The server sets `ownerId` and `version`.
 */
export interface SportActivity {
  id: string;
  ownerId?: string;
  /** Sport as the source names it, e.g. Run, Ride, Hike, Walk, Swim. */
  sport: string;
  name?: string;
  /** ISO date-time with a zone (e.g. 2026-05-02T07:30:00Z). */
  startTime: string;
  /** IANA zone where it happened, for showing local times. */
  timezone?: string;
  source?: SportActivitySource;
  /** The source's own id, so a re-import updates instead of duplicating. */
  externalId?: string;
  distanceM?: number;
  movingTimeS?: number;
  elapsedTimeS?: number;
  elevationGainM?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  calories?: number;
  /** Google encoded polyline (precision 5) of the route. */
  track?: string;
  /** [west, south, east, north] in degrees. */
  bbox?: [number, number, number, number];
  /** H3 cells the route passed through (exploration). */
  cells?: string[];
  /** What the recording held along the way, resampled for charts and splits (only from imported files). */
  streams?: ActivityStreams;
  /** The same workout as other sources recorded it (D-12): it is stored once, here, with their figures kept. */
  alsoFrom?: ActivitySourceCopy[];
  /** What this activity took from another source because it had none itself (a total, the route, the streams, a heart-rate line). */
  filledFrom?: Partial<Record<ActivityFillable, SportActivitySource>>;
  /** The trip this workout was part of, as the member linked it (WG-21, D-32). Kept through re-imports and merges. */
  trip?: ActivityTripLink;
  shared?: boolean;
  version?: number;
  updatedAt?: string;
}

/** A workout's link to a trip (WG-21, D-32): set only by the member; places are ones the route passed that they chose. */
export interface ActivityTripLink {
  tripId: string;
  /** YYYY-MM-DD, the trip day. */
  day: string;
  placeIds?: string[];
  linkedAt: string;
}

/** What a merged duplicate can fill in on an activity (D-12). */
export type ActivityFillable = 'distanceM' | 'movingTimeS' | 'elapsedTimeS' | 'elevationGainM' | 'avgHeartRate' | 'maxHeartRate' | 'calories' | 'track' | 'streams' | 'heartRateLine';

/** Hike, Bike, Run (D-12): another source's copy of a stored activity's workout, with its own figures. */
export interface ActivitySourceCopy {
  /** The id the activity would have had from that source (strava-123, apple-…), so a re-import knows it. */
  id: string;
  source: SportActivitySource;
  externalId?: string;
  name?: string;
  sport: string;
  startTime: string;
  distanceM?: number;
  movingTimeS?: number;
  elapsedTimeS?: number;
  elevationGainM?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  calories?: number;
  hasTrack?: boolean;
  hasStreams?: boolean;
  /** The watch or app that recorded it, when the source says ("Apple Watch"). */
  device?: string;
}

/**
 * Hike, Bike, Run: an activity's recording resampled to at most a thousand samples (`utils/activityStreams.ts`).
 * Every array has one value per sample; a channel the device did not record is left out, and a sample it missed is
 * null. Only imported FIT, GPX and TCX files have streams; the Strava API sync stores totals only.
 */
export interface ActivityStreams {
  v: 1;
  /** Distance from the start in metres. */
  d: number[];
  /** Seconds since the start (elapsed, pauses included). */
  t?: number[];
  /** Seconds of moving time since the start (pauses left out), for splits and pace. */
  m?: number[];
  /** Elevation in metres. */
  e?: (number | null)[];
  /** Heart rate in beats per minute. */
  hr?: (number | null)[];
  /** Cadence per minute. */
  cad?: (number | null)[];
  /** Power in watts. */
  pw?: (number | null)[];
  /** The samples' positions as a Google encoded polyline (precision 5), one point per sample. */
  p?: string;
}

/** List-view form of an activity (`?fields=summary`): no track, cells or streams. */
export type SportActivitySummary = Omit<SportActivity, 'track' | 'cells' | 'streams'> & { hasTrack: boolean; cellCount: number; /** True when the activity has streams (charts and splits). */ hasStreams?: boolean; /** Only with `?fields=cells`. */ cells?: string[] };

/** Map form of an activity (`?fields=map`): a summary with the route simplified to a few thousand characters. */
export type SportActivityMapItem = SportActivitySummary & { mapTrack?: string };

export type CountryResidenceStatus = 'lived_past' | 'lived_current' | 'visited' | 'layover' | 'wishlist';

export type AtlasDatePrecision = 'day' | 'month' | 'year' | 'unknown';
export type AtlasPlaceKind = 'country' | 'region' | 'city' | 'poi' | 'group';
export type AtlasVisitKind = 'visit' | 'residence' | 'overnight' | 'day_trip' | 'transit' | 'passed_through' | 'unconfirmed';
export type AtlasConfirmationState = 'confirmed' | 'candidate' | 'rejected';
export type AtlasEvidenceSourceKind =
  | 'manual'
  | 'trip'
  | 'stay'
  | 'activity'
  | 'flight_arrival'
  | 'flight_connection'
  | 'ground_transport'
  | 'import'
  | 'places_visit';
export type AtlasWishlistLifecycle = 'saved' | 'roadmap' | 'planned' | 'fulfilled' | 'archived';
export type AtlasCountingStandardId =
  | 'un_members'
  | 'un_plus_observers'
  | 'countries_territories'
  | 'constituent_nations'
  | 'custom_collection';
export type AtlasPrivacyScope = 'workspace' | 'private';

export interface AtlasEvidenceLink {
  id: string;
  sourceKind: AtlasEvidenceSourceKind;
  sourceId: string;
  tripId?: string;
  itemId?: string;
  label: string;
  date?: string;
  endDate?: string;
  precision?: AtlasDatePrecision;
  travelerIds?: string[];
  fingerprint: string;
  reason: string;
}

export interface AtlasVisitEvent {
  id: string;
  placeKey: string;
  canonicalPlaceId?: string;
  placeKind: AtlasPlaceKind;
  kind: AtlasVisitKind;
  confirmation: AtlasConfirmationState;
  precision: AtlasDatePrecision;
  startDate?: string;
  endDate?: string;
  timezone?: string;
  participants?: string[];
  evidence: AtlasEvidenceLink[];
  provenance: 'manual' | 'derived' | 'imported' | 'migrated';
  confidence?: 'high' | 'medium' | 'low';
  note?: string;
  rating?: number;
  tags?: string[];
  manualLock?: boolean;
  version?: number;
}

export interface AtlasResidenceInterval {
  id: string;
  placeKey: string;
  startDate?: string;
  endDate?: string;
  openEnded?: boolean;
  precision: AtlasDatePrecision;
  participants?: string[];
  note?: string;
}

export interface AtlasWishlistMeta {
  priority?: 'high' | 'medium' | 'low';
  targetYear?: number;
  targetWindow?: string;
  durationDays?: number;
  budgetAmount?: number;
  budgetCurrency?: string;
  intendedTravelers?: string[];
  linkedTripIds?: string[];
  linkedExperiences?: string[];
  lifecycle: AtlasWishlistLifecycle;
  notes?: string;
  revisitIntent?: boolean;
  createdAt?: string;
  fulfilledAt?: string;
}

export interface VisitedItem {
  id: string;
  /** Set by the server on create; a record without one is managed by an admin. */
  ownerId?: string;
  /** Optimistic concurrency token maintained by the backend store. */
  version?: number;
  updatedAt?: string;
  /** Member privacy scope (`private` isolates direct API reads & exports to ownerId). */
  privacy?: AtlasPrivacyScope;
  type: 'country' | 'city';
  entityKind?: AtlasPlaceKind;
  canonicalPlaceId?: string;
  code: string;
  name: string;
  countryCode?: string;
  countryName?: string;
  countryCodes?: string[];
  regionCode?: string;
  regionName?: string;
  lat?: number;
  lng?: number;
  visitDate?: string;
  visitPrecision?: AtlasDatePrecision;
  isManual?: boolean;
  manualLock?: boolean;
  notes?: string;
  isTransit?: boolean;
  residenceStatus?: CountryResidenceStatus;
  residenceStatuses?: CountryResidenceStatus[];
  /** Country the user explicitly cleared on the map: kept as a marker so trips don't re-mark it as visited. */
  excluded?: boolean;
  /** Additive Atlas 2.0 visit episodes, residence spells, wishlist metadata, & reconciliation suppressions. */
  visitEvents?: AtlasVisitEvent[];
  residenceIntervals?: AtlasResidenceInterval[];
  wishlistMeta?: AtlasWishlistMeta;
  rejectedEvidenceKeys?: string[];
  rejectionFingerprints?: Record<string, string>;
  tags?: string[];
  rating?: number;
  favorite?: boolean;
  aliases?: string[];
  redirectIds?: string[];
  atlasSchemaVersion?: number;
}

export const getResidenceStatuses = (item?: {
  residenceStatus?: CountryResidenceStatus;
  residenceStatuses?: CountryResidenceStatus[];
  isTransit?: boolean;
} | null): CountryResidenceStatus[] => {
  if (!item) return [];
  if (item.residenceStatuses && Array.isArray(item.residenceStatuses) && item.residenceStatuses.length > 0) {
    return item.residenceStatuses;
  }
  const result: CountryResidenceStatus[] = [];
  if (item.residenceStatus) {
    result.push(item.residenceStatus);
  }
  if (item.isTransit && !result.includes('layover')) {
    result.push('layover');
  }
  if (result.length === 0) {
    result.push('visited');
  }
  return result;
};

export const toggleCountryResidenceStatus = (
  currentStatuses: CountryResidenceStatus[],
  targetStatus: CountryResidenceStatus
): CountryResidenceStatus[] => {
  const isCurrentlySelected = currentStatuses.includes(targetStatus);
  if (isCurrentlySelected) {
    return currentStatuses.filter(s => s !== targetStatus);
  } else {
    // Wishlist can coexist with visited/lived states (return aspiration).
    // Layover (transit-only) still clears visited/lived states unless explicit history is kept in visitEvents.
    if (targetStatus === 'wishlist') {
      return [...currentStatuses, targetStatus];
    }
    if (targetStatus === 'layover') {
      const filtered = currentStatuses.filter(s => s !== 'visited' && s !== 'lived_past' && s !== 'lived_current');
      return [...filtered, targetStatus];
    }
    const filtered = currentStatuses.filter(s => s !== 'layover');
    return [...filtered, targetStatus];
  }
};

export type PredefinedMapMode = 'flights' | 'land_sea' | 'scratch' | 'analytics' | 'all' | 'none';

// --- Live Flight Tracking Types ---
export interface FlightStatusResponse {
    source?: 'adsbdb-route' | 'aviationstack' | 'aerodatabox' | 'mock' | 'ai_guessing' | string;
    flight_date?: string;
    flight_status?: 'scheduled' | 'active' | 'landed' | 'cancelled' | 'incident' | 'diverted' | 'route-verified' | string;
    departure: {
        airport: string;
        timezone?: string;
        iata: string;
        icao: string;
        terminal?: string;
        gate?: string;
        delay?: number;
        scheduled?: string;
        estimated?: string;
        actual?: string;
        estimated_runway?: string;
        actual_runway?: string;
    };
    arrival: {
        airport: string;
        timezone?: string;
        iata: string;
        icao: string;
        terminal?: string;
        gate?: string;
        baggage?: string;
        delay?: number;
        scheduled?: string;
        estimated?: string;
        actual?: string;
        estimated_runway?: string;
        actual_runway?: string;
    };
    airline: {
        name: string;
        iata: string;
        icao: string;
    };
    flight: {
        number: string;
        iata: string;
        icao: string;
        codeshared?: any;
    };
    aircraft?: {
       registration?: string;
       iata?: string;
       model?: string;
       country?: string;
    };

    live?: {
        updated: string;
        latitude: number;
        longitude: number;
        altitude: number;
        direction: number;
        speed_horizontal: number;
        speed_vertical: number;
        is_ground: boolean;
    };
}

export interface BackupSelectionOptions {
  flights?: boolean;
  roadTrips?: boolean;
  visited?: boolean;
  settings?: boolean;
  users?: boolean;
  calendar?: boolean;
}

export interface RestoreOptions {
  mode?: 'merge' | 'replace';
  selectedCategories?: {
    flights?: boolean;
    roadTrips?: boolean;
    visited?: boolean;
    settings?: boolean;
    users?: boolean;
    calendar?: boolean;
  };
  currentUserId?: string;
  currentUserEmail?: string;
  currentUser?: any;
}
