import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import type { CSSProperties } from "react";
import type { IdCardData } from "@/lib/id-card-data";
import { isSeniorHigh, validationGridFor } from "@/lib/id-validation-grid";
import { resolveSchoolYear } from "@/lib/school-year";
import type {
  TemplateDocument,
  Element,
  TextElement,
  ImageElement,
  ShapeElement,
  PathElement,
  DataBoundTextElement,
  DataBoundImageElement,
  ValidationGridElement,
  TextFieldRegistryKey,
  ImageFieldRegistryKey,
} from "@/lib/template-document";

// Document canvas is 5398 x 8560 in 0.01mm units; the SVG viewBox uses mm.
const VIEWBOX_WIDTH = 53.98;
const VIEWBOX_HEIGHT = 85.6;
const UNITS_PER_MM = 100;

function toMm(units: number): number {
  return units / UNITS_PER_MM;
}

export type DocumentFaceRenderContext = {
  document: TemplateDocument;
  face: "front" | "back";
  data: IdCardData;
  template: AdminTemplateConfig;
  validations: readonly CardValidationSnapshot[];
  photoUrl?: string | null;
  legacyValidationOutput?: boolean;
};

type ResolvedText = { text: string; color?: string };

function resolveTextField(
  fieldId: TextFieldRegistryKey,
  data: IdCardData,
  template: AdminTemplateConfig
): ResolvedText {
  switch (fieldId) {
    case "student_name":
      return { text: data.fullNameLine };
    case "student_lrn":
      return { text: data.studentIdNumber };
    case "grade_level":
      return { text: data.gradeLevel };
    case "track_strand":
      return { text: data.trackStrand ?? "" };
    case "emergency_contact_name":
      return { text: data.emergencyContactName };
    case "emergency_contact_phone":
      return { text: data.emergencyContactPhone };
    case "emergency_contact_address":
      return { text: data.address };
    case "signatory_name":
      return { text: template.signatoryName || " " };
    case "signatory_title":
      return { text: template.signatoryTitle || "SCHOOL PRINCIPAL" };
    case "school_year":
      return { text: resolveSchoolYear(template.schoolYear) };
    case "control_number":
      return { text: data.controlNo };
    default:
      return { text: "" };
  }
}

function resolveImageField(
  fieldId: ImageFieldRegistryKey,
  data: IdCardData,
  template: AdminTemplateConfig,
  photoUrl?: string | null
): string | null {
  switch (fieldId) {
    case "student_photo":
      return photoUrl ?? null;
    case "student_signature":
      return data.studentSignatureDataUrl ?? null;
    case "principal_signature":
      return template.designSettings.signatorySignature ?? null;
    default:
      return null;
  }
}

function textAnchor(align: TextElement["textAlign"]): "start" | "middle" | "end" {
  switch (align) {
    case "center":
      return "middle";
    case "right":
      return "end";
    case "justify":
    case "left":
    default:
      return "start";
  }
}

function fontWeightValue(weight: TextElement["fontWeight"]): number {
  if (typeof weight === "number") return weight;
  return weight === "bold" ? 700 : 400;
}

function textElementProps(element: TextElement | DataBoundTextElement) {
  return {
    fontFamily: element.fontFamily,
    fontSize: `${toMm(element.fontSize)}mm`,
    fontWeight: fontWeightValue(element.fontWeight),
    fill: element.color,
    textAnchor: textAnchor(element.textAlign),
    letterSpacing: element.letterSpacing ? `${toMm(element.letterSpacing)}mm` : undefined,
  } as const;
}

function renderTextElement(element: TextElement) {
  return (
    <text
      key={element.id}
      x={toMm(element.x)}
      y={toMm(element.y + element.height)}
      {...textElementProps(element)}
    >
      {element.content}
    </text>
  );
}

function renderDataBoundTextElement(
  element: DataBoundTextElement,
  ctx: DocumentFaceRenderContext
) {
  const { text } = resolveTextField(element.fieldId, ctx.data, ctx.template);
  const isName = element.fieldId === "student_name";
  return (
    <text
      key={element.id}
      x={toMm(element.x + (element.textAlign === "center" ? element.width / 2 : 0))}
      y={toMm(element.y + element.height)}
      {...textElementProps(element)}
      style={
        isName
          ? ({ textTransform: "uppercase" } as CSSProperties)
          : undefined
      }
    >
      {text}
    </text>
  );
}

function renderShapeElement(element: ShapeElement) {
  const common = {
    fill: element.fill ?? "none",
    stroke: element.stroke,
    strokeWidth: element.strokeWidth ? `${toMm(element.strokeWidth)}mm` : undefined,
    opacity: element.opacity,
  };
  if (element.shapeType === "ellipse") {
    return (
      <ellipse
        key={element.id}
        cx={toMm(element.x + element.width / 2)}
        cy={toMm(element.y + element.height / 2)}
        rx={toMm(element.width / 2)}
        ry={toMm(element.height / 2)}
        {...common}
      />
    );
  }
  if (element.shapeType === "line") {
    return (
      <line
        key={element.id}
        x1={toMm(element.x)}
        y1={toMm(element.y)}
        x2={toMm(element.x + element.width)}
        y2={toMm(element.y + element.height)}
        stroke={element.stroke ?? element.fill ?? "#000000"}
        strokeWidth={element.strokeWidth ? `${toMm(element.strokeWidth)}mm` : undefined}
        opacity={element.opacity}
      />
    );
  }
  return (
    <rect
      key={element.id}
      x={toMm(element.x)}
      y={toMm(element.y)}
      width={toMm(element.width)}
      height={toMm(element.height)}
      {...common}
    />
  );
}

function renderPathElement(element: PathElement) {
  // Path `d` is authored in the document's 0.01mm coordinate space; scale to mm.
  return (
    <path
      key={element.id}
      d={element.d}
      transform={`scale(${1 / UNITS_PER_MM})`}
      fill={element.fill ?? "none"}
      stroke={element.stroke}
      strokeWidth={element.strokeWidth ? `${element.strokeWidth}` : undefined}
      opacity={element.opacity}
    />
  );
}

function renderImageElement(
  element: ImageElement,
  resolveAsset: (assetKey: string) => string | null
) {
  const src = resolveAsset(element.assetKey);
  if (!src) return null;
  return (
    <image
      key={element.id}
      x={toMm(element.x)}
      y={toMm(element.y)}
      width={toMm(element.width)}
      height={toMm(element.height)}
      href={src}
      preserveAspectRatio={
        element.fit === "cover"
          ? "xMidYMid slice"
          : element.fit === "fill"
            ? "none"
            : "xMidYMid meet"
      }
      opacity={element.opacity}
    />
  );
}

function renderDataBoundImageElement(
  element: DataBoundImageElement,
  ctx: DocumentFaceRenderContext
) {
  // The front logo is a static school mark rendered separately by the card
  // shell (SchoolLogo); the document models it as a placeholder-bound image so
  // the field registry stays complete. Skip it here to avoid painting the
  // student photo over the logo slot.
  if (element.id === "front_logo") return null;
  const src = resolveImageField(element.fieldId, ctx.data, ctx.template, ctx.photoUrl);
  if (!src) return null;
  return (
    <image
      key={element.id}
      x={toMm(element.x)}
      y={toMm(element.y)}
      width={toMm(element.width)}
      height={toMm(element.height)}
      href={src}
      preserveAspectRatio={
        element.fit === "cover" ? "xMidYMid slice" : "xMidYMid meet"
      }
      opacity={element.opacity}
    />
  );
}

function ValidationGridContents({
  element,
  ctx,
}: {
  element: ValidationGridElement;
  ctx: DocumentFaceRenderContext;
}) {
  const { rows } = validationGridFor(
    ctx.template.schoolYear,
    ctx.data.gradeLevel,
    ctx.validations
  );
  const effectiveRows = [...rows];
  if (ctx.legacyValidationOutput && effectiveRows[0]) {
    effectiveRows[0] = { ...effectiveRows[0], firstSemester: true };
  }
  const cell = element.cellStyle;
  const rowHeight = toMm(element.height) / (effectiveRows.length + 1);
  const colWidth = toMm(element.width) / 3;
  const firstCol = colWidth * 0.9;
  const otherCol = (toMm(element.width) - firstCol) / 2;
  const logoSize = Math.min(rowHeight, otherCol) * 0.7;

  const cells: React.ReactNode[] = [];
  // Header row
  cells.push(
    <text
      key="h-empty"
      x={toMm(element.x)}
      y={toMm(element.y + rowHeight * 0.7)}
      fontFamily={cell.fontFamily}
      fontSize={`${toMm(cell.fontSize)}mm`}
      fill={cell.color}
    >
      {" "}
    </text>
  );
  ["First Sem", "Second Sem"].forEach((label, index) => {
    const x = toMm(element.x) + firstCol + otherCol * index + otherCol / 2;
    cells.push(
      <text
        key={`h-${index}`}
        x={x}
        y={toMm(element.y + rowHeight * 0.7)}
        textAnchor="middle"
        fontFamily={cell.fontFamily}
        fontSize={`${toMm(cell.fontSize)}mm`}
        fontWeight={700}
        fill={cell.color}
      >
        {label}
      </text>
    );
  });
  effectiveRows.forEach((row, rowIndex) => {
    const y = toMm(element.y) + rowHeight * (rowIndex + 1);
    cells.push(
      <text
        key={`r-${rowIndex}`}
        x={toMm(element.x)}
        y={y + rowHeight * 0.7}
        fontFamily={cell.fontFamily}
        fontSize={`${toMm(cell.fontSize)}mm`}
        fontWeight={700}
        fill={cell.color}
      >
        {row.label}
      </text>
    );
    [row.firstSemester, row.secondSemester].forEach((marked, semIndex) => {
      if (!marked) return;
      const cx =
        toMm(element.x) + firstCol + otherCol * semIndex + otherCol / 2;
      const cy = y + rowHeight * 0.5;
      cells.push(
        <image
          key={`m-${rowIndex}-${semIndex}`}
          x={cx - logoSize / 2}
          y={cy - logoSize / 2}
          width={logoSize}
          height={logoSize}
          href={SJAA_LOGO_DATA_URL}
          preserveAspectRatio="xMidYMid meet"
        />
      );
    });
  });

  const border = "#2b6cb0";
  const strokeWidth = toMm(0.35);
  return (
    <g key={element.id}>
      <rect
        x={toMm(element.x)}
        y={toMm(element.y)}
        width={toMm(element.width)}
        height={toMm(element.height)}
        fill="none"
        stroke={border}
        strokeWidth={strokeWidth}
      />
      {[1, 2].map((i) => (
        <line
          key={`v-${i}`}
          x1={toMm(element.x) + firstCol + otherCol * (i - 1)}
          y1={toMm(element.y)}
          x2={toMm(element.x) + firstCol + otherCol * (i - 1)}
          y2={toMm(element.y + element.height)}
          stroke={border}
          strokeWidth={strokeWidth}
        />
      ))}
      {effectiveRows.map((_, i) => (
        <line
          key={`h-${i}`}
          x1={toMm(element.x)}
          y1={toMm(element.y) + rowHeight * (i + 1)}
          x2={toMm(element.x + element.width)}
          y2={toMm(element.y) + rowHeight * (i + 1)}
          stroke={border}
          strokeWidth={strokeWidth}
        />
      ))}
      {cells}
    </g>
  );
}

// The school logo is rendered inline in the validation grid via a data URL so
// the whole face stays a single self-contained SVG. The logo component itself
// is still used elsewhere (front logo); this constant mirrors its artwork.
const SJAA_LOGO_DATA_URL =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="46" fill="#1d4f9c"/><circle cx="50" cy="50" r="40" fill="#f7e03c"/><text x="50" y="58" font-family="Arial, sans-serif" font-size="26" font-weight="900" fill="#1d4f9c" text-anchor="middle">SJAA</text></svg>'
  );

function resolveAsset(assetKey: string, ctx: DocumentFaceRenderContext): string | null {
  // Static image assets are not yet stored (Phase 3). The default document uses
  // no static image elements, so this only matters for future documents.
  const placeholder = ctx.document.assets[assetKey];
  if (placeholder) return SJAA_LOGO_DATA_URL;
  return null;
}

function renderElement(element: Element, ctx: DocumentFaceRenderContext) {
  switch (element.kind) {
    case "text":
      return renderTextElement(element);
    case "field.text":
      return renderDataBoundTextElement(element, ctx);
    case "shape":
      return renderShapeElement(element);
    case "path":
      return renderPathElement(element);
    case "image":
      return renderImageElement(element, (key) => resolveAsset(key, ctx));
    case "field.image":
      return renderDataBoundImageElement(element, ctx);
    case "field.validationGrid":
      return <ValidationGridContents key={element.id} element={element} ctx={ctx} />;
    default:
      return null;
  }
}

/**
 * Renders one face of a validated `TemplateDocument` as a self-contained SVG.
 * The SVG uses a millimetre viewBox locked to the CR80 portrait canvas, so the
 * physical card size and print scale are preserved regardless of the element
 * coordinate space (0.01mm units).
 */
export function DocumentFaceSvg(ctx: DocumentFaceRenderContext) {
  const face = ctx.document.faces[ctx.face];
  const elements = [...face.elements].sort((a, b) => a.zIndex - b.zIndex);
  return (
    <svg
      className="sjaa-card-art sjaa-doc-face"
      viewBox={`0 0 ${VIEWBOX_WIDTH} ${VIEWBOX_HEIGHT}`}
      preserveAspectRatio="none"
      aria-hidden="true"
      data-document-face={ctx.face}
      data-schema-version={ctx.document.schemaVersion}
    >
      {elements
        .filter((element) => element.visible)
        .map((element) => renderElement(element, ctx))}
    </svg>
  );
}

/**
 * Convenience wrapper matching the plan's `renderDocumentFace` signature.
 * Returns the rendered face element for the given document/face/data.
 */
export function renderDocumentFace(
  document: TemplateDocument,
  face: "front" | "back",
  data: IdCardData,
  validations: readonly CardValidationSnapshot[],
  template: AdminTemplateConfig,
  photoUrl?: string | null,
  legacyValidationOutput = false
) {
  return (
    <DocumentFaceSvg
      document={document}
      face={face}
      data={data}
      validations={validations}
      template={template}
      photoUrl={photoUrl}
      legacyValidationOutput={legacyValidationOutput}
    />
  );
}

export { isSeniorHigh };