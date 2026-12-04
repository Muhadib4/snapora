# Snapora

Snapora is a browser-based event photo booth for participants who want to capture photos and videos with their own devices.

The React application is a frontend prototype with device-local media storage. It does not upload captures, authenticate administrators, or provide a shared participant gallery.

## Product Purpose

Snapora gives event organizers a simple way to offer a participant camera experience while keeping captured media private and controlled.

In the intended product workflow:

1. An organizer creates an event and provides a QR code.
2. A participant opens the event link on a phone.
3. The participant captures photos or short videos.
4. Media is saved locally on the participant's device.
5. When backend integration is available, a copy is sent to the event's private Admin Gallery.

Only authenticated administrators are intended to access that gallery. Participants must not be able to see captures from other participants.

## Problems It Solves

- Removes the need to install a separate photo booth application.
- Gives participants a familiar browser experience on their own devices.
- Keeps the capture experience direct and limited to the event.
- Keeps media under the participant's control during the current frontend-only phase.
- Gives administrators a future interface for event content and participant activity.

## Product Concept

Snapora is intentionally narrow: it is an event capture tool, not a social network or public photo-sharing service.

It should feel immediate, private, and easy to use at an event. The participant sees only their capture controls and their own local media. The administrator interface is a separate area for event operations and future private content review.

## Target Users

### Participants

People attending an event who use a QR code or event link to open the Snapora camera experience on their phone or tablet.

### Event Administrators

Organizers who need to manage events, participant access links, capture limits, and private media. Real administrator authentication and event backend services are planned but not implemented.

## Participant Experience

The participant flow is:

- Open Snapora through an event QR code or link.
- Allow camera access when prompted.
- Choose photo or video capture.
- Capture within the configured photo or video limit.
- Review locally saved captures.
- Download or delete personal captures.

The participant does not receive participant-to-participant galleries, public media links, filters, or upload controls.

## Administrator Experience

The future administrator experience is centered on event operations:

- View event totals and recent activity.
- Create and maintain events.
- Configure event dates and capture limits.
- Generate and download QR codes.
- View participant and device usage.
- Review an event's private gallery.
- Download or delete media under the event policy.

The current repository contains no real administrator interface or authentication.

## Core Product Principles

- **Participant privacy:** captures belong to the participant and are not exposed publicly.
- **Simple capture:** the camera flow should work without a complex editor or social workflow.
- **Device ownership:** the current frontend stores media on the participant's device.
- **Event isolation:** media and participant activity belong to a specific event in the backend architecture.
- **Administrative control:** only administrators should access private event galleries.
- **Progressive integration:** frontend behavior must work before backend uploads or identity services are added.
- **Explicit limitations:** prototype data and unavailable backend features must always be clearly identified.

## Features Currently Implemented

The React application includes:

- A mobile-first homepage.
- A dedicated React capture page.
- Live rear-camera preview using the browser Camera API.
- Native device-camera photo and video input.
- A 10-photo limit and 3-video limit per local browser session.
- IndexedDB storage for saved photo and video blobs.
- A browser-local session identifier.
- Photo and video gallery filters.
- Capture selection and deletion.
- Device download links for local media.
- Shutter flash and optional synthetic shutter audio.
- Permission and storage error messages.
- Responsive mobile layouts and reduced-motion styles.

## Features Implemented as Frontend Prototypes

No backend is active in the current repository. The following interfaces may be added by the React migration:

- Event dashboard with simulated totals.
- Event creation and editing interactions.
- QR code display and download controls.
- Simulated participant and device lists.
- A private gallery interface populated with mock media.
- Clearly labeled demonstration data and interactions.

Prototype data must never be presented as real event activity.

## Features Planned for the Future

- Event QR code routing.
- Authenticated administrator accounts.
- Event-scoped access control.
- Automatic participant-media uploads.
- Private Admin Gallery synchronization.
- Participant and media records associated with events.
- Server-side quota enforcement.
- Retention, deletion, and moderation policies.
- Storage lifecycle and media backup.

These features are not implemented. Any UI added before backend integration is a prototype only.

## Camera Behavior

Snapora uses browser camera APIs with a secure-context requirement.

The current live preview uses `navigator.mediaDevices.getUserMedia()` with an environment-facing camera preference. Native photo and video file inputs provide the actual capture experience on devices that require or expose the system camera app.

The live preview and native capture flow are separate mechanisms. React migration will preserve this distinction unless a verified browser compatibility improvement is approved.

Supported behavior will remain subject to browser and device capabilities:

- Camera permission can be granted or denied.
- A camera may be unavailable or temporarily busy.
- Native camera apps may replace or suspend the browser page.
- Video recording support depends on the device and browser.
- Front and rear camera switching depends on browser support.
- Fullscreen behavior varies across mobile browsers.

No unsupported filter, zoom, or capture capability is guaranteed.

## Photo Ratios

The intended capture ratios are:

- 9:16, used as the default.
- 3:4.
- 1:1.

Ratio selection must preserve the existing crop behavior and must not stretch or enlarge the source image to fill an incompatible frame.

## Media Handling and Local Storage

The current application:

- Stores media blobs in an IndexedDB object store.
- Associates media with a browser-local session identifier.
- Limits photos to 10 and videos to 3 for that session.
- Allows downloads by creating an object URL.
- Deletes media through IndexedDB transactions.
- Resets the local session only when site data is cleared or storage is unavailable.

Captures are not uploaded. Clearing browser storage can permanently remove local copies. Downloading a capture creates an additional copy on the participant's device.

Storage failures must be visible and must not be presented as successful uploads.

## Admin Event Concept

An event should be the unit that connects a QR code, an event period, capture limits, participants, and private media.

Backend event and identity records will be required for real isolation. The current frontend has no event model and must not imply that mock event data is live.

## Private Admin Gallery

The intended Admin Gallery is private to authenticated administrators.

It must support event-scoped media review and protect captures from participant access. It must not become a public route, a participant gallery, or a link-based media directory.

No public gallery or shared participant gallery exists in the current frontend.

## Privacy and Security Considerations

The current frontend:

- Keeps captures in the participant's browser storage.
- Does not send media to a server.
- Does not claim secure administrator authentication.
- Does not expose a public capture URL.
- Does not collect a real participant identity.

Future backend integration will require authentication, authorization, event-scoped policies, secure media URLs or signed access, retention rules, and deletion behavior. These controls are not present in the current application and must not be fabricated.

## Brand Identity

The visual identity uses the MACE 2027 brand palette:

| Color | Hex | Brand meaning |
| --- | --- | --- |
| Deep Purple | `#563A7A` | Ambition and creativity |
| Campus Green | `#2F7D5B` | Growth and community |
| Sky Blue | `#56B4D3` | Openness and curiosity |
| Monster Lime | `#B9D94A` | Energy and enthusiasm |
| Warm Cream | `#F7F0E3` | Warmth and comfort |
| Charcoal | `#292631` | Professional clarity |

The official logo asset is:

- `img/Logo Mace - biru ungu - no bg.png`

It must remain transparent and retain its original proportions.

## Technology Stack

The React implementation uses:

- React
- Vite
- JavaScript
- React Router
- CSS
- IndexedDB
- Browser Media and Camera APIs
- The official React Bits Heatwave JS-CSS component
- Browser-native QR code generation for the frontend prototype

The migration does not require a backend framework or server runtime.

## Application Architecture

The React application separates responsibilities by feature:

- `app/router` for route definitions.
- `app/providers` for application-level state and browser services.
- `components/layout` for shared page structure.
- `components/ui` for reusable controls.
- `components/effects` for the Heatwave atmosphere.
- `features/home` for the homepage.
- `features/camera` for camera permissions and capture controls.
- `features/media` for IndexedDB and local media presentation.
- `features/admin` for dashboard, events, participants, and gallery prototypes.
- `hooks` for browser lifecycle behavior.
- `services` for IndexedDB and future integration boundaries.

No fake upload or authentication service is included.

## Project Structure

The repository may contain static assets and source files as the migration progresses.

Planned React structure:

```text
src/
  app/
    router/
    providers/
  components/
    layout/
    ui/
    effects/
  features/
    home/
    camera/
    media/
    admin/
      dashboard/
      events/
      participants/
      gallery/
  hooks/
  services/
  styles/
  types/
  App.jsx
  main.jsx
```

The structure may be adjusted when needed. It should remain understandable and avoid empty folders or speculative abstractions.

## Installation and Development

The current static application can be served from any local static server. Camera APIs require HTTPS or `localhost`.

The React target can use the standard Vite workflow:

```bash
npm install
npm run dev
```

## Build and Deployment

After the React migration, production builds should use:

```bash
npm run build
npm run preview
```

Deployment is expected to remain a static frontend deployment. The camera experience must be hosted on HTTPS or localhost.

The project should not be deployed or pushed during implementation unless explicitly requested.

## Known Limitations

- No backend or real event routing.
- No real QR code event resolution.
- No administrator authentication.
- No media uploads or cloud storage.
- No public or private server-backed gallery.
- Media remains in browser-local IndexedDB storage.
- Clearing site data removes local captures.
- Browser support varies for camera access and native capture.
- Capture limits are enforced in the frontend and are not secure server quotas.
- Private browsing, storage eviction, and browser quota limits can prevent saves.
- The existing live preview and native device capture are browser-dependent.

## Status Labels

- **Implemented:** the static browser capture and local media behavior currently in the repository.
- **Frontend prototype:** planned React interfaces using mock event, participant, and media data.
- **Planned backend:** authentication, uploads, event APIs, and server-backed private galleries.

## Roadmap

1. Complete product documentation.
2. Migrate the static application to React and Vite.
3. Preserve the existing camera and IndexedDB behavior.
4. Add the MACE design system and subtle Heatwave atmosphere.
5. Redesign the homepage and camera experience.
6. Audit capture behavior and perform browser regressions.
7. Build the mock Admin Event frontend.
8. Run final build and accessibility checks.
9. Integrate a backend in a future implementation phase.
