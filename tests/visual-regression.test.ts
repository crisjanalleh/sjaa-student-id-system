import { test, expect } from "@playwright/test";
import pixelmatch from "pixelmatch";
import { PNG } from "pngjs";
import fs from "fs";
import path from "path";

const SCENARIOS = [
  "standard-jhs",
  "standard-shs",
  "long-name",
  "long-address",
  "no-photo",
  "with-photo",
  "no-principal-sig",
  "with-principal-sig",
  "no-validation",
  "first-sem",
  "second-sem",
  "both-sem",
];

const OUTPUT_DIR = path.join(process.cwd(), "test-results", "visual-regression");

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function savePng(buffer: Buffer, filepath: string) {
  fs.writeFileSync(filepath, buffer);
}

function loadPng(filepath: string): PNG {
  const buffer = fs.readFileSync(filepath);
  return PNG.sync.read(buffer);
}

function compareImages(img1: PNG, img2: PNG, diffPath: string): { diffPixels: number; totalPixels: number; diffPercent: number } {
  const { width, height } = img1;
  const diff = new PNG({ width, height });
  const diffPixels = pixelmatch(img1.data, img2.data, diff.data, width, height, {
    threshold: 0.1,
    includeAA: true,
    alpha: 0.1,
  });
  savePng(PNG.sync.write(diff), diffPath);
  const totalPixels = width * height;
  return { diffPixels, totalPixels, diffPercent: (diffPixels / totalPixels) * 100 };
}

test.describe("Visual Regression - ID Card Renderer Parity", () => {
  test.beforeAll(async () => {
    ensureDir(OUTPUT_DIR);
  });

  for (const scenario of SCENARIOS) {
    test(`Scenario: ${scenario}`, async ({ page }) => {
      await page.goto(`http://localhost:3000/admin/visual-regression`, { waitUntil: "networkidle" });

      // Select scenario
      await page.selectOption("select", scenario);
      
      // Wait for both renderers to load
      await page.waitForFunction(() => {
        const legacyFront = document.getElementById("legacy-front");
        const documentFront = document.getElementById("document-front");
        return legacyFront && documentFront;
      }, { timeout: 10000 });

      // Wait for fonts to load
      await page.evaluate(() => document.fonts.ready);

      // Additional wait for images
      await page.waitForTimeout(1000);

      // Capture legacy front
      const legacyFront = page.locator("#legacy-front .id-card");
      await expect(legacyFront).toBeVisible();
      const legacyFrontScreenshot = await legacyFront.screenshot({ animations: "disabled" });

      // Capture legacy back
      const legacyBack = page.locator("#legacy-back .id-card");
      await expect(legacyBack).toBeVisible();
      const legacyBackScreenshot = await legacyBack.screenshot({ animations: "disabled" });

      // Capture document front
      const documentFront = page.locator("#document-front .id-card");
      await expect(documentFront).toBeVisible();
      const documentFrontScreenshot = await documentFront.screenshot({ animations: "disabled" });

      // Capture document back
      const documentBack = page.locator("#document-back .id-card");
      await expect(documentBack).toBeVisible();
      const documentBackScreenshot = await documentBack.screenshot({ animations: "disabled" });

      // Save screenshots
      const legacyFrontPath = path.join(OUTPUT_DIR, `${scenario}-legacy-front.png`);
      const legacyBackPath = path.join(OUTPUT_DIR, `${scenario}-legacy-back.png`);
      const documentFrontPath = path.join(OUTPUT_DIR, `${scenario}-document-front.png`);
      const documentBackPath = path.join(OUTPUT_DIR, `${scenario}-document-back.png`);
      const diffFrontPath = path.join(OUTPUT_DIR, `${scenario}-diff-front.png`);
      const diffBackPath = path.join(OUTPUT_DIR, `${scenario}-diff-back.png`);

      savePng(legacyFrontScreenshot, legacyFrontPath);
      savePng(legacyBackScreenshot, legacyBackPath);
      savePng(documentFrontScreenshot, documentFrontPath);
      savePng(documentBackScreenshot, documentBackPath);

      // Compare front
      const legacyFrontImg = loadPng(legacyFrontPath);
      const documentFrontImg = loadPng(documentFrontPath);
      const frontDiff = compareImages(legacyFrontImg, documentFrontImg, diffFrontPath);

      // Compare back
      const legacyBackImg = loadPng(legacyBackPath);
      const documentBackImg = loadPng(documentBackPath);
      const backDiff = compareImages(legacyBackImg, documentBackImg, diffBackPath);

      console.log(`\n${scenario}:`);
      console.log(`  Front: ${frontDiff.diffPixels}/${frontDiff.totalPixels} pixels differ (${frontDiff.diffPercent.toFixed(2)}%)`);
      console.log(`  Back:  ${backDiff.diffPixels}/${backDiff.totalPixels} pixels differ (${backDiff.diffPercent.toFixed(2)}%)`);

      // Thresholds: allow small differences due to anti-aliasing, but flag structural differences
      // These thresholds should be tightened once baseline is established
      const MAX_DIFF_PERCENT = 2.0; // 2% tolerance for anti-aliasing differences

      if (frontDiff.diffPercent > MAX_DIFF_PERCENT) {
        throw new Error(`Front visual diff too high: ${frontDiff.diffPercent.toFixed(2)}% (max ${MAX_DIFF_PERCENT}%)`);
      }
      if (backDiff.diffPercent > MAX_DIFF_PERCENT) {
        throw new Error(`Back visual diff too high: ${backDiff.diffPercent.toFixed(2)}% (max ${MAX_DIFF_PERCENT}%)`);
      }
    });
  }
});