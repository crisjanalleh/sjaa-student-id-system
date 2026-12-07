import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import type { AdminTemplateConfig, CardValidationSnapshot } from "../src/db/schema";
import type { IdCardData } from "../src/lib/id-card-data";
import { DEFAULT_CARD_DESIGN } from "../src/lib/card-design";
import { deriveDocumentFromTemplate } from "../src/lib/template-document/compat";
import { getDefaultTemplateDocument } from "../src/lib/template-document/defaults";
import {
  validateTemplateDocument,
  checkAllCanvasBounds,
  type TemplateDocument,
} from "../src/lib/template-document";
import {
  renderDocumentFace,
  DocumentFaceSvg,
} from "../src/components/id-card-document-renderer";

const SAMPLE_DATA: IdCardData = {
  controlNo: "SJAA-26-SAMPLE",
  studentIdNumber: "123456789012",
  fullNameLine: "DELA CRUZ, JUAN A. JR.",
  gradeLevel: "Grade 11",
  trackStrand: "STEM — Science, Technology, Engineering and Mathematics",
  emergencyContactName: "Maria S. Dela Cruz",
  emergencyContactPhone: "0917 123 4567",
  address: "Mabini, San Jose, Occidental Mindoro",
  studentSignatureDataUrl: null,
};

function makeTemplate(overrides: Partial<AdminTemplateConfig> = {}): AdminTemplateConfig {
  return {
    schoolYear: "2026-2027",
    orientation: "portrait",
    showTrackStrand: true,
    showEmergencyContact: true,
    signatoryName: "Dr. Ana Reyes",
    signatoryTitle: "School Principal",
    designSettings: { ...DEFAULT_CARD_DESIGN },
    documentSchemaVersion: 1,
    ...overrides,
  };
}

function renderFace(
  document: TemplateDocument,
  face: "front" | "back",
  data: IdCardData = SAMPLE_DATA,
  template: AdminTemplateConfig = makeTemplate(),
  validations: readonly CardValidationSnapshot[] = [],
  photoUrl?: string | null,
  legacyValidationOutput = false
): string {
  return renderToStaticMarkup(
    renderDocumentFace(
      document,
      face,
      data,
      validations,
      template,
      photoUrl,
      legacyValidationOutput
    )
  );
}

function firstValidation(schoolYear: string): CardValidationSnapshot {
  return {
    academicTermId: 1,
    schoolYear,
    semester: "first",
    status: "validated",
    source: "digital",
    physicalValidatedOn: null,
  };
}

test("renderer - front face renders a locked-viewBox CR80 SVG", () => {
  const doc = getDefaultTemplateDocument();
  const html = renderFace(doc, "front");
  assert.match(html, /viewBox="0 0 53\.98 85\.6"/);
  assert.match(html, /data-document-face="front"/);
  assert.match(html, /data-schema-version="1"/);
});

test("renderer - back face renders a locked-viewBox CR80 SVG", () => {
  const doc = getDefaultTemplateDocument();
  const html = renderFace(doc, "back");
  assert.match(html, /viewBox="0 0 53\.98 85\.6"/);
  assert.match(html, /data-document-face="back"/);
});

test("renderer - renders every supported element kind from the default document", () => {
  const doc = getDefaultTemplateDocument();
  const kinds = new Set<string>();
  for (const face of [doc.faces.front, doc.faces.back]) {
    for (const element of face.elements) kinds.add(element.kind);
  }
  // Every discriminated element type the renderer supports must appear in the
  // default document and produce output without throwing.
  assert.ok(kinds.has("text"));
  assert.ok(kinds.has("field.text"));
  assert.ok(kinds.has("field.image"));
  assert.ok(kinds.has("field.validationGrid"));
  assert.ok(kinds.has("path"));
  assert.ok(kinds.has("shape"));

  const front = renderFace(doc, "front");
  const back = renderFace(doc, "back");
  // text + field.text content
  assert.match(front, /SAN JOSE ADVENTIST/);
  assert.match(front, /DELA CRUZ, JUAN A\. JR\./);
  // path + shape primitives produced
  assert.match(front, /<path/);
  assert.match(front, /<rect/);
  // validation grid on the back
  assert.match(back, /VALIDATION|First Sem/);
});

test("renderer - dynamic text fields resolve from IdCardData and template", () => {
  const doc = getDefaultTemplateDocument();
  const html = renderFace(doc, "front", SAMPLE_DATA, makeTemplate());
  assert.match(html, /DELA CRUZ, JUAN A\. JR\./); // student_name
  assert.match(html, /123456789012/); // student_lrn
  const back = renderFace(doc, "back", SAMPLE_DATA, makeTemplate());
  assert.match(back, /Maria S\. Dela Cruz/); // emergency_contact_name
  assert.match(back, /0917 123 4567/); // emergency_contact_phone
  assert.match(back, /Mabini, San Jose/); // emergency_contact_address
  assert.match(back, /Dr\. Ana Reyes/); // signatory_name
  assert.match(back, /School Principal/); // signatory_title
});

test("renderer - dynamic image fields resolve photo and signatures", () => {
  const doc = getDefaultTemplateDocument();
  const withPhoto = renderFace(doc, "front", SAMPLE_DATA, makeTemplate(), [], "/api/photo");
  assert.match(withPhoto, /href="\/api\/photo"/);

  const signedData: IdCardData = {
    ...SAMPLE_DATA,
    studentSignatureDataUrl: "data:image/png;base64,AAAA",
  };
  const signedTemplate = makeTemplate({
    designSettings: {
      ...DEFAULT_CARD_DESIGN,
      signatorySignature: "data:image/png;base64,BBBB",
    },
  });
  const front = renderFace(doc, "front", signedData, signedTemplate, [], null);
  assert.match(front, /data:image\/png;base64,AAAA/); // student signature
  const back = renderFace(doc, "back", signedData, signedTemplate, [], null);
  assert.match(back, /data:image\/png;base64,BBBB/); // principal signature
});

test("renderer - validation grid reflects current validation states", () => {
  const doc = getDefaultTemplateDocument();
  const none = renderFace(doc, "back", SAMPLE_DATA, makeTemplate(), []);
  const first = renderFace(doc, "back", SAMPLE_DATA, makeTemplate(), [
    firstValidation("2026-2027"),
  ]);
  // With no marks, no logo image markers appear in the grid body; with a
  // validated first semester, at least one marker image is rendered.
  const markerCount = (html: string) => (html.match(/data:image\/svg\+xml/g) ?? []).length;
  assert.ok(markerCount(first) > markerCount(none));
});

test("renderer - legacyValidationOutput forces the first row first semester", () => {
  const doc = getDefaultTemplateDocument();
  const normal = renderFace(doc, "back", SAMPLE_DATA, makeTemplate(), [], null, false);
  const legacy = renderFace(doc, "back", SAMPLE_DATA, makeTemplate(), [], null, true);
  const markerCount = (html: string) => (html.match(/data:image\/svg\+xml/g) ?? []).length;
  assert.ok(markerCount(legacy) > markerCount(normal));
});

test("renderer - CardDesignSettings compatibility overlay is applied", () => {
  const base = makeTemplate();
  const scaled = makeTemplate({
    designSettings: {
      ...DEFAULT_CARD_DESIGN,
      nameFontSize: 14,
      nameOffsetX: 2,
      nameOffsetY: -1,
      photoScale: 1.25,
      signatoryScale: 1.5,
    },
  });
  const baseDoc = deriveDocumentFromTemplate(base);
  const scaledDoc = deriveDocumentFromTemplate(scaled);

  const baseName = baseDoc.faces.front.elements.find(
    (e) => e.kind === "field.text" && e.fieldId === "student_name"
  );
  const scaledName = scaledDoc.faces.front.elements.find(
    (e) => e.kind === "field.text" && e.fieldId === "student_name"
  );
  assert.ok(baseName && scaledName);
  assert.ok(baseName.kind === "field.text" && scaledName.kind === "field.text");
  // The legacy nameFontSize is a CSS pixel value; the document stores font
  // sizes in canonical 0.01 mm, so 14px converts to round(14 * 25.4/96 * 100).
  assert.equal(scaledName.fontSize, Math.round(14 * (25.4 / 96) * 100));
  assert.ok(scaledName.x > baseName.x);
  assert.ok(scaledName.y < baseName.y);

  const basePhoto = baseDoc.faces.front.elements.find(
    (e) => e.kind === "field.image" && e.id === "front_photo"
  );
  const scaledPhoto = scaledDoc.faces.front.elements.find(
    (e) => e.kind === "field.image" && e.id === "front_photo"
  );
  assert.ok(basePhoto && scaledPhoto);
  assert.ok(basePhoto.kind === "field.image" && scaledPhoto.kind === "field.image");
  assert.ok(scaledPhoto.width > basePhoto.width);

  const baseSig = baseDoc.faces.back.elements.find(
    (e) => e.kind === "field.image" && e.fieldId === "principal_signature"
  );
  const scaledSig = scaledDoc.faces.back.elements.find(
    (e) => e.kind === "field.image" && e.fieldId === "principal_signature"
  );
  assert.ok(baseSig && scaledSig);
  assert.ok(scaledSig.width > baseSig.width);
});

test("renderer - overlay never mutates the protected default document", () => {
  const before = JSON.stringify(getDefaultTemplateDocument());
  deriveDocumentFromTemplate(
    makeTemplate({
      designSettings: { ...DEFAULT_CARD_DESIGN, nameFontSize: 14, photoScale: 1.25 },
    })
  );
  const after = JSON.stringify(getDefaultTemplateDocument());
  assert.equal(after, before);
});

test("renderer - long student name and emergency contact text still render", () => {
  const doc = getDefaultTemplateDocument();
  const longData: IdCardData = {
    ...SAMPLE_DATA,
    fullNameLine: "SUPERCALIFRAGILISTICEXPIALIDOCIOUS, MARY ELIZABETH III",
    emergencyContactName: "Bartholomew Fitzgerald Montgomery-Worthington the Third",
    address:
      "House 42, Block 7, Lot 19, Villa Esperanza Subdivision, Barangay San Roque, San Jose, Occidental Mindoro 5100",
  };
  const front = renderFace(doc, "front", longData);
  const back = renderFace(doc, "back", longData);
  assert.match(front, /SUPERCALIFRAGILISTICEXPIALIDOCIOUS/);
  assert.match(back, /Bartholomew Fitzgerald/);
  assert.match(back, /Villa Esperanza Subdivision/);
});

test("renderer - missing optional values render predictably", () => {
  const doc = getDefaultTemplateDocument();
  const sparse: IdCardData = {
    controlNo: "",
    studentIdNumber: "",
    fullNameLine: "CRUZ, JUAN",
    gradeLevel: "Grade 9",
    trackStrand: null,
    emergencyContactName: "",
    emergencyContactPhone: "",
    address: "",
    studentSignatureDataUrl: null,
  };
  // Does not throw and still renders the school branding + name.
  const front = renderFace(doc, "front", sparse);
  const back = renderFace(doc, "back", sparse);
  assert.match(front, /SAN JOSE ADVENTIST/);
  assert.match(front, /CRUZ, JUAN/);
  assert.match(back, /VALIDATION|First Sem/);
});

test("renderer - JHS and SHS preview scenarios differ in validation rows", () => {
  const doc = getDefaultTemplateDocument();
  const jhs = renderFace(doc, "back", { ...SAMPLE_DATA, gradeLevel: "Grade 9" });
  const shs = renderFace(doc, "back", { ...SAMPLE_DATA, gradeLevel: "Grade 11" });
  // Both render; JHS has 4 validation rows, SHS has 2. The grid draws one
  // header row plus a row per validation year, so the row count differs.
  assert.notEqual(jhs, shs);
});

test("renderer - new snapshots containing a document validate and render", () => {
  const doc = deriveDocumentFromTemplate(makeTemplate());
  const validated = validateTemplateDocument(doc);
  const html = renderFace(validated, "front");
  assert.match(html, /data-schema-version="1"/);
  const bounds = checkAllCanvasBounds(validated);
  assert.equal(bounds.inBounds, true);
});

test("renderer - legacy snapshots without a document use the derived default", () => {
  // A legacy snapshot carries only config; the renderer derives the default
  // document from it (no document is invented into the snapshot itself).
  const legacyConfig = makeTemplate();
  const derived = deriveDocumentFromTemplate(legacyConfig);
  assert.equal(derived.schemaVersion, 1);
  const html = renderFace(derived, "front");
  assert.match(html, /data-document-face="front"/);
});

test("renderer - historical batch isolation after active config change", () => {
  // A batch snapshot frozen at creation keeps its own document; changing the
  // active config afterwards does not alter the frozen snapshot document.
  const frozenConfig = makeTemplate({ signatoryName: "Original Principal" });
  const frozenDoc = deriveDocumentFromTemplate(frozenConfig);
  const frozenHtml = renderFace(frozenDoc, "back", SAMPLE_DATA, frozenConfig);

  const changedActive = makeTemplate({ signatoryName: "New Principal" });
  const changedDoc = deriveDocumentFromTemplate(changedActive);
  const changedHtml = renderFace(changedDoc, "back", SAMPLE_DATA, changedActive);

  assert.match(frozenHtml, /Original Principal/);
  assert.doesNotMatch(frozenHtml, /New Principal/);
  assert.match(changedHtml, /New Principal/);
});

test("renderer - DocumentFaceSvg is exported and renders a face", () => {
  const doc = getDefaultTemplateDocument();
  const html = renderToStaticMarkup(
    createElement(DocumentFaceSvg, {
      document: doc,
      face: "front",
      data: SAMPLE_DATA,
      template: makeTemplate(),
      validations: [],
    })
  );
  assert.match(html, /sjaa-doc-face/);
});

const pxToUnits = (px: number) => Math.round(px * (25.4 / 96) * 100);

test("geometry - front card matches the legacy CSS reference (0.01mm units)", () => {
  const doc = getDefaultTemplateDocument();
  const front = doc.faces.front.elements;
  const byId = (id: string) => front.find((e) => e.id === id)!;

  const photo = byId("front_photo");
  assert.equal(photo.x, 1110); // 11.1mm
  assert.equal(photo.y, 2650); // 26.5mm
  assert.equal(photo.width, 3010); // 30.1mm
  assert.equal(photo.height, 3060); // 30.6mm

  const name = byId("front_name");
  assert.equal(name.x, 90); // 0.9mm
  assert.equal(name.y, 5820); // 58.2mm
  assert.equal(name.width, 5220); // 52.2mm
  assert.equal(name.kind, "field.text");
  if (name.kind === "field.text") {
    assert.equal(name.fontSize, pxToUnits(10.5));
    assert.equal(name.maxLines, 2);
  }

  const lrn = byId("front_lrn_value");
  assert.equal(lrn.y, 6240); // 62.4mm

  const sig = byId("front_student_signature");
  assert.equal(sig.x, 800); // 8mm
  assert.equal(sig.y, 6700); // 67mm
  assert.equal(sig.width, 3800); // 38mm
  assert.equal(sig.height, 1200); // 12mm
});

test("geometry - back card matches the legacy CSS reference and has no grade-level element", () => {
  const doc = getDefaultTemplateDocument();
  const back = doc.faces.back.elements;
  const byId = (id: string) => back.find((e) => e.id === id)!;

  assert.equal(back.some((e) => e.id === "back_grade_level"), false);

  const title = byId("back_validation_title");
  assert.equal(title.y, 4130); // 41.3mm

  const grid = byId("back_validation_grid");
  assert.equal(grid.y, 4570); // 45.7mm
  assert.equal(grid.height, 1760); // 17.6mm (no longer 30mm overlapping the signature)

  const sig = byId("back_principal_signature");
  assert.equal(sig.y, 6460); // 64.6mm

  // The validation grid must end above the principal signature block.
  assert.ok(grid.y + grid.height <= sig.y);
});

test("units - font sizes are stored in canonical 0.01mm, never raw CSS pixels", () => {
  const doc = getDefaultTemplateDocument();
  for (const face of [doc.faces.front, doc.faces.back]) {
    for (const element of face.elements) {
      if (element.kind === "text" || element.kind === "field.text") {
        // A real glyph is at least ~1.5mm (150 units); a raw px value divided
        // by 100 would be < 15 units and effectively invisible.
        assert.ok(element.fontSize >= 150, `${element.id} fontSize ${element.fontSize} is not 0.01mm`);
      }
    }
  }
});

test("units - fixed-width school artwork uses textFit fit", () => {
  const doc = getDefaultTemplateDocument();
  const name1 = doc.faces.front.elements.find((e) => e.id === "front_school_name_1");
  assert.ok(name1 && name1.kind === "text");
  if (name1.kind === "text") {
    assert.equal(name1.textFit, "fit");
    // Legacy uses textAnchor="start" (left-aligned) for all textLength artwork.
    assert.equal(name1.textAlign, "left");
  }
});

test("renderer - fit text emits SVG textLength and natural text uses foreignObject", () => {
  const doc = getDefaultTemplateDocument();
  const front = renderFace(doc, "front");
  // Fixed artwork: textLength + lengthAdjust present.
  assert.match(front, /textLength=/);
  assert.match(front, /lengthAdjust="spacingAndGlyphs"/);
  // Wrapping name: a foreignObject block is emitted.
  assert.match(front, /<foreignObject/);
});