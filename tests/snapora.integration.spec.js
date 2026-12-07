import { expect, test } from "playwright/test";
import { randomUUID } from "node:crypto";
import { deflateSync } from "node:zlib";
import { ADMIN_PATH } from "../src/app/adminRoute.js";

const ADMIN = { username: "e2e-admin", password: "e2e-shared-admin-password" };

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const name = Buffer.from(type, "ascii");
  const result = Buffer.alloc(12 + data.length);
  result.writeUInt32BE(data.length, 0);
  name.copy(result, 4);
  data.copy(result, 8);
  result.writeUInt32BE(crc32(Buffer.concat([name, data])), 8 + data.length);
  return result;
}

function createPng(width = 64, height = 128) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (width * 4 + 1);
    rows[rowStart] = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = rowStart + 1 + x * 4;
      rows[offset] = 86;
      rows[offset + 1] = 125;
      rows[offset + 2] = 91;
      rows[offset + 3] = 255;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

async function latestStoredPhotoDimensions(page) {
  return page.evaluate(async () => {
    const request = indexedDB.open("snapora-captures", 3);
    const database = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise((resolve, reject) => {
      const read = database.transaction("media", "readonly").objectStore("media").getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    database.close();
    const latest = records
      .filter((record) => record.kind === "photo")
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0];
    const bitmap = await createImageBitmap(latest.blob);
    const dimensions = [bitmap.width, bitmap.height];
    bitmap.close();
    return dimensions;
  });
}

async function signIn(page) {
  await page.goto(ADMIN_PATH);
  await expect(page.getByRole("heading", { name: "Admin sign in" })).toBeVisible();
  await page.getByLabel("Username").fill(ADMIN.username);
  await page.getByLabel("Password").fill(ADMIN.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
}

test("event admin, QR, local camera captures, uploads and private media pages work", async ({ page, context }, testInfo) => {
  await context.grantPermissions(["camera"], { origin: "http://127.0.0.1:5173" });
  const browserErrors = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Your event\./ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Admin/ })).toHaveCount(0);
  const staffSignInLink = page.getByRole("link", { name: "Staff sign in" });
  await expect(staffSignInLink).toBeVisible();
  await page.goto("/admin");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("heading", { name: /Your event\./ })).toBeVisible();
  const homepageOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(homepageOverflow).toBe(false);
  await staffSignInLink.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/_snp\/[a-f0-9]+$/);
  await expect(page.getByRole("heading", { name: "Admin sign in" })).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "How to join an event" }).click();
  await expect(page).toHaveURL(/#how-it-works$/);

  await signIn(page);
  if (testInfo.project.name === "desktop-chromium") {
    await expect(page.getByText("No media has reached the server yet.")).toBeVisible();
  }
  await page.getByRole("link", { name: "Events" }).click();
  const eventName = `QA ${testInfo.project.name} ${Date.now()}`;
  await page.getByRole("button", { name: "Create event" }).first().click();
  await page.getByLabel("Event name").fill(eventName);
  await page.getByLabel("Event date").fill("2027-12-20");
  await page.getByRole("button", { name: "Save event" }).click();
  const eventRow = page.getByRole("row").filter({ hasText: eventName });
  await expect(eventRow).toBeVisible();
  await expect(eventRow.getByText("Closed")).toBeVisible();
  await eventRow.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Event date").fill("2027-12-21");
  await page.getByRole("button", { name: "Save event" }).click();
  await expect(eventRow.locator("time")).toHaveText("2027-12-21");
  await eventRow.getByRole("button", { name: "Open" }).click();
  await expect(eventRow.getByText("Open")).toBeVisible();

  await eventRow.getByRole("link", { name: "QR code" }).click();
  const qrImage = page.getByRole("img", { name: `Event access QR code for ${eventName}` });
  await expect(qrImage).toBeVisible();
  const participantUrl = new URL(await page.getByLabel("Participant destination").inputValue());
  const eventId = participantUrl.searchParams.get("event");
  expect(participantUrl.pathname).toBe("/capture");
  expect(eventId).toMatch(/^[0-9a-f-]{36}$/i);
  const qrFile = await page.evaluate(() => document.querySelector(".qr-preview img")?.complete);
  expect(qrFile).toBe(true);
  await page.getByRole("button", { name: "Copy participant link" }).click();
  await expect(page.locator(".admin-notice, .admin-error")).toBeVisible();
  const [qrDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download QR code" }).click(),
  ]);
  expect(qrDownload.suggestedFilename()).toContain(eventId);

  await page.goto(participantUrl.toString());
  await expect(page.getByRole("heading", { name: "Capture this moment." })).toBeVisible();
  await expect(page.getByText(eventName)).toBeVisible();
  const cameraOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(cameraOverflow).toBe(false);
  await expect(page.getByRole("button", { name: "9:16" })).toHaveClass(/is-active/);
  await expect(page.getByRole("button", { name: "Enable preview" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Take photo", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Enable preview" }).click();
  await expect(page.locator("video.camera-preview")).toBeVisible();
  let failFirstUpload = true;
  await page.route("**/api/public/events/*/media", (route) => {
    if (failFirstUpload) {
      failFirstUpload = false;
      return route.abort();
    }
    return route.continue();
  });

  for (const [index, [ratio, expectedRatio]] of [["9:16", 9 / 16], ["3:4", 3 / 4], ["1:1", 1]].entries()) {
    const ratioButton = page.getByRole("button", { name: ratio, exact: true });
    if (ratio !== "9:16") {
      await ratioButton.click();
      await expect(ratioButton).toHaveClass(/is-active/);
    }
    const [photoChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByRole("button", { name: "Take photo", exact: true }).click(),
    ]);
    await photoChooser.setFiles({
      name: "native-camera.png",
      mimeType: "image/png",
      buffer: createPng(),
    });
    await expect(page.getByRole("button", { name: `Photos ${index + 1}` })).toBeVisible();
    const savedPhoto = page.locator(".media-card img").first();
    await expect(savedPhoto).toBeVisible();
    const dimensions = await latestStoredPhotoDimensions(page);
    expect(dimensions[0] / dimensions[1]).toBeCloseTo(expectedRatio, 2);
    await expect(page.locator("video.camera-preview")).toBeVisible();
    if (index === 0) {
      const retryButton = page.getByRole("button", { name: "Retry 1 pending upload" });
      await expect(retryButton).toBeVisible();
      await page.unroute("**/api/public/events/*/media");
      await expect(retryButton).toBeEnabled();
      await retryButton.click();
      await expect(page.locator(".camera-status")).toHaveText("1 pending capture sent to the event gallery.");
      await expect(page.locator(".media-card").first().getByText("Sent to event gallery")).toBeVisible();
    }
  }

  await page.getByRole("button", { name: "Video", exact: true }).click();
  const [videoChooser] = await Promise.all([
    page.waitForEvent("filechooser"),
    page.getByRole("button", { name: "Record video", exact: true }).click(),
  ]);
  await videoChooser.setFiles({
    name: "native-camera.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom")]),
  });
  await expect(page.getByText("Videos 1")).toBeVisible();
  await expect(page.locator("video.camera-preview")).toBeVisible();
  const [localVideoDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Save video" }).click(),
  ]);
  expect(localVideoDownload.suggestedFilename()).toMatch(/\.mp4$/);
  const paginationParticipantId = randomUUID();
  const paginationPng = createPng();
  const extraUploads = await Promise.all(Array.from({ length: 5 }, (_, index) => page.request.post(
    `http://127.0.0.1:3001/api/public/events/${eventId}/media`,
    {
      headers: {
        "X-Participant-Id": paginationParticipantId,
        "X-Capture-Id": randomUUID(),
        "X-Media-Kind": "photo",
      },
      multipart: {
        file: { name: `pagination-${index}.png`, mimeType: "image/png", buffer: paginationPng },
      },
    },
  )));
  for (const response of extraUploads) expect(response.ok()).toBe(true);
  await page.evaluate(async ({ currentEventId, pngBase64 }) => {
    const request = indexedDB.open("snapora-captures", 3);
    const database = await new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const sessionId = localStorage.getItem("snapora-session-id");
    const bytes = Uint8Array.from(atob(pngBase64), (character) => character.charCodeAt(0));
    const transaction = database.transaction("media", "readwrite");
    const store = transaction.objectStore("media");
    for (let index = 0; index < 5; index += 1) {
      store.add({
        id: crypto.randomUUID(),
        sessionId,
        eventId: currentEventId,
        kind: "photo",
        blob: new Blob([bytes], { type: "image/png" }),
        ratio: "9:16",
        uploadStatus: "uploaded",
        uploadAttempts: 1,
        nextUploadAt: 0,
        uploadError: null,
        createdAt: new Date(Date.now() + index).toISOString(),
      });
    }
    await new Promise((resolve, reject) => {
      transaction.oncomplete = resolve;
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
  }, { currentEventId: eventId, pngBase64: paginationPng.toString("base64") });
  await page.reload();
  await expect(page.getByRole("button", { name: "Photos 8" })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect.poll(() => page.locator(".media-card").count()).toBe(8);
  const localMediaIds = await page.locator(".media-card").evaluateAll((cards) => cards.map((card) => card.dataset.mediaId));
  expect(new Set(localMediaIds).size).toBe(localMediaIds.length);
  const [localPhotoDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("link", { name: "Save photo" }).first().click(),
  ]);
  expect(localPhotoDownload.suggestedFilename()).toMatch(/\.png$/);
  await page.getByRole("checkbox", { name: "Select capture" }).first().check();
  await page.getByRole("button", { name: "Delete selected (1)" }).click();
  await expect(page.getByRole("button", { name: "Photos 7" })).toBeVisible();

  await signIn(page);
  await page.getByRole("link", { name: "Gallery", exact: true }).click();
  const galleryItem = page.locator(".gallery-item").first();
  await expect(galleryItem).toBeVisible();
  await page.locator(".gallery-filters select").nth(0).selectOption(eventId);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const loadMoreServerMedia = page.getByRole("button", { name: "Load more media" });
  if (await loadMoreServerMedia.isVisible() && await loadMoreServerMedia.isEnabled()) {
    await loadMoreServerMedia.click();
  }
  await expect.poll(() => page.locator(".gallery-item").count()).toBe(9);
  const galleryOverflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(galleryOverflow).toBe(false);
  const originalViewport = page.viewportSize();
  for (const [width, columns] of [[320, "1"], [390, "1"], [768, "2"], [1024, "3"], [1440, "4"]]) {
    await page.setViewportSize({ width, height: originalViewport.height });
    const responsiveLayout = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
      columns: getComputedStyle(document.querySelector(".admin-gallery-grid")).columnCount,
    }));
    expect(responsiveLayout.overflow).toBe(false);
    expect(responsiveLayout.columns).toBe(columns);
  }
  await page.setViewportSize(originalViewport);
  const serverMediaIds = await page.locator(".gallery-item").evaluateAll((cards) => cards.map((card) => card.dataset.mediaId));
  expect(new Set(serverMediaIds).size).toBe(serverMediaIds.length);
  await page.locator(".gallery-filters select").nth(1).selectOption("video");
  await expect(page.locator(".gallery-item")).toHaveCount(1);
  await page.locator(".gallery-item").getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByRole("dialog").locator("video")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.locator(".gallery-filters select").nth(1).selectOption("photo");
  await expect(page.locator(".gallery-item")).toHaveCount(8);
  await page.locator(".gallery-item").nth(0).getByRole("checkbox").check();
  await page.locator(".gallery-item").nth(1).getByRole("checkbox").check();
  await expect(page.getByRole("button", { name: "Download selected (2) as ZIP" })).toBeEnabled();
  const [zipDownload] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download selected (2) as ZIP" }).click(),
  ]);
  expect(zipDownload.suggestedFilename()).toMatch(/\.zip$/);
  const photoTile = page.locator(".gallery-item").filter({ hasText: eventName }).filter({ hasText: "photo" }).first();
  await expect(photoTile).toBeVisible();
  const [serverPhotoDownload] = await Promise.all([
    page.waitForEvent("download"),
    photoTile.getByRole("button", { name: "Download", exact: true }).click(),
  ]);
  expect(serverPhotoDownload.suggestedFilename()).toMatch(/\.png$/);
  await photoTile.getByRole("button", { name: /Preview photo/ }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  const fullPhotoPreview = page.getByRole("img", { name: new RegExp(`Participant photo from ${eventName}`) });
  await expect(fullPhotoPreview).toBeVisible();
  await expect.poll(() => fullPhotoPreview.evaluate((image) => (
    image.complete && image.naturalWidth > 0 && image.naturalHeight > 0
  ))).toBe(true);
  expect(await fullPhotoPreview.evaluate((image) => getComputedStyle(image).objectFit)).toBe("contain");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  page.once("dialog", (dialog) => dialog.accept());
  await photoTile.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator(".gallery-item")).toHaveCount(7);
  await page.getByRole("link", { name: "Participants" }).click();
  await expect(page.getByText("Anonymous session ID")).toBeVisible();
  const eventParticipants = page.getByRole("row").filter({ hasText: eventName });
  await expect(eventParticipants).toHaveCount(2);
  const paginationParticipant = eventParticipants.filter({ hasText: paginationParticipantId });
  await expect(paginationParticipant.getByRole("cell").nth(1)).toHaveText("4");
  await page.getByLabel("Filter by event").selectOption(eventId);
  await expect(page.getByRole("row").filter({ hasText: eventName })).toHaveCount(2);

  await page.getByRole("link", { name: "Events", exact: true }).click();
  const finalEventRow = page.getByRole("row").filter({ hasText: eventName });
  await finalEventRow.getByRole("button", { name: "Close" }).click();
  await expect(finalEventRow.getByText("Closed")).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await finalEventRow.getByRole("button", { name: "Delete" }).click();
  await expect(finalEventRow).toHaveCount(0);

  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Check server connection" }).click();
  await expect(page.getByText("Available")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
  expect(overflow).toBe(false);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { name: "Admin sign in" })).toBeVisible();
  expect(browserErrors).toEqual([]);
});
