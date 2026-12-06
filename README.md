# Snapora

Snapora is an event photo booth for participants to capture photos and videos on their own devices. Organizers manage events through a private backend on their laptop; participant media is pinned to Sia Storage and listed in the authenticated Admin Gallery.

The frontend is hosted separately from the local organizer API. Event metadata stays on the organizer's machine, while media objects are stored on Sia. Public access to the organizer API requires an HTTPS tunnel configured by the organizer.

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

An administrator signs in with the one shared credential configured on the backend, then creates events, opens or closes them, generates event QR codes, and reviews real uploads in the private Gallery and Participants sections. The Express backend and event metadata run on the organizer's laptop. Media objects are uploaded and pinned to Sia Storage through the backend.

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

- Node.js and Express API, bound to `127.0.0.1` by default.
- One shared administrator username and password from backend environment variables. There is no registration or multi-user account system.
- In-memory admin sessions, login rate limiting, protected admin routes, CORS origin allowlist, and optional HTTPS enforcement.
- Event CRUD and open/close state persisted in JSON.
- Public event validation and QR destinations that resolve to the matching event.
- Photo and video uploads validated for event status, participant ID, media kind, MIME type, file signature, size, and per-event/session quotas.
- Upload size caps of 20 MiB per photo and 100 MiB per video.
- Photo and video uploads stream from temporary disk staging to Sia Storage and are pinned before a success response. JSON metadata stores each Sia object ID.
- Authenticated Gallery previews and downloads stream Sia object data, including byte-range responses used by video playback. Deletion removes the object from the indexer and prunes slabs no longer referenced by any object.
- Authenticated APIs for event dashboard totals, private media gallery, downloads, deletion, and anonymous participant summaries.

Events start closed. The API rejects uploads after an event is closed, even if a participant still has its QR page open.
Failed uploads do not create media metadata. If saving metadata fails after a successful pin, the backend attempts to delete the new object and prune unused slabs. It does not silently fall back to local media storage when Sia is unavailable.

## Technology and architecture

- Frontend: React, Vite, JavaScript, React Router, CSS.
- Local participant storage: IndexedDB.
- Organizer API: Node.js, Express, JSON metadata, and `@siafoundation/sia-storage`.
- Media objects: pinned on Sia Storage; event and media metadata remain on the organizer's laptop.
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
  src/                           API, authentication, Sia adapter, metadata
  test/                          API tests, adapter tests, browser harnesses
  .env.example                   Backend configuration template
tests/                       Desktop and mobile Playwright integration tests
```

## Requirements

- Node.js 20.19+ or 22.12+ (required by the installed Vite version).
- npm.
- A modern browser with IndexedDB and camera support for participant capture.
- For public event use, a frontend HTTPS deployment and a separately configured HTTPS tunnel to the organizer API.

## Local setup

Install dependencies and configure the backend:

```powershell
npm install
Copy-Item server\.env.example server\.env
```

Edit `server\.env` before starting the API:

- Set a unique `ADMIN_USERNAME`.
- Set a strong `ADMIN_PASSWORD` of at least 12 characters. Do not commit this file.
- Set `FRONTEND_ORIGINS` to the exact browser origins that will use the API, separated by commas and without URL paths.
- Set `SIA_APP_ID` and `SIA_APP_KEY` from the Sia Storage application credentials. Each must be 32 bytes encoded as 64 hexadecimal characters. Keep the key only in `server/.env`, never in Vite environment variables or frontend source.
- `SIA_INDEXER_URL` defaults to `https://sia.storage`. Use another HTTPS URL only if that is the indexer configured for your Sia account.
- `SIA_SERVICE_URL` identifies Snapora to the indexer and defaults to the deployed frontend URL.
- Keep `REQUIRE_HTTPS=false` for local development. Set it to `true` for tunnel access.
- Set `TRUST_PROXY` to the exact trusted proxy hop count only when required by the tunnel provider.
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

Open `http://localhost:5173`. The admin login is at `/admin`; credentials are the values configured in `server/.env`. The camera route requires a valid event URL. Create an event in Admin, open it, then use its QR page or participant destination.

## Public frontend and tunnel setup

Snapora does not select or manage a tunnel provider. Configure any provider that can expose the organizer API port to the public internet over HTTPS:

1. Start the API on the organizer laptop. It binds to loopback, so do not expose the port directly through the router or an unauthenticated public listener.
2. Configure the tunnel to forward HTTPS requests to the local API port (default `3001`).
3. Set `REQUIRE_HTTPS=true` in `server/.env`. Configure `TRUST_PROXY` only if the provider's proxy headers and hop count have been verified.
4. Add the exact Vercel frontend origin to `FRONTEND_ORIGINS`, for example `https://snapora-mu.vercel.app`.
5. Set the Vercel environment variable `VITE_API_BASE_URL` to the tunnel's HTTPS base URL. Set `VITE_PUBLIC_APP_URL` to the deployed frontend origin. Redeploy the frontend after changing Vite environment variables.
6. Restart the backend after editing `server/.env`. Keep the tunnel URL stable for the event and do not publish the backend port without HTTPS.

The API URL is never hardcoded in application code. Vite environment variables are included in the frontend build, so `VITE_API_BASE_URL` must contain only the public API origin, not credentials or secrets.

## Event and QR instructions

1. Sign in at `/admin`.
2. Create an event with its name and date. It starts closed.
3. Open the event from the Events section.
4. Open QR Codes, select the event, and download the QR or share the displayed participant destination.
5. Scan the QR on a phone. Confirm the event name and open status appear before capture.
6. Captures save to the participant browser first, then upload when the API is reachable. The participant's local copy remains available.
7. Review uploaded media in Gallery or review anonymous session totals in Participants.
8. Close the event when capture should stop. The API rejects new uploads for closed events.

## Data, privacy, and backups

- Participant captures are first stored in that participant's browser IndexedDB. Clearing site data, private browsing cleanup, or browser storage eviction may remove the local copy. Participants should download anything they need to keep.
- Server-side media is stored as pinned Sia objects. The organizer's JSON metadata maps each capture to its Sia object ID.
- Event and media metadata are stored in `STORAGE_DIR/events.json` and `STORAGE_DIR/media.json`.
- Back up both JSON files and securely back up `server/.env`, which contains the Sia App Key and shared admin credentials. Protect these backups and restrict access to the organizer. Sia object data itself is stored by Sia, not in the local metadata backup.
- The private Gallery is protected by backend authentication. The shared admin credential is not per-user identity or role management.
- Admin tokens exist only in backend memory and the current frontend page memory. Restarting the backend invalidates sessions; refreshing the frontend signs the admin out.
- A participant ID identifies a local browser session, not a named person. The Participants page must not be interpreted as verified personal identity.
- The organizer is responsible for a valid HTTPS tunnel, securing the laptop, managing media retention, and complying with event consent and privacy requirements.

## Camera compatibility

The live preview and native camera capture intentionally remain separate flows. Preview uses `getUserMedia()`; capture uses the device's native file input with camera capture hints. Browser and operating-system behavior can vary, especially for iOS HEIC/HEIF image decoding and video MIME types.

Photo crop is processed locally with browser image decoding and canvas encoding. If a browser cannot decode an image, the capture is not saved. Physical iOS and Android camera tests and testing with a real public tunnel are still required before relying on those environments for an event.

## Environment variables

### Frontend `.env`

| Variable | Purpose |
| --- | --- |
| `VITE_API_BASE_URL` | Organizer API origin. Use `http://localhost:3001` locally and the provider's HTTPS tunnel URL for public event access. |
| `VITE_PUBLIC_APP_URL` | Public frontend origin used to build QR destinations. Use the deployed Vercel origin for public events. |

### Backend `server/.env`

| Variable | Purpose |
| --- | --- |
| `PORT` | Local API port, default `3001`. |
| `FRONTEND_ORIGINS` | Comma-separated exact frontend origins allowed by CORS. |
| `ADMIN_USERNAME` | Shared administrator username. |
| `ADMIN_PASSWORD` | Shared administrator password, minimum 12 characters. |
| `STORAGE_DIR` | Local directory for event/media JSON, upload staging, and migration from the previous filesystem media store. |
| `SIA_APP_ID` | 32-byte Sia application ID, encoded as 64 hexadecimal characters. |
| `SIA_APP_KEY` | 32-byte Sia application key, encoded as 64 hexadecimal characters. Secret. |
| `SIA_INDEXER_URL` | HTTPS Sia indexer URL, default `https://sia.storage`. |
| `SIA_SERVICE_URL` | Snapora service URL sent as app metadata, defaults to the deployed frontend. |
| `TRUST_PROXY` | `0` by default. Set only to a verified trusted proxy setting or hop count for tunnel HTTPS detection. |
| `REQUIRE_HTTPS` | Set to `true` to reject non-HTTPS requests. Defaults to true in production unless explicitly disabled. |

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
- Event/media metadata and Sia credentials depend on the organizer's laptop and its backups. Media availability depends on Sia Storage and a valid App Key; there is no local media fallback.
- Previously stored local media is migrated to Sia at backend startup. If an old media file is missing or cannot be pinned, startup fails rather than silently dropping the record.
- Reliable tunnel uptime and provider-specific trusted proxy behavior depend on deployment configuration.
- Physical iOS and Android capture, native picker cancellation behavior, HEIC/HEIF handling, and public tunnel operation need real-device testing.
- The product does not include participant accounts, a public gallery, filters, manual gallery-file upload, or a general media editor.

Future work may add configurable retention and consent workflows, operational backup automation, and stronger multi-administrator account management if the product requirements change. This release intentionally does not implement those features.
