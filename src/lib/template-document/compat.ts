import type { AdminTemplateConfig, CardDesignSettings } from "@/db/schema";
import {
  getDefaultTemplateDocument,
  DEFAULT_TEMPLATE_DOCUMENT,
} from "@/lib/template-document/defaults";
import {
  validateTemplateDocument,
  type TemplateDocument,
  type Element,
  type DataBoundTextElement,
  type DataBoundImageElement,
} from "@/lib/template-document";

/**
 * Phase 2 compatibility overlay.
 *
 * The canonical default document (Phase 1) describes the card geometry. The
 * legacy `CardDesignSettings` (font sizes, offsets, scales) are applied on top
 * of that default here so the document renderer reproduces the exact output of
 * the legacy renderer without persisting a document before the versioning
 * phase. This overlay is intentionally the single place where legacy settings
 * meet the document model; it never mutates the protected baseline.
 */

function mmToUnits(mm: number): number {
  return Math.round(mm * 100);
}

function unitsToMm(units: number): number {
  return units / 100;
}

/**
 * CSS pixel → canonical 0.01 mm units (1px = 25.4/96 mm).
 *
 * The legacy `nameFontSize` is a CSS pixel value (8–14px). The document stores
 * every font size in 0.01 mm, so the legacy pixel value must be converted here
 * rather than being written into the document unchanged (the renderer would
 * otherwise divide it by 100 again).
 */
function pxToUnits(px: number): number {
  return Math.round(px * (25.4 / 96) * 100);
}

function isDataBoundText(element: Element): element is DataBoundTextElement {
  return element.kind === "field.text";
}

function isDataBoundImage(element: Element): element is DataBoundImageElement {
  return element.kind === "field.image";
}

/**
 * Applies the legacy `CardDesignSettings` to a copy of the default document.
 *
 * - `nameFontSize` / `nameOffsetX/Y` affect the front `student_name` field.
 * - `photoScale` / `photoOffsetX/Y` affect the front `student_photo` field.
 * - `detailFontScale` scales the supporting front text (LRN value + signature
 *   label) the same way the legacy renderer does.
 * - `signatoryScale` / `signatoryOffsetX/Y` affect the back `principal_signature`
 *   field.
 * - `signatorySignature` is a data URL resolved at render time, not geometry,
 *   so it is not baked into the document.
 */
export function deriveDocumentFromTemplate(template: AdminTemplateConfig): TemplateDocument {
  const doc = getDefaultTemplateDocument();
  const design: CardDesignSettings = template.designSettings;

  doc.faces.front.elements = doc.faces.front.elements.map((element) =>
    applyFrontDesign(element, design)
  );
  doc.faces.back.elements = doc.faces.back.elements.map((element) =>
    applyBackDesign(element, design)
  );

  return validateTemplateDocument(doc);
}

function applyFrontDesign(element: Element, design: CardDesignSettings): Element {
  if (isDataBoundText(element) && element.fieldId === "student_name") {
    return {
      ...element,
      fontSize: pxToUnits(design.nameFontSize),
      x: element.x + mmToUnits(design.nameOffsetX),
      y: element.y + mmToUnits(design.nameOffsetY),
    };
  }
  if (isDataBoundImage(element) && element.fieldId === "student_photo" && element.id === "front_photo") {
    const scaledWidth = element.width * design.photoScale;
    const scaledHeight = element.height * design.photoScale;
    return {
      ...element,
      width: scaledWidth,
      height: scaledHeight,
      x: element.x + mmToUnits(design.photoOffsetX),
      y: element.y + mmToUnits(design.photoOffsetY),
    };
  }
  if (isDataBoundText(element) && element.fieldId === "student_lrn") {
    return { ...element, fontSize: element.fontSize * design.detailFontScale };
  }
  if (element.kind === "text" && element.id === "front_student_sig_label") {
    return { ...element, fontSize: element.fontSize * design.detailFontScale };
  }
  return element;
}

function applyBackDesign(element: Element, design: CardDesignSettings): Element {
  if (isDataBoundImage(element) && element.fieldId === "principal_signature") {
    const scaledWidth = element.width * design.signatoryScale;
    const scaledHeight = element.height * design.signatoryScale;
    return {
      ...element,
      width: scaledWidth,
      height: scaledHeight,
      x: element.x + mmToUnits(design.signatoryOffsetX),
      y: element.y + mmToUnits(design.signatoryOffsetY),
    };
  }
  return element;
}

/**
 * Returns the protected default document. Used by "restore default" flows and
 * tests; never hand out the shared baseline reference.
 */
export function getDefaultDocumentCopy(): TemplateDocument {
  return JSON.parse(JSON.stringify(DEFAULT_TEMPLATE_DOCUMENT)) as TemplateDocument;
}

export { unitsToMm, mmToUnits };