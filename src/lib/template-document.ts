import { z } from "zod";

export const CANVAS_WIDTH = 5398;
export const CANVAS_HEIGHT = 8560;
export const CANVAS_UNIT = "0.01mm" as const;
export const CANVAS_ORIENTATION = "portrait" as const;

export const CANVAS_SPEC = {
  width: CANVAS_WIDTH,
  height: CANVAS_HEIGHT,
  unit: CANVAS_UNIT,
  orientation: CANVAS_ORIENTATION,
} as const;

export type CanvasSpec = typeof CANVAS_SPEC;

export const TEXT_FIELD_REGISTRY = [
  "student_name",
  "student_lrn",
  "grade_level",
  "track_strand",
  "emergency_contact_name",
  "emergency_contact_phone",
  "emergency_contact_address",
  "signatory_name",
  "signatory_title",
  "school_year",
  "control_number",
] as const;

export const IMAGE_FIELD_REGISTRY = [
  "student_photo",
  "student_signature",
  "principal_signature",
] as const;

export const COMPLEX_FIELD_REGISTRY = [
  "validation_grid",
] as const;

export type TextFieldRegistryKey = (typeof TEXT_FIELD_REGISTRY)[number];
export type ImageFieldRegistryKey = (typeof IMAGE_FIELD_REGISTRY)[number];
export type ComplexFieldRegistryKey = (typeof COMPLEX_FIELD_REGISTRY)[number];

export const REQUIRED_FIELD_BINDINGS: ReadonlySet<TextFieldRegistryKey | ImageFieldRegistryKey | ComplexFieldRegistryKey> = new Set([
  "student_name",
  "student_lrn",
  "student_photo",
  "grade_level",
  "emergency_contact_name",
  "emergency_contact_phone",
  "emergency_contact_address",
  "validation_grid",
  "signatory_name",
  "signatory_title",
  "principal_signature",
]);

export const VALID_FONT_FAMILIES = [
  "Inter",
  "Montserrat",
  "Open Sans",
  "Roboto",
  "Poppins",
  "system-ui",
  "sans-serif",
  "serif",
  "monospace",
  "Cambria",
  "Georgia",
  "'Times New Roman'",
  "Arial",
  "'Arial Rounded MT Bold'",
  "'Trebuchet MS'",
  "Verdana",
  "'Segoe Script'",
  "'Brush Script MT'",
  "Consolas",
] as const;

export type ValidFontFamily = (typeof VALID_FONT_FAMILIES)[number];

const BaseElementSchema = z.object({
  id: z.string().min(1).max(128),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().positive(),
  height: z.number().finite().positive(),
  rotation: z.number().finite().default(0),
  zIndex: z.number().int().default(0),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
});

const TextStyleSchema = z.object({
  fontFamily: z.string().default("Inter"),
  fontSize: z.number().finite().positive().default(10),
  fontWeight: z.union([z.number().int().min(100).max(900), z.enum(["normal", "bold"])]).default("normal"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000"),
  textAlign: z.enum(["left", "center", "right", "justify"]).default("left"),
  lineHeight: z.number().finite().positive().default(1.2),
  letterSpacing: z.number().finite().default(0),
  textTransform: z.enum(["none", "uppercase", "lowercase", "capitalize"]).default("none"),
  fontStyle: z.enum(["normal", "italic", "oblique"]).default("normal"),
  whiteSpace: z.enum(["normal", "nowrap", "pre", "pre-wrap", "pre-line"]).default("normal"),
  /**
   * Text-fit policy.
   * - "natural" (default): the text wraps inside the element box, honouring
   *   maxLines/truncation (rendered with an HTML foreignObject so line-clamp,
   *   overflow-wrap and ellipsis behave exactly like the legacy CSS layout).
   * - "fit": the text is laid out on a single line and stretched/compressed to
   *   exactly the element width (rendered with SVG textLength + lengthAdjust,
   *   matching the legacy fixed-width school-heading/address artwork).
   */
  textFit: z.enum(["natural", "fit"]).default("natural"),
});

const ImageStyleSchema = z.object({
  fit: z.enum(["contain", "cover", "fill"]).default("contain"),
  opacity: z.number().finite().min(0).max(1).default(1),
});

const ShapeStyleSchema = z.object({
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  stroke: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  strokeWidth: z.number().finite().nonnegative().default(1),
  opacity: z.number().finite().min(0).max(1).default(1),
});

const PathStyleSchema = z.object({
  fill: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  stroke: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  strokeWidth: z.number().finite().nonnegative().default(1),
  opacity: z.number().finite().min(0).max(1).default(1),
});

export const TextElementSchema = BaseElementSchema.extend({
  kind: z.literal("text"),
  content: z.string(),
}).merge(TextStyleSchema);

export const ImageElementSchema = BaseElementSchema.extend({
  kind: z.literal("image"),
  assetKey: z.string().min(1),
}).merge(ImageStyleSchema);

export const ShapeElementSchema = BaseElementSchema.extend({
  kind: z.literal("shape"),
  shapeType: z.enum(["rect", "ellipse", "line"]),
}).merge(ShapeStyleSchema);

export const PathElementSchema = BaseElementSchema.extend({
  kind: z.literal("path"),
  d: z.string().min(1),
}).merge(PathStyleSchema);

export const DataBoundTextElementSchema = BaseElementSchema.extend({
  kind: z.literal("field.text"),
  fieldId: z.enum(TEXT_FIELD_REGISTRY),
}).merge(TextStyleSchema.extend({
  maxLines: z.number().int().positive().optional(),
  truncation: z.enum(["ellipsis", "clip"]).default("ellipsis"),
}));

export const DataBoundImageElementSchema = BaseElementSchema.extend({
  kind: z.literal("field.image"),
  fieldId: z.enum(IMAGE_FIELD_REGISTRY),
}).merge(ImageStyleSchema.extend({
  placeholderAssetKey: z.string().optional(),
}));

export const ValidationGridElementSchema = BaseElementSchema.extend({
  kind: z.literal("field.validationGrid"),
  rowCount: z.union([z.literal(2), z.literal(4)]).default(4),
  showSchoolLogo: z.boolean().default(true),
  cellStyle: z.object({
    fontFamily: z.string().default("Inter"),
    fontSize: z.number().finite().positive().default(8),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#000000"),
  }),
});

export const ElementSchema = z.discriminatedUnion("kind", [
  TextElementSchema,
  ImageElementSchema,
  ShapeElementSchema,
  PathElementSchema,
  DataBoundTextElementSchema,
  DataBoundImageElementSchema,
  ValidationGridElementSchema,
]);

export type TextElement = z.infer<typeof TextElementSchema>;
export type ImageElement = z.infer<typeof ImageElementSchema>;
export type ShapeElement = z.infer<typeof ShapeElementSchema>;
export type PathElement = z.infer<typeof PathElementSchema>;
export type DataBoundTextElement = z.infer<typeof DataBoundTextElementSchema>;
export type DataBoundImageElement = z.infer<typeof DataBoundImageElementSchema>;
export type ValidationGridElement = z.infer<typeof ValidationGridElementSchema>;

export type Element =
  | TextElement
  | ImageElement
  | ShapeElement
  | PathElement
  | DataBoundTextElement
  | DataBoundImageElement
  | ValidationGridElement;

export const FaceDocumentSchema = z.object({
  elements: z.array(ElementSchema),
});

export type FaceDocument = z.infer<typeof FaceDocumentSchema>;

export const AssetMetadataSchema = z.object({
  assetKey: z.string(),
  mimeType: z.enum(["image/png", "image/jpeg"]),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  sha256: z.string().length(64),
  byteLength: z.number().int().positive(),
});

export type AssetMetadata = z.infer<typeof AssetMetadataSchema>;

export const TemplateDocumentSchema = z.object({
  schemaVersion: z.number().int().positive().default(1),
  canvas: z.object({
    width: z.literal(CANVAS_WIDTH),
    height: z.literal(CANVAS_HEIGHT),
    unit: z.literal(CANVAS_UNIT),
    orientation: z.literal(CANVAS_ORIENTATION),
  }),
  faces: z.object({
    front: FaceDocumentSchema,
    back: FaceDocumentSchema,
  }),
  assets: z.record(AssetMetadataSchema).default({}),
});

export type TemplateDocument = z.infer<typeof TemplateDocumentSchema>;

export function validateTemplateDocument(doc: unknown): TemplateDocument {
  return TemplateDocumentSchema.parse(doc);
}

export function safeValidateTemplateDocument(doc: unknown): { success: true; data: TemplateDocument } | { success: false; error: z.ZodError } {
  const result = TemplateDocumentSchema.safeParse(doc);
  if (result.success) {
    return { success: true, data: result.data };
  }
  return { success: false, error: result.error };
}

export function isRequiredFieldBinding(fieldId: string): boolean {
  return REQUIRED_FIELD_BINDINGS.has(fieldId as TextFieldRegistryKey | ImageFieldRegistryKey | ComplexFieldRegistryKey);
}

export function getAllFieldBindings(doc: TemplateDocument): Set<string> {
  const bindings = new Set<string>();
  for (const face of [doc.faces.front, doc.faces.back]) {
    for (const element of face.elements) {
      if (element.kind === "field.text" || element.kind === "field.image") {
        bindings.add(element.fieldId);
      } else if (element.kind === "field.validationGrid") {
        bindings.add("validation_grid");
      }
    }
  }
  return bindings;
}

export function getMissingRequiredBindings(doc: TemplateDocument): string[] {
  const present = getAllFieldBindings(doc);
  const missing: string[] = [];
  for (const required of REQUIRED_FIELD_BINDINGS) {
    if (!present.has(required)) {
      missing.push(required);
    }
  }
  return missing;
}

export function checkCanvasBounds(element: Element): { inBounds: boolean; violations: string[] } {
  const violations: string[] = [];
  const right = element.x + element.width;
  const bottom = element.y + element.height;

  if (element.x < 0) violations.push(`Element ${element.id}: x coordinate ${element.x} is negative`);
  if (element.y < 0) violations.push(`Element ${element.id}: y coordinate ${element.y} is negative`);
  if (right > CANVAS_WIDTH) violations.push(`Element ${element.id}: right edge ${right} exceeds canvas width ${CANVAS_WIDTH}`);
  if (bottom > CANVAS_HEIGHT) violations.push(`Element ${element.id}: bottom edge ${bottom} exceeds canvas height ${CANVAS_HEIGHT}`);

  return { inBounds: violations.length === 0, violations };
}

export function checkAllCanvasBounds(doc: TemplateDocument): { inBounds: boolean; violations: string[] } {
  const allViolations: string[] = [];
  for (const face of [doc.faces.front, doc.faces.back]) {
    for (const element of face.elements) {
      const { violations } = checkCanvasBounds(element);
      allViolations.push(...violations);
    }
  }
  return { inBounds: allViolations.length === 0, violations: allViolations };
}