# Snapora

Snapora is an event photo booth for participants to capture photos and videos on their own devices. Organizers manage events through the private API; participant media is pinned to Sia Storage and listed in the authenticated Admin Gallery.

The frontend is hosted on Vercel, the Express API can run on Render, event and media metadata live in Neon PostgreSQL, and media objects are stored on Sia Storage. Public access to the API requires HTTPS.

## Product purpose

Snapora gives event participants a direct camera flow opened from an event QR code, while giving organizers control over the event and its received media. It is an event capture tool, not a social network, public gallery, general photo editor, or arbitrary file-storage service.

### Participant flow

1. An organizer creates and opens an event.
2. The participant scans that event's QR code, which opens `/capture?event=<event-id>`.
3. Snapora checks the event with the organizer API before enabling capture.
4. The participant uses live preview and the device's native camera capture.
5. Captures are saved in the participant's browser IndexedDB first. A copy is then queued for upload to the organizer API.
6. The participant can review, download, or delete their local captures.

Participants do not sign in and cannot view other participants' captures. There is no public or shared participant gallery.

### Organizer flow

An administrator signs in with the one shared credential configured on the backend, then creates events, opens or closes them, generates event QR codes, and reviews real uploads in the private Gallery and Participants sections. The Express backend connects to Neon PostgreSQL for event metadata and to Sia Storage for media objects.

## Product principles

- Keep participant media private and event-scoped.
- Save captures locally before attempting network upload.
- Do not imply that an upload, authentication, or server action succeeded unless it did.
- Do not collect participant accounts or personal identity. Participant IDs are anonymous browser-session identifiers.
- Keep event QR codes tied to a real event ID and reject uploads for closed events.
- Keep the camera experience focused on capture, review, download, and deletion.

## Brand identity and interface

Snapora uses the MACE 2027 palette as its visual identity. The colors are brand guidance, not a requirement to use every color on every screen.

| Color | Hex | Meaning |
| --- | --- | --- |
| Deep Purple | `#563A7A` | Ambition, creativity, academic identity |
| Campus Green | `#2F7D5B` | Growth, community, development |
| Sky Blue | `#56B4D3` | Openness, curiosity, exploration |
| Monster Lime | `#B9D94A` | Energy, courage, enthusiasm |
| Warm Cream | `#F7F0E3` | Warmth, comfort, balance |
| Charcoal | `#292631` | Professionalism and clarity |

The interface uses the official transparent MACE mark at `public/img/Logo Mace - biru ungu - no bg.png`, preserving its proportions. The participant site uses the official React Bits Heatwave component as a low-opacity background treatment; it is decorative, does not cover controls, and respects reduced-motion preferences.

## Implemented functionality

### Frontend

- React and Vite application with participant and private admin routes.
- Responsive homepage and event camera experience using the MACE 2027 palette.
- Live preview through `getUserMedia()` and separate native device-camera file inputs for photo and video capture.
- Explicit camera preview activation. The site does not request camera permission automatically on page load.
- Photo ratios 9:16, 3:4, and 1:1. Photos are cropped to the selected ratio without stretching.
- Per-participant browser limits of 10 photos and 3 videos.
- IndexedDB storage, local preview, download, selection, and deletion.
- Event validation before capture and repeat validation while the page is open.
- Automatic upload queue with retries. Local captures are retained after upload.
- Admin sign-in, dashboard, event management, QR codes, Gallery, Participants, and Settings, backed by the organizer API.
- Admin API bearer tokens are held in memory and expire after eight hours. Reloading the page requires signing in again.

### Backend

- Node.js and Express API, bound to `0.0.0.0` and the configured `PORT` for Render compatibility.
- One shared administrator username and password from backend environment variables. There is no registration or multi-user account system.
- In-memory admin sessions, login rate limiting, protected admin routes, CORS origin allowlist, and optional HTTPS enforcement.
- Event CRUD and open/close state persisted in Neon PostgreSQL through a `pg` connection pool.
- Public event validation and QR destinations that resolve to the matching event.
- Photo and video uploads validated for event status, participant ID, media kind, MIME type, file signature, size, and per-event/session quotas.
- Upload size caps of 20 MiB per photo and 100 MiB per video.
- Photo and video uploads stream from temporary disk staging to Sia Storage and are pinned before a success response. PostgreSQL metadata stores each Sia object ID.
- Authenticated Gallery previews and downloads stream Sia object data, including byte-range responses used by video playback. Deletion removes the object from the indexer and prunes slabs no longer referenced by any object.
- Authenticated APIs for event dashboard totals, private media gallery, downloads, deletion, and anonymous participant summaries.

Events start closed. The API rejects uploads after an event is closed, even if a participant still has its QR page open.
Failed uploads do not create media metadata. If saving metadata fails after a successful pin, the backend attempts to delete the new object and prune unused slabs. It does not silently fall back to local media storage when Sia is unavailable.

## Technology and architecture

- Frontend: React, Vite, JavaScript, React Router, CSS.
- Local participant storage: IndexedDB.
- Organizer API: Node.js, Express, `pg` connection pool, Neon PostgreSQL, and `@siafoundation/sia-storage`.
- Media objects: pinned on Sia Storage; event and media metadata are stored in Neon PostgreSQL.
- QR generation: `qrcode`.
- Participant-site visual effect: React Bits Heatwave.
- Tests: Node's built-in test runner and Playwright with desktop and mobile Chromium projects.

```text
src/
  app/providers/             Admin session provider
  components/                Shared layout and effects
  features/home/             Homepage
  features/camera/           Event validation and capture flow
  features/admin/            Login, navigation, and admin pages
  hooks/                     Camera lifecycle
  services/                  API, IndexedDB, crop, upload queue
  styles/                    Global, participant, and admin CSS
server/
  src/                           API, authentication, Sia adapter, PostgreSQL-backed metadata
  test/                          API tests, adapter tests, browser harnesses
  .env.example                   Backend configuration template
tests/                       Desktop and mobile Playwright integration tests
```

## Requirements

- Node.js 20.19+ or 22.12+ (required by the installed Vite version).
- npm.
- A modern browser with IndexedDB and camera support for participant capture.
- For public event use, a frontend HTTPS deployment and an HTTPS backend deployment.

## Local setup

Install dependencies and configure the backend:

```powershell
npm install
Copy-Item server\.env.example server\.env
```

Set `DATABASE_URL` in `server\.env` to the Neon PostgreSQL connection string. Use the pooled connection string and require TLS as specified in Neon Console. Keep this value only in the backend environment; do not put it in Vite variables or commit it.

Edit `server\.env` before starting the API:

- Set a unique `ADMIN_USERNAME`.
- Set a strong `ADMIN_PASSWORD` of at least 12 characters. Do not commit this file.
- Set `FRONTEND_ORIGINS` to the exact browser origins that will use the API, separated by commas and without URL paths.
- Set `SIA_APP_ID` and `SIA_APP_KEY` from the Sia Storage application credentials. Each must be 32 bytes encoded as 64 hexadecimal characters. Keep the key only in `server/.env`, never in Vite environment variables or frontend source.
- Set `DATABASE_URL` to the Neon PostgreSQL connection string. The backend creates its tables and indexes on startup.
- `SIA_INDEXER_URL` defaults to `https://sia.storage`. Use another HTTPS URL only if that is the indexer configured for your Sia account.
- `SIA_SERVICE_URL` identifies Snapora to the indexer and defaults to the deployed frontend URL.
- Keep `REQUIRE_HTTPS=false` for local development. Set it to `true` for public hosting.
- Set `TRUST_PROXY` only to a verified trusted proxy setting or hop count for the hosting provider.
- `STORAGE_DIR` defaults to `server/storage`. Use an absolute path or a path relative to the server directory to choose another location.

For local frontend development, create the root environment file and point it at the local API:

```powershell
Copy-Item .env.example .env
```

The default `.env.example` values are for local development. Then start the API and frontend in separate terminals:

```powershell
npm run dev:server
```

```powershell
npm run dev
```

Open `http://localhost:5173`. Use the subtle staff sign-in link in the footer to open the private Admin login; credentials are the values configured in `server/.env`. The camera route requires a valid event URL. Create an event in Admin, open it, then use its QR page or participant destination.

## Public frontend and Render API setup

For the hosted setup, deploy the Express API to Render (configured in `render.yaml`) and the Vite SPA to Vercel (configured with SPA rewrites in `vercel.json`):

1. Set the Render build command to `npm ci --omit=dev` and start command to `npm run start:server`. The server binds to `0.0.0.0` and uses Render's `PORT`.
2. Configure `TRUST_PROXY=1`, `REQUIRE_HTTPS=true`, and `FRONTEND_ORIGINS=https://snapora-mu.vercel.app` (or your exact deployed frontend origin(s)) on Render.
3. Configure `DATABASE_URL`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`, `SIA_APP_ID`, and `SIA_APP_KEY` in the Render service environment. Do not commit secrets or copy them into frontend environment variables.
4. Set Vercel's `VITE_API_BASE_URL` to the Render service's HTTPS URL and `VITE_PUBLIC_APP_URL` to `https://snapora-mu.vercel.app` (the deployed frontend origin). `vercel.json` rewrites `/capture` and admin routes to `/index.html` while keeping static assets intact. Rebuild the frontend after changing Vite variables.

For local development, set `DATABASE_URL` in `server/.env` and use `http://localhost:3001` as the frontend API base. The API URL is configurable, never hardcoded in application code. Vite variables are included in the frontend build, so `VITE_API_BASE_URL` must contain only a public API origin, not credentials or secrets.

## Event and QR instructions

1. Use the footer's staff sign-in link.
2. Create an event with its name and date. It starts closed.
3. Open the event from the Events section.
4. Open QR Codes, select the event, and download the QR or share the displayed participant destination.
5. Scan the QR on a phone. Confirm the event name and open status appear before capture.
6. Captures save to the participant browser first, then upload when the API is reachable. The participant's local copy remains available.
7. Review uploaded media in Gallery or review anonymous session totals in Participants.
8. Close the event when capture should stop. The API rejects new uploads for closed events.

## Data, privacy, and backups

- Participant captures are first stored in that participant's browser IndexedDB. Clearing site data, private browsing cleanup, or browser storage eviction may remove the local copy. Participants should download anything they need to keep.
- Server-side media is stored as pinned Sia objects. The Neon PostgreSQL `media` table maps each capture to its Sia object ID.
- Event and media metadata are stored in Neon PostgreSQL. Back up the database using Neon backups or `pg_dump`; also back up `server/.env` securely, which contains database, Sia, and shared admin credentials. Protect these backups and restrict access. Sia object data itself is stored by Sia, not in the database backup.
- On the first startup, the API imports `STORAGE_DIR/events.json` and `STORAGE_DIR/media.json` in one PostgreSQL transaction only if both metadata tables are empty. A migration marker makes this a one-time operation, including when all database rows are later deleted. If either table already has data, JSON import is skipped. The legacy JSON files are left untouched as migration source files.
- The private Gallery is protected by backend authentication. The shared admin credential is not per-user identity or role management.
- Admin tokens exist only in backend memory and the current frontend page memory. Restarting the backend invalidates sessions; refreshing the frontend signs the admin out.
- A participant ID identifies a local browser session, not a named person. The Participants page must not be interpreted as verified personal identity.
- The operator is responsible for securing hosting credentials, managing media retention, and complying with event consent and privacy requirements.

## Camera compatibility

The live preview and native camera capture intentionally remain separate flows. Preview uses `getUserMedia()`; capture uses the device's native file input with camera capture hints. Browser and operating-system behavior can vary, especially for iOS HEIC/HEIF image decoding and video MIME types.

Photo crop is processed locally with browser image decoding and canvas encoding. If a browser cannot decode an image, the capture is not saved. Physical iOS and Android camera tests and testing against the hosted API are still required before relying on those environments for an event.

## Environment variables

### Frontend `.env`

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Backend API origin. Use `http://localhost:3001` locally and the Render HTTPS service URL for public event access. |
| `VITE_PUBLIC_APP_URL` | Public frontend origin used to build QR destinations. Use the deployed Vercel origin for public events. |

### Backend `server/.env`

| Variable | Purpose |
| --- | --- |
| `PORT` | API listening port. Defaults to `3001` locally; Render supplies its own value. |
| `FRONTEND_ORIGINS` | Comma-separated exact frontend origins allowed by CORS. |
| `ADMIN_USERNAME` | Shared administrator username. |
| `ADMIN_PASSWORD` | Shared administrator password, minimum 12 characters. |
| `DATABASE_URL` | Neon PostgreSQL connection string. Keep it secret and configure it only on the backend. |
| `STORAGE_DIR` | Local directory for upload staging and migration from the previous filesystem media store. Legacy `events.json` and `media.json` are imported from here when the database is empty. |
| `SIA_APP_ID` | 32-byte Sia application ID, encoded as 64 hexadecimal characters. |
| `SIA_APP_KEY` | 32-byte Sia application key, encoded as 64 hexadecimal characters. Secret. |
| `SIA_INDEXER_URL` | HTTPS Sia indexer URL, default `https://sia.storage`. |
| `SIA_SERVICE_URL` | Snapora service URL sent as app metadata, defaults to the deployed frontend. |
| `TRUST_PROXY` | `0` locally by default. Set to `1` on Render so Express trusts Render's TLS proxy header (`X-Forwarded-Proto`) for `REQUIRE_HTTPS` and rate limiting. |
| `REQUIRE_HTTPS` | Set to `true` for Render (`REQUIRE_HTTPS=true`) to reject non-HTTPS requests. Defaults to true in production unless explicitly disabled. |

Never put backend credentials in frontend variables, source files, or Git.

## Build and tests

```powershell
npm run build
npm run test:server
npm run test:e2e
git diff --check
```

The API tests cover credentials, unauthenticated access, event CRUD and validation, QR event resolution, closed-event upload rejection, media validation and persistence, private gallery APIs, and participant summaries. Playwright exercises the desktop and mobile Chromium flows, including admin login, event creation/opening, QR destination, capture ratio, participant upload, private gallery preview, and participant records. These automated browser tests use generated files and simulated camera hardware; they do not replace physical-device testing.

To run the production frontend locally after building:

```powershell
npm run preview
```

The API must be started separately with `npm run start:server`.

## Known limitations and roadmap

- One shared admin credential; no registration, per-admin accounts, or role management.
- Admin session state is in memory and resets on backend restart.
- Event/media metadata depend on Neon availability and backups. Media availability depends on Sia Storage and a valid App Key; there is no local media fallback.
- Previously stored local media is migrated to Sia at backend startup. If an old media file is missing or cannot be pinned, startup fails rather than silently dropping the record.
- Before the first hosted startup, copy the legacy JSON metadata into the configured `STORAGE_DIR` if it must be imported. For media records that still reference local files, those files must also be available in the corresponding `photos/` or `videos/` directory so the existing Sia migration can complete.
- API availability and provider-specific trusted proxy behavior depend on Render deployment configuration.
- Physical iOS and Android capture, native picker cancellation behavior, HEIC/HEIF handling, and hosted API operation need real-device testing.
- The product does not include participant accounts, a public gallery, filters, manual gallery-file upload, or a general media editor.

Future work may add configurable retention and consent workflows, operational backup automation, and stronger multi-administrator account management if the product requirements change. This release intentionally does not implement those features.
