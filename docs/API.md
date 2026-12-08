# WanderGrid API

Personal API for scripts and other apps (WG-01, decision D-20). It is the same server the app uses, reached with a
personal token instead of a signed-in session, and limited to a documented set of routes.

## Tokens

- Make one in **Settings > API > New token**: a name, the scopes it needs, and how long it lasts (7, 30 or 90 days, or
  1 year; 90 by default). The secret (`wgt_` and 43 characters) is shown **once**. Only its SHA-256 hash is stored.
- A token acts as the member who made it, with their **current** role and record access: it can never do more than
  they can, and it follows role changes. Deleting the member deletes their tokens. Changing a password does not
  revoke tokens; revoke them in Settings > API (immediate, cannot be undone).
- At most 20 active tokens per member. Revoked and expired tokens stay listed for 30 days.
- Send it as `Authorization: Bearer wgt_...`. Tokens are never accepted in a URL and the server never logs them.
- Tokens are not in backups. A workspace wipe removes them.

## Scopes

| Scope | Opens |
|---|---|
| `trips:read` | `GET /trips` |
| `trips:write` | `POST /trips`, `PUT/DELETE /trips/{id}` |
| `flights:read` | `GET /flights` |
| `places:read` | `GET /places`, `/places/near`, `/places/{id}`, `POST /places/match`, `GET /discover`, `POST /discover/area`, `GET /saved-places`, `GET /collections`, `/collections/{id}/places` |
| `places:write` | `POST /places`, `PUT /places/{id}`, `POST /places/heritage`, saved places and collections `POST`/`PUT`/`DELETE` |
| `visits:read` | `GET /visits` |
| `visits:write` | `POST /visits`, `PUT/DELETE /visits/{id}` |
| `activities:read` | `GET /activities`, `/activities/{id}` |

`GET /auth/me` and `GET /openapi.json` need any valid token. Every other route (settings, members, backups, admin
tools, token management, bulk imports, merges) answers **403** to a token, whatever the member's role. Write scopes do
not include read. The single source of these rules is `backend_files/platform/apiCore.mjs` (`SCOPE_RULES`).

## Contract

- **Version:** the documented paths live under `/api/v1`. `/api/...` keeps working for the app. Responses under
  `/api/v1` carry `WanderGrid-API-Version: 1`. A change that could break a client gets a new prefix; records may gain
  fields at any time.
- **Description:** OpenAPI 3.1 at `GET /api/v1/openapi.json` (signed-in members and tokens only; **Settings > API >
  API description** downloads it). It is built from the scope rules, so it lists exactly what a token can call; the
  API tests call every documented operation and check status and body against it (`test/api/apiPlatform.test.js`).
  There is no interactive explorer on the server; load the file into one you trust.
- **Errors:** JSON `{ "error": "..." }`; a missing scope adds `"scope"`, a turned-off module adds `"module"`.
  401 = missing, unknown, revoked or expired token; 403 = no scope, not allowed, or module off; 404 = not found or not
  yours; 409 = stale `version`; 429 = rate limit (shared with the app).
- **Writes** are optimistic: send back the `version` you read. **Paging:** `limit`/`offset` where documented, applied
  after access checks.

## Modules

Admins can turn optional parts off for the workspace in **Settings > Features**: **Moves** (activities and Strava),
**Trip Studio** and **Map**. Trips, Flights, Calendar and leave, Atlas and places, and Settings cannot be turned off.

- While a module is off, the server refuses changes to its routes (403, for sessions and tokens alike), its page
  says it is off, and links to it elsewhere disappear. Reading stays allowed and nothing is deleted, so exports and
  backups keep its data and turning it back on restores everything. Strava polling pauses; webhook calls are
  acknowledged and dropped. Disconnecting Strava and taking down a map link stay possible.
- A module may name modules it requires; one cannot be turned off while an enabled module requires it (none of the
  current three depends on another). 3D city areas belong to no module because Moves and Map both use them.
- Members can also hide a module from their own menu (this browser only). That changes nothing for anyone else.
