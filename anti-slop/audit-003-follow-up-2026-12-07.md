# Snapora UI audit 003 follow-up

Date: 2026-12-07
Scope: approved findings 1–5 from `audit-003-2026-12-07.md`.

## Design read

Reading this as an event-capture and event-operations interface for participants and organizers, retaining the supplied MACE 2027 identity and the existing restrained camera-first layout. Dials remain ENERGY 2 / RHYTHM 2 / MOTION 1. The homepage entry stays in the footer and is deliberately quiet; masonry is used to preserve source proportions and make varied media easy to scan, not as decoration.

## Findings

1. **Resolved, R-24 / R-26:** Replaced `/admin` as an access route with `/_snp/7d4a9c2e6b1f4380a5d7e2c9b614f03a`. The footer now has a subtle, 44px-minimum, keyboard-reachable entry named “Staff sign in.” `/admin` and its subpaths redirect home. Authentication is still required. Desktop and mobile E2E checks cover the redirect, keyboard activation, and authenticated sign-in.
2. **Resolved, R-03 / R-26:** Review & Save uses shared CSS-column masonry and IndexedDB cursor pages of eight. Source aspect ratios are retained, items are deduplicated, media below the fold is lazy, and loading/error/empty states remain available. Existing local storage, selection, deletion, and downloads are retained. E2E exercises all three photo ratios, video, local paging, and duplicate prevention.
3. **Resolved, R-03:** Admin previews no longer force a cropped 4:3 frame. Images and videos size to their intrinsic proportions in the shared masonry layout. Previews are lazy and short-lived streaming URLs are released as tiles leave the viewport.
4. **Resolved, R-26:** Admin Gallery uses the existing authenticated `limit`/`offset` API, requests eight items at a time, deduplicates results, and loads near the bottom with a visible “Load more” fallback. Filters, preview, individual download, delete confirmation, and loading/error/empty states remain. The E2E run loads beyond the first page without duplicate IDs.
5. **Resolved, R-26:** Added per-item selection and bulk ZIP download, capped at 500 selected items. The archive is streamed; individual downloads, preview, and deletion remain. Backend tests verify authorization, archive content, and validation.

## Supporting fixes

- Media and archive capability streams explicitly allow cross-origin rendering, needed when the Vercel frontend and local/tunneled API use different origins.
- Updated Archiver to version 8 with a patched `readdir-glob` override. Production dependency audit reports zero vulnerabilities.
- No files were deleted. No changes were made to camera capture mechanisms, IndexedDB retention, Admin authentication, event APIs, or Sia storage behavior.

## Validation

- `npm run test:server`: **16 passed, 0 failed**.
- `npm run build`: **passed**, Vite transformed 118 modules.
- `npm run test:e2e`: **2 passed**, desktop Chromium and mobile Chromium. Coverage includes legacy-route redirect, keyboard access to the subtle link, event CRUD and QR destination, camera ratios and video, upload retry, local and server pagination, no duplicates, preview, individual and ZIP download, deletion, participants, settings, and page errors.
- Admin Gallery masonry/overflow checks passed at **320, 390, 768, 1024, and 1440px** in both browser profiles.
- `npm audit --omit=dev`: **0 vulnerabilities**.
- `git diff --check`: passed before this report was added; a final post-report check is still required.

## AntiSlop AFTER gate, scoped to this change

- **PASS:** MACE 2027 direction and the audit’s ENERGY 2 / RHYTHM 2 / MOTION 1 are retained; no unrelated visual redesign or new assets were introduced.
- **PASS:** Admin access is discoverable, subtle, keyboard activatable, and at least 44px; the former predictable route is not an alternate entry.
- **PASS:** Gallery media preserves intrinsic proportions; responsive columns and zero horizontal overflow were verified at five widths.
- **PASS:** Existing interactive paths exercised by E2E have real destinations or behavior; Admin and participant data states remain explicit.
- **PASS:** New gallery media has dimensions and lazy loading; no performance metric is claimed.
- **NOT MEASURED:** Contrast was not run through an automated WCAG contrast scanner. No brand palette change was made; the new footer link uses the existing dark-on-cream colors.
- **NEEDS REAL-DEVICE TESTING:** iOS Safari and Android camera permission/picker-cancel behavior, a live HTTPS tunnel, and live Sia upload/download/delete were not exercised. E2E uses local services and the fake Sia adapter.
