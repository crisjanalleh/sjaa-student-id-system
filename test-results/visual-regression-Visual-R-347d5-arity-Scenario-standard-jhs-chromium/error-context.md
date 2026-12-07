# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: visual-regression.test.ts >> Visual Regression - ID Card Renderer Parity >> Scenario: standard-jhs
- Location: tests\visual-regression.test.ts:58:5

# Error details

```
Error: Front visual diff too high: 25.30% (max 2%)
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic [ref=e2]:
    - heading "Visual Regression Test - SJAA ID Card" [level=1] [ref=e3]
    - generic [ref=e4]:
      - text: "Scenario:"
      - combobox [ref=e5]:
        - option "standard-jhs" [selected]
        - option "standard-shs"
        - option "long-name"
        - option "long-address"
        - option "no-photo"
        - option "with-photo"
        - option "no-principal-sig"
        - option "with-principal-sig"
        - option "no-validation"
        - option "first-sem"
        - option "second-sem"
        - option "both-sem"
      - text: Loading...
    - generic [ref=e6]:
      - generic [ref=e7]:
        - heading "Legacy Renderer (legacy=true)" [level=2] [ref=e8]
        - generic "ID card front" [ref=e10]:
          - img "San Jose Adventist Academy logo" [ref=e11]
          - img [aria-hidden]:
            - generic:
              - generic: SAN JOSE ADVENTIST
              - generic: ACADEMY INC.
            - generic: “The school that trains for service.”
            - generic:
              - generic: V. Mariano St., San Roque 2, San Jose, Occ. Mindoro
              - generic: "Tel. No.: (043) 491 - 2579"
              - generic: "Email Address: sjaa_sjaes@yahoo.com"
            - generic: JUNIOR HIGH SCHOOL
          - img "Student" [ref=e13]
          - generic [ref=e14]: DELA CRUZ, JUAN A. JR.
          - generic [ref=e15]:
            - generic [ref=e16]: "LRN:"
            - generic [ref=e17]: "123456789012"
          - generic [ref=e18]: Student Signature
        - generic "ID card back" [ref=e21]:
          - img [aria-hidden]:
            - generic: ESC
          - img [aria-hidden]:
            - generic:
              - generic: In case of emergency or loss of this
              - generic: "School ID, PLEASE CONTACT:"
          - generic:
            - strong [ref=e26]: Maria S. Dela Cruz
            - generic [ref=e27]: Mabini, San Jose, Occidental Mindoro
            - generic [ref=e32]: 0917 123 4567
          - heading "VALIDATION:" [level=3] [ref=e36]
          - table [ref=e37]:
            - rowgroup [ref=e38]:
              - row [ref=e39]:
                - columnheader [ref=e40]
                - columnheader "First Sem" [ref=e41]
                - columnheader "Second Sem" [ref=e42]
            - rowgroup [ref=e43]:
              - row [ref=e44]:
                - rowheader "2023 - 2024" [ref=e45]
                - cell [ref=e46]
                - cell [ref=e47]
              - row [ref=e48]:
                - rowheader "2024 - 2025" [ref=e49]
                - cell [ref=e50]
                - cell [ref=e51]
              - row [ref=e52]:
                - rowheader "2025 - 2026" [ref=e53]
                - cell [ref=e54]
                - cell [ref=e55]
              - row [ref=e56]:
                - rowheader "2026 - 2027" [ref=e57]
                - cell [ref=e58]
                - cell [ref=e59]
          - generic [ref=e60]:
            - strong [ref=e61]: Dr. Ana Reyes
            - generic [ref=e62]: School Principal
      - generic [ref=e63]:
        - heading "Document Renderer (legacy=false)" [level=2] [ref=e64]
        - generic "ID card front" [ref=e66]:
          - img [ref=e67]:
            - generic [ref=e76]: SAN JOSE ADVENTIST
            - generic [ref=e77]: ACADEMY INC.
            - generic [ref=e78]: "\"The school that trains for service.\""
            - generic [ref=e79]: V. Mariano St., San Roque 2, San Jose, Occ. Mindoro
            - generic [ref=e80]: "Tel. No.: (043) 491 - 2579"
            - generic [ref=e81]: "Email Address: sjaa_sjaes@yahoo.com"
            - generic [ref=e82]: JUNIOR HIGH SCHOOL
            - generic [ref=e83]: Student Signature
            - generic [ref=e88]: "LRN:"
            - generic [ref=e90]: DELA CRUZ, JUAN A. JR.
            - generic [ref=e92]: "123456789012"
          - img "San Jose Adventist Academy logo" [ref=e94]
        - generic "ID card back" [ref=e96]:
          - img [ref=e97]:
            - generic [ref=e106]: In case of emergency or loss of this
            - generic [ref=e107]: "School ID, PLEASE CONTACT:"
            - generic [ref=e108]: "VALIDATION:"
            - generic [ref=e110]: ESC
            - generic [ref=e120]: Maria S. Dela Cruz
            - generic [ref=e122]: Mabini, San Jose, Occidental Mindoro
            - generic [ref=e124]: 0917 123 4567
            - generic [ref=e126]:
              - generic [ref=e129]: 1st Sem
              - generic [ref=e130]: 2nd Sem
              - generic [ref=e131]: 2023 - 2024
              - generic [ref=e134]: 2024 - 2025
              - generic [ref=e136]: 2025 - 2026
              - generic [ref=e138]: 2026 - 2027
            - generic [ref=e140]: Dr. Ana Reyes
            - generic [ref=e142]: School Principal
  - button "Open Next.js Dev Tools" [ref=e149] [cursor=pointer]
  - alert [ref=e153]
```

# Test source

```ts
  29  | 
  30  | function savePng(buffer: Buffer, filepath: string) {
  31  |   fs.writeFileSync(filepath, buffer);
  32  | }
  33  | 
  34  | function loadPng(filepath: string): PNG {
  35  |   const buffer = fs.readFileSync(filepath);
  36  |   return PNG.sync.read(buffer);
  37  | }
  38  | 
  39  | function compareImages(img1: PNG, img2: PNG, diffPath: string): { diffPixels: number; totalPixels: number; diffPercent: number } {
  40  |   const { width, height } = img1;
  41  |   const diff = new PNG({ width, height });
  42  |   const diffPixels = pixelmatch(img1.data, img2.data, diff.data, width, height, {
  43  |     threshold: 0.1,
  44  |     includeAA: true,
  45  |     alpha: 0.1,
  46  |   });
  47  |   savePng(PNG.sync.write(diff), diffPath);
  48  |   const totalPixels = width * height;
  49  |   return { diffPixels, totalPixels, diffPercent: (diffPixels / totalPixels) * 100 };
  50  | }
  51  | 
  52  | test.describe("Visual Regression - ID Card Renderer Parity", () => {
  53  |   test.beforeAll(async () => {
  54  |     ensureDir(OUTPUT_DIR);
  55  |   });
  56  | 
  57  |   for (const scenario of SCENARIOS) {
  58  |     test(`Scenario: ${scenario}`, async ({ page }) => {
  59  |       await page.goto(`http://localhost:3000/admin/visual-regression`, { waitUntil: "networkidle" });
  60  | 
  61  |       // Select scenario
  62  |       await page.selectOption("select", scenario);
  63  |       
  64  |       // Wait for both renderers to load
  65  |       await page.waitForFunction(() => {
  66  |         const legacyFront = document.getElementById("legacy-front");
  67  |         const documentFront = document.getElementById("document-front");
  68  |         return legacyFront && documentFront;
  69  |       }, { timeout: 10000 });
  70  | 
  71  |       // Wait for fonts to load
  72  |       await page.evaluate(() => document.fonts.ready);
  73  | 
  74  |       // Additional wait for images
  75  |       await page.waitForTimeout(1000);
  76  | 
  77  |       // Capture legacy front
  78  |       const legacyFront = page.locator("#legacy-front .id-card");
  79  |       await expect(legacyFront).toBeVisible();
  80  |       const legacyFrontScreenshot = await legacyFront.screenshot({ animations: "disabled" });
  81  | 
  82  |       // Capture legacy back
  83  |       const legacyBack = page.locator("#legacy-back .id-card");
  84  |       await expect(legacyBack).toBeVisible();
  85  |       const legacyBackScreenshot = await legacyBack.screenshot({ animations: "disabled" });
  86  | 
  87  |       // Capture document front
  88  |       const documentFront = page.locator("#document-front .id-card");
  89  |       await expect(documentFront).toBeVisible();
  90  |       const documentFrontScreenshot = await documentFront.screenshot({ animations: "disabled" });
  91  | 
  92  |       // Capture document back
  93  |       const documentBack = page.locator("#document-back .id-card");
  94  |       await expect(documentBack).toBeVisible();
  95  |       const documentBackScreenshot = await documentBack.screenshot({ animations: "disabled" });
  96  | 
  97  |       // Save screenshots
  98  |       const legacyFrontPath = path.join(OUTPUT_DIR, `${scenario}-legacy-front.png`);
  99  |       const legacyBackPath = path.join(OUTPUT_DIR, `${scenario}-legacy-back.png`);
  100 |       const documentFrontPath = path.join(OUTPUT_DIR, `${scenario}-document-front.png`);
  101 |       const documentBackPath = path.join(OUTPUT_DIR, `${scenario}-document-back.png`);
  102 |       const diffFrontPath = path.join(OUTPUT_DIR, `${scenario}-diff-front.png`);
  103 |       const diffBackPath = path.join(OUTPUT_DIR, `${scenario}-diff-back.png`);
  104 | 
  105 |       savePng(legacyFrontScreenshot, legacyFrontPath);
  106 |       savePng(legacyBackScreenshot, legacyBackPath);
  107 |       savePng(documentFrontScreenshot, documentFrontPath);
  108 |       savePng(documentBackScreenshot, documentBackPath);
  109 | 
  110 |       // Compare front
  111 |       const legacyFrontImg = loadPng(legacyFrontPath);
  112 |       const documentFrontImg = loadPng(documentFrontPath);
  113 |       const frontDiff = compareImages(legacyFrontImg, documentFrontImg, diffFrontPath);
  114 | 
  115 |       // Compare back
  116 |       const legacyBackImg = loadPng(legacyBackPath);
  117 |       const documentBackImg = loadPng(documentBackPath);
  118 |       const backDiff = compareImages(legacyBackImg, documentBackImg, diffBackPath);
  119 | 
  120 |       console.log(`\n${scenario}:`);
  121 |       console.log(`  Front: ${frontDiff.diffPixels}/${frontDiff.totalPixels} pixels differ (${frontDiff.diffPercent.toFixed(2)}%)`);
  122 |       console.log(`  Back:  ${backDiff.diffPixels}/${backDiff.totalPixels} pixels differ (${backDiff.diffPercent.toFixed(2)}%)`);
  123 | 
  124 |       // Thresholds: allow small differences due to anti-aliasing, but flag structural differences
  125 |       // These thresholds should be tightened once baseline is established
  126 |       const MAX_DIFF_PERCENT = 2.0; // 2% tolerance for anti-aliasing differences
  127 | 
  128 |       if (frontDiff.diffPercent > MAX_DIFF_PERCENT) {
> 129 |         throw new Error(`Front visual diff too high: ${frontDiff.diffPercent.toFixed(2)}% (max ${MAX_DIFF_PERCENT}%)`);
      |               ^ Error: Front visual diff too high: 25.30% (max 2%)
  130 |       }
  131 |       if (backDiff.diffPercent > MAX_DIFF_PERCENT) {
  132 |         throw new Error(`Back visual diff too high: ${backDiff.diffPercent.toFixed(2)}% (max ${MAX_DIFF_PERCENT}%)`);
  133 |       }
  134 |     });
  135 |   }
  136 | });
```