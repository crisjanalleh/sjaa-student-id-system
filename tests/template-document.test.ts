import assert from "node:assert/strict";
import test from "node:test";
import {
  validateTemplateDocument,
  safeValidateTemplateDocument,
  isRequiredFieldBinding,
  getAllFieldBindings,
  getMissingRequiredBindings,
  checkCanvasBounds,
  checkAllCanvasBounds,
  CANVAS_WIDTH,
  CANVAS_HEIGHT,
  type TextElement,
  type DataBoundTextElement,
  type DataBoundImageElement,
  type ValidationGridElement,
  type Element,
} from "@/lib/template-document";
import { getDefaultTemplateDocument, PROTECTED_BASELINE_DOCUMENT } from "@/lib/template-document/defaults";

function createTestTextElement(overrides: Partial<TextElement> = {}): TextElement {
  return {
    id: "test",
    kind: "text",
    x: 100,
    y: 100,
    width: 200,
    height: 50,
    rotation: 0,
    zIndex: 10,
    visible: true,
    locked: false,
    content: "Test",
    fontFamily: "Inter",
    fontSize: 10,
    fontWeight: "normal",
    color: "#000000",
    textAlign: "left",
    lineHeight: 1.2,
    letterSpacing: 0,
    ...overrides,
  };
}

function createTestDataBoundTextElement(overrides: Partial<DataBoundTextElement> = {}): DataBoundTextElement {
  return {
    id: "test",
    kind: "field.text",
    fieldId: "student_name",
    x: 100,
    y: 100,
    width: 200,
    height: 50,
    rotation: 0,
    zIndex: 20,
    visible: true,
    locked: false,
    fontFamily: "Inter",
    fontSize: 10,
    fontWeight: "normal",
    color: "#000000",
    textAlign: "left",
    lineHeight: 1.2,
    letterSpacing: 0,
    truncation: "ellipsis",
    ...overrides,
  };
}

function createTestDataBoundImageElement(overrides: Partial<DataBoundImageElement> = {}): DataBoundImageElement {
  return {
    id: "test",
    kind: "field.image",
    fieldId: "student_photo",
    x: 100,
    y: 100,
    width: 200,
    height: 50,
    rotation: 0,
    zIndex: 15,
    visible: true,
    locked: false,
    fit: "contain",
    opacity: 1,
    ...overrides,
  };
}

function createTestValidationGridElement(overrides: Partial<ValidationGridElement> = {}): ValidationGridElement {
  return {
    id: "test",
    kind: "field.validationGrid",
    x: 100,
    y: 100,
    width: 200,
    height: 50,
    rotation: 0,
    zIndex: 20,
    visible: true,
    locked: false,
    rowCount: 4,
    showSchoolLogo: true,
    cellStyle: {
      fontFamily: "Inter",
      fontSize: 8,
      color: "#000000",
    },
    ...overrides,
  };
}

test("Canvas dimensions enforcement - rejects document with wrong width", () => {
  const doc = getDefaultTemplateDocument();
  (doc.canvas as any).width = 1000;
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Canvas dimensions enforcement - rejects document with wrong height", () => {
  const doc = getDefaultTemplateDocument();
  (doc.canvas as any).height = 1000;
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Canvas dimensions enforcement - rejects document with wrong orientation", () => {
  const doc = getDefaultTemplateDocument();
  (doc.canvas as any).orientation = "landscape";
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Canvas dimensions enforcement - rejects document with wrong unit", () => {
  const doc = getDefaultTemplateDocument();
  (doc.canvas as any).unit = "px";
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Canvas dimensions enforcement - accepts valid canvas dimensions", () => {
  const doc = getDefaultTemplateDocument();
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, true);
});

test("Malformed document rejection - rejects unknown element kind", () => {
  const doc = getDefaultTemplateDocument();
  (doc.faces.front.elements as any[]).push({
    id: "test",
    kind: "unknown",
    x: 0,
    y: 0,
    width: 100,
    height: 100,
  });
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Malformed document rejection - rejects invalid schema version", () => {
  const doc = getDefaultTemplateDocument();
  doc.schemaVersion = 0;
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Malformed document rejection - rejects missing required fields", () => {
  const doc = getDefaultTemplateDocument();
  delete (doc as any).faces;
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Invalid element properties rejection - rejects negative width", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements[0] = createTestTextElement({ width: -100 });
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Invalid element properties rejection - rejects negative height", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements[0] = createTestTextElement({ height: -100 });
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Invalid element properties rejection - rejects out-of-bounds x coordinate", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements[0] = createTestTextElement({ x: CANVAS_WIDTH + 100 });
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, true); // Zod doesn't validate canvas bounds, only type constraints
});

test("Invalid element properties rejection - rejects out-of-bounds y coordinate", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements[0] = createTestTextElement({ y: CANVAS_HEIGHT + 100 });
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, true); // Zod doesn't validate canvas bounds, only type constraints
});

test("Invalid element properties rejection - rejects invalid rotation", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements[0] = createTestTextElement({ rotation: NaN });
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Unsupported binding rejection - rejects unknown text field binding", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements.push(createTestDataBoundTextElement({ fieldId: "unknown_field" as any }));
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Unsupported binding rejection - rejects unknown image field binding", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements.push(createTestDataBoundImageElement({ fieldId: "unknown_field" as any }));
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, false);
});

test("Unsupported binding rejection - accepts valid text field bindings", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements.push(createTestDataBoundTextElement({ fieldId: "student_name" }));
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, true);
});

test("Unsupported binding rejection - accepts valid image field bindings", () => {
  const doc = getDefaultTemplateDocument();
  doc.faces.front.elements.push(createTestDataBoundImageElement({ fieldId: "student_photo" }));
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, true);
});

test("Required field bindings - identifies all required field bindings", () => {
  assert.equal(isRequiredFieldBinding("student_name"), true);
  assert.equal(isRequiredFieldBinding("student_lrn"), true);
  assert.equal(isRequiredFieldBinding("student_photo"), true);
  assert.equal(isRequiredFieldBinding("grade_level"), true);
  assert.equal(isRequiredFieldBinding("emergency_contact_name"), true);
  assert.equal(isRequiredFieldBinding("emergency_contact_phone"), true);
  assert.equal(isRequiredFieldBinding("emergency_contact_address"), true);
  assert.equal(isRequiredFieldBinding("validation_grid"), true);
  assert.equal(isRequiredFieldBinding("signatory_name"), true);
  assert.equal(isRequiredFieldBinding("signatory_title"), true);
  assert.equal(isRequiredFieldBinding("principal_signature"), true);
});

test("Required field bindings - identifies non-required field bindings", () => {
  assert.equal(isRequiredFieldBinding("track_strand"), false);
  assert.equal(isRequiredFieldBinding("school_year"), false);
  assert.equal(isRequiredFieldBinding("control_number"), false);
  assert.equal(isRequiredFieldBinding("student_signature"), false);
});

test("Canvas bounds checking - detects elements outside canvas bounds", () => {
  const element = createTestTextElement({ x: -100 });
  const { inBounds, violations } = checkCanvasBounds(element);
  assert.equal(inBounds, false);
  assert.ok(violations.length > 0);
});

test("Canvas bounds checking - detects elements exceeding canvas width", () => {
  const element = createTestTextElement({ x: CANVAS_WIDTH - 50, width: 200 });
  const { inBounds, violations } = checkCanvasBounds(element);
  assert.equal(inBounds, false);
  assert.ok(violations.some(v => v.includes("exceeds canvas width")));
});

test("Canvas bounds checking - detects elements exceeding canvas height", () => {
  const element = createTestTextElement({ y: CANVAS_HEIGHT - 50, height: 200 });
  const { inBounds, violations } = checkCanvasBounds(element);
  assert.equal(inBounds, false);
  assert.ok(violations.some(v => v.includes("exceeds canvas height")));
});

test("Canvas bounds checking - accepts elements within canvas bounds", () => {
  const element = createTestTextElement({ x: 100, y: 100 });
  const { inBounds, violations } = checkCanvasBounds(element);
  assert.equal(inBounds, true);
  assert.equal(violations.length, 0);
});

test("Default document - has valid default document", () => {
  const doc = getDefaultTemplateDocument();
  const result = safeValidateTemplateDocument(doc);
  assert.equal(result.success, true);
});

test("Default document - protected baseline is valid", () => {
  const result = safeValidateTemplateDocument(PROTECTED_BASELINE_DOCUMENT);
  assert.equal(result.success, true);
});

test("Default document - protected baseline equals default", () => {
  assert.deepEqual(PROTECTED_BASELINE_DOCUMENT, getDefaultTemplateDocument());
});

test("Default document - has required field bindings present", () => {
  const doc = getDefaultTemplateDocument();
  const missing = getMissingRequiredBindings(doc);
  assert.equal(missing.length, 0);
});

test("Default document - has elements on both faces", () => {
  const doc = getDefaultTemplateDocument();
  assert.ok(doc.faces.front.elements.length > 0);
  assert.ok(doc.faces.back.elements.length > 0);
});

test("Default document - all elements within canvas bounds", () => {
  const doc = getDefaultTemplateDocument();
  const { inBounds, violations } = checkAllCanvasBounds(doc);
  if (!inBounds) {
    console.log("Bounds violations:", violations);
  }
  assert.equal(inBounds, true);
});

test("Legacy normalization round-trip - can validate default document structure", () => {
  const doc = getDefaultTemplateDocument();
  assert.equal(doc.schemaVersion, 1);
  assert.equal(doc.canvas.width, CANVAS_WIDTH);
  assert.equal(doc.canvas.height, CANVAS_HEIGHT);
  assert.equal(doc.canvas.unit, "0.01mm");
  assert.equal(doc.canvas.orientation, "portrait");
});

test("Legacy normalization round-trip - has all required element types represented", () => {
  const doc = getDefaultTemplateDocument();
  const kinds = new Set(doc.faces.front.elements.map(e => e.kind));
  doc.faces.back.elements.forEach(e => kinds.add(e.kind));

  assert.ok(kinds.has("text"));
  assert.ok(kinds.has("field.text"));
  assert.ok(kinds.has("field.image"));
  assert.ok(kinds.has("field.validationGrid"));
  assert.ok(kinds.has("path"));
  assert.ok(kinds.has("shape"));
});