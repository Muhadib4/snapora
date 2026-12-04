# Snapora

Snapora is a phone-first event photo booth with a static homepage and capture flow. Open `index.html` to start; the primary action leads to `capture.html`.

## Run locally

Serve the repository root from `localhost` or HTTPS. Camera and microphone access require a secure browser context, and Snapora requests them only after the visitor chooses **Allow camera**.

## Capture storage

Photos and videos stay in the current browser, in IndexedDB, until deleted. Downloading saves an additional copy. The browser-local device identifier and the limits of 10 photos and 3 videos persist across visits in that browser. Clearing site data resets the local captures and identifier. The current static app does not connect captures to a server or a distinct event, so event-specific quotas and shared galleries require a future backend integration.

On mobile, opening the camera switches to an immersive view. Browsers that do not allow the Fullscreen API use the same CSS-based view. Photos default to a 9:16 crop, with 3:4 and 1:1 options. Snapora uses a compatible high-resolution still capture when available, otherwise it crops the live stream without enlarging it. Camera access requires HTTPS or localhost.

There is no package manifest or configured build/lint script in this repository.



hiii
hiii
hiii
hiii
hiii
