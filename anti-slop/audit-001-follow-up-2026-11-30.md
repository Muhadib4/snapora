# Audit 001 Follow-up: Kamera Snapora

Date: 2026-11-30

## Checkout verification

- Branch: `main`.
- Verified commit: `289b54cd90b98d1814da3b7d3be4f3e127497388`.
- The production files at `https://snapora-mu.vercel.app` matched `origin/main` byte for byte for `index.html`, `capture.html`, `capture.js`, and `styles.css` before the edits.
- The checkout was four commits behind. It was fast-forwarded to the verified production commit before implementation.
- The existing 9:16, 3:4, and 1:1 ratio controls and crop flow are retained.

## Approved findings

### 1. R-03: Android fullscreen notice can cover the capture controls

**Status: Resolved.** The immersive camera now keeps a 72 px notice clearance in addition to the device safe-area inset. The ratio and mode controls share one row in immersive mode, and the frame height limit was adjusted using the current visual viewport so the preview stays large while the capture action remains above the reserved area. The existing `100dvh` sizing remains in place.

**Verification:** A static local preview of the immersive layout was measured at 390x844, 360x640, and 320x568 CSS pixels. The Take Photo button remained 54 px tall, about 101 px above the viewport bottom, with no horizontal overflow. The preview retained its selected 9:16 frame ratio.

### 2. R-26: Mode changes can release the photo action while a capture is in progress

**Status: Resolved.** Photo processing and the monotonic 600 ms cooldown deadline are now independent from capture mode and aspect ratio. `updateQuotas()` keeps the action disabled during capture, saving, and the remaining cooldown, including when Photo/Video mode changes. The output ratio is captured at the tap so a ratio change during processing does not alter that photo. A capture taking longer than 600 ms unlocks as soon as saving finishes.

**Verification:** Targeted Node VM checks passed for double-tap blocking, 9:16/3:4/1:1 crop ratios from portrait and landscape sources, mode and ratio changes preserving the original deadline, and no extra timeout after a capture and save that exceed 600 ms.

## Checks

- `node --check capture.js`: PASS.
- `git diff --check`: PASS.
- Mobile layout preview at 390x844, 360x640, and 320x568: PASS for visible controls and no horizontal overflow.
- Targeted cooldown and crop checks: PASS.
- The repository has no package manifest or configured build, lint, or automated test command. No full build or automated suite was available.
- The browser preview used a static immersive layout and did not request camera access. A physical Android fullscreen notice was not reproduced, so final confirmation on the target phone remains useful.

The original gate for unchanged UI concerns is recorded in [audit-001-2026-11-30.md](audit-001-2026-11-30.md). This follow-up supersedes its prior mobile-camera and capture-lock findings.
