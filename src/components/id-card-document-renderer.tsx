import React from "react";
import type {
  TemplateDocument,
  Element,
  TextElement,
  DataBoundTextElement,
  DataBoundImageElement,
  ImageElement,
  PathElement,
  ShapeElement,
  ValidationGridElement,
} from "@/lib/template-document";
import type { IdCardData } from "@/lib/id-card-data";
import { isSeniorHigh, validationGridFor } from "@/lib/id-validation-grid";
import type { AdminTemplateConfig, CardValidationSnapshot } from "@/db/schema";
import { px, mm } from "@/lib/template-document/defaults";

/**
 * Document renderer (Phase 2).
 *
 * Renders a `TemplateDocument` face to an SVG that is visually faithful to the
 * legacy `LegacyCardFront` / `LegacyCardBack` output. The SVG uses the same
 * locked CR80 viewBox (0 0 53.98 85.6, i.e. millimetres) so physical print
 * scale is unchanged; every document value is stored in 0.01 mm and converted
 * to millimetres (`toMm`) exactly once, at render time.
 *
 * Text layout:
 * - "natural" text is rendered with an HTML `foreignObject` so line wrapping,
 *   `maxLines` (line-clamp), `truncation` (ellipsis/clip) and `overflow-wrap`
 *   behave exactly like the legacy CSS layout, in both the browser preview and
 *   Chromium print output.
 * - "fit" text is rendered with SVG `textLength` + `lengthAdjust`, reproducing
 *   the fixed-width school-heading / address artwork of the legacy SVG.
 */

const CANVAS_WIDTH_MM = 53.98;
const CANVAS_HEIGHT_MM = 85.6;

/** Convert canonical 0.01 mm document units to millimetres (SVG user units). */
function toMm(units: number): number {
  return units / 100;
}

/**
 * Resolve an asset key to a renderable URL.
 *
 * Template assets are PRIVATE: they live outside the web root and are only
 * served by the authenticated admin read route. We therefore reference that
 * route instead of inlining a placeholder or exposing a public static URL.
 */
function resolveAsset(assetKey: string): string {
  return `/api/admin/template/assets/${encodeURIComponent(assetKey)}`;
}

/**
 * Resolve a `field.text` binding to a string from the current card data +
 * template configuration. Returns "" when the value is absent.
 */
function resolveTextField(
  fieldId: DataBoundTextElement["fieldId"],
  data: IdCardData,
  template: AdminTemplateConfig
): string {
  switch (fieldId) {
    case "student_name":
      return data.fullNameLine;
    case "student_lrn":
      return data.studentIdNumber;
    case "grade_level":
      // The card shows the senior/junior high level label, not the raw grade.
      return isSeniorHigh(data.gradeLevel) ? "SENIOR HIGH SCHOOL" : "JUNIOR HIGH SCHOOL";
    case "track_strand":
      return data.trackStrand ?? "";
    case "emergency_contact_name":
      return data.emergencyContactName;
    case "emergency_contact_phone":
      return data.emergencyContactPhone;
    case "emergency_contact_address":
      return data.address;
    case "signatory_name":
      return template.signatoryName;
    case "signatory_title":
      return template.signatoryTitle;
    case "school_year":
      return template.schoolYear;
    case "control_number":
      return data.controlNo;
    default:
      return "";
  }
}

function imageFit(fit: DataBoundImageElement["fit"] | ImageElement["fit"]): string {
  switch (fit) {
    case "cover":
      return "xMidYMid slice";
    case "fill":
      return "none";
    default:
      return "xMidYMid meet";
  }
}

function baseTransform(element: Element) {
  const x = toMm(element.x);
  const y = toMm(element.y);
  const w = toMm(element.width);
  const h = toMm(element.height);
  const cx = x + w / 2;
  const cy = y + h / 2;
  return {
    transform: element.rotation
      ? `rotate(${element.rotation} ${cx} ${cy})`
      : undefined,
    opacity: element.visible ? undefined : 0,
    visibility: element.visible ? undefined : ("hidden" as const),
  };
}

type TextStyle = TextElement | DataBoundTextElement;

function textAnchor(textAlign: TextStyle["textAlign"]): "start" | "middle" | "end" {
  if (textAlign === "center") return "middle";
  if (textAlign === "right") return "end";
  return "start";
}

/**
 * Fixed-width text (textFit:"fit"): a single SVG line stretched/compressed to
 * exactly the element width, matching the legacy `textLength` artwork.
 *
 * The element's x/y/width define a bounding box in 0.01mm units. The SVG
 * textAnchor determines which point of the text aligns with the x coordinate.
 * For correct positioning:
 * - start/left:   x = left edge of box
 * - middle/center: x = left edge + half width
 * - end/right:    x = left edge + full width
 */
function renderFitText(element: TextStyle, content: string, key: string) {
  const xMm = toMm(element.x);
  const widthMm = toMm(element.width);
  const anchor = textAnchor(element.textAlign);
  const anchorX =
    anchor === "start" ? xMm : anchor === "middle" ? xMm + widthMm / 2 : xMm + widthMm;

  // Apply text-transform for "fit" text by transforming the content
  const transformedContent =
    element.textTransform === "uppercase"
      ? content.toUpperCase()
      : element.textTransform === "lowercase"
      ? content.toLowerCase()
      : element.textTransform === "capitalize"
      ? content.replace(/\b\w/g, (c) => c.toUpperCase())
      : content;

  return (
    <text
      key={key}
      x={anchorX}
      y={toMm(element.y)}
      textAnchor={anchor}
      textLength={widthMm}
      lengthAdjust="spacingAndGlyphs"
      transform={baseTransform(element).transform}
      opacity={baseTransform(element).opacity}
      visibility={baseTransform(element).visibility}
      fontFamily={element.fontFamily}
      fontSize={`${toMm(element.fontSize)}mm`}
      fontWeight={element.fontWeight}
      fontStyle={element.fontStyle}
      fill={element.color}
      letterSpacing={`${toMm(element.letterSpacing)}mm`}
    >
      {transformedContent}
    </text>
  );
}

/**
 * Wrapping text (textFit:"natural"): an HTML block inside a foreignObject so
 * the browser performs real text layout (wrapping, line-clamp, ellipsis).
 */
function renderNaturalText(element: TextStyle, content: string, key: string) {
  const maxLines = "maxLines" in element ? element.maxLines : undefined;
  const truncation = "truncation" in element ? element.truncation : "clip";
  const clamp = maxLines ?? undefined;

  const style: React.CSSProperties = {
    width: "100%",
    height: "100%",
    fontFamily: element.fontFamily,
    fontSize: `${toMm(element.fontSize)}mm`,
    fontWeight: element.fontWeight,
    fontStyle: element.fontStyle,
    color: element.color,
    textAlign: element.textAlign,
    textTransform: element.textTransform,
    lineHeight: element.lineHeight,
    letterSpacing: `${toMm(element.letterSpacing)}mm`,
    overflow: "hidden",
    overflowWrap: "anywhere",
    wordBreak: "break-word",
    whiteSpace: element.whiteSpace,
  };

  if (clamp) {
    // -webkit-line-clamp gives the same N-line + ellipsis behaviour the legacy
    // CSS uses (.sjaa-front-name, .sjaa-back-contact-name, etc.).
    (style as Record<string, unknown>).display = "-webkit-box";
    (style as Record<string, unknown>).WebkitBoxOrient = "vertical";
    (style as Record<string, unknown>).WebkitLineClamp = clamp;
  } else if (truncation === "ellipsis") {
    (style as Record<string, unknown>).whiteSpace = "nowrap";
    (style as Record<string, unknown>).textOverflow = "ellipsis";
  }

  // `xmlns` is not in React's HTML attribute types but is needed so the block
  // is parsed in the XHTML namespace when the SVG is serialised standalone.
  const foreignDivProps: Record<string, unknown> = {
    xmlns: "http://www.w3.org/1999/xhtml",
    style,
  };

  return (
    <foreignObject
      key={key}
      x={toMm(element.x)}
      y={toMm(element.y)}
      width={toMm(element.width)}
      height={toMm(element.height)}
      transform={baseTransform(element).transform}
      opacity={baseTransform(element).opacity}
      visibility={baseTransform(element).visibility}
    >
      <div {...foreignDivProps}>{content}</div>
    </foreignObject>
  );
}

function renderText(element: TextStyle, content: string, key: string) {
  if (element.textFit === "fit") {
    return renderFitText(element, content, key);
  }
  return renderNaturalText(element, content, key);
}

function renderElement(
  element: Element,
  data: IdCardData,
  template: AdminTemplateConfig,
  validations: readonly CardValidationSnapshot[],
  legacyValidationOutput: boolean,
  photoUrl?: string | null
): React.ReactNode {
  // Emergency contact icons are only shown when template.enableEmergencyContact is true.
  if (element.id.startsWith("back_emergency_icon_") && !template.showEmergencyContact) {
    return null;
  }

  switch (element.kind) {
    case "text":
      return renderText(element, element.content, element.id);

    case "field.text": {
      const value = resolveTextField(element.fieldId, data, template);
      if (!value) return null;
      return renderText(element, value, element.id);
    }

    case "image": {
      const href = resolveAsset(element.assetKey);
      return (
        <image
          key={element.id}
          x={toMm(element.x)}
          y={toMm(element.y)}
          width={toMm(element.width)}
          height={toMm(element.height)}
          preserveAspectRatio={imageFit(element.fit)}
          opacity={element.opacity}
          transform={baseTransform(element).transform}
          visibility={baseTransform(element).visibility}
          href={href}
        />
      );
    }

    case "field.image": {
      // The school logo is drawn by the card shell (SchoolLogo) at the legacy
      // CSS position; the document's placeholder element is intentionally
      // skipped so we never paint a second/placeholder logo.
      if (element.id === "front_logo") return null;

      let src: string | null = null;
      if (element.fieldId === "student_photo") {
        src = photoUrl ?? null;
      } else if (element.fieldId === "student_signature") {
        src = data.studentSignatureDataUrl;
      } else if (element.fieldId === "principal_signature") {
        src = template.designSettings.signatorySignature;
      }
      if (!src) {
        if (element.placeholderAssetKey) {
          src = resolveAsset(element.placeholderAssetKey);
        } else {
          return null;
        }
      }

      // Student photo: reproduce the legacy 0.9mm gold frame with the image
      // inset inside it (object-fit: cover, object-position: top). The frame is
      // drawn even when no photo is present, matching the legacy empty box.
      // Empty state shows the legacy person-icon placeholder (14mm, #94A3B8).
      // Legacy CSS uses border outside content box (box-sizing: content-box),
      // so the 0.9mm border adds to the element dimensions.
      // Element x,y,width,height = content box (30.1 x 30.6mm).
      // Frame outer edge = content box + 0.9mm border on each side.
      if (element.id === "front_photo") {
        const x = toMm(element.x);
        const y = toMm(element.y);
        const w = toMm(element.width);
        const h = toMm(element.height);
        const border = 0.9;
        // Frame rect: outer edge at content box + border, stroke centered on that edge
        const frameX = x - border;
        const frameY = y - border;
        const frameW = w + border * 2;
        const frameH = h + border * 2;
        // Content area = element content box (no inset)
        const contentX = x;
        const contentY = y;
        const contentW = w;
        const contentH = h;
        // Legacy placeholder: 14mm person icon, centered in content area.
        const placeholderSvg =
          'data:image/svg+xml,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#94A3B8"><path d="M12 12c2.7 0 4.9-2.2 4.9-4.9S14.7 2.2 12 2.2 7.1 4.4 7.1 7.1 9.3 12 12 12zm0 2.4c-3.3 0-9.8 1.7-9.8 4.9v2.5h19.6v-2.5c0-3.2-6.5-4.9-9.8-4.9z"/></svg>'
          );
        const placeholderSize = 14;
        const placeholderX = contentX + (contentW - placeholderSize) / 2;
        const placeholderY = contentY + (contentH - placeholderSize) / 2;
        return (
          <g key={element.id} opacity={baseTransform(element).opacity} visibility={baseTransform(element).visibility}>
            <rect x={frameX} y={frameY} width={frameW} height={frameH} fill="#ffffff" stroke="#f3d533" strokeWidth={border} />
            {src ? (
              <image
                x={contentX}
                y={contentY}
                width={contentW}
                height={contentH}
                preserveAspectRatio="xMidYMin slice"
                href={src}
              />
            ) : (
              <image
                x={placeholderX}
                y={placeholderY}
                width={placeholderSize}
                height={placeholderSize}
                preserveAspectRatio="xMidYMid meet"
                href={placeholderSvg}
              />
            )}
          </g>
        );
      }

      return (
        <image
          key={element.id}
          x={toMm(element.x)}
          y={toMm(element.y)}
          width={toMm(element.width)}
          height={toMm(element.height)}
          preserveAspectRatio={imageFit(element.fit)}
          opacity={element.opacity}
          transform={baseTransform(element).transform}
          visibility={baseTransform(element).visibility}
          href={src}
        />
      );
    }

    case "path": {
      const path = element as PathElement;
      // Path `d` coordinates are stored in canonical 0.01 mm units, but the SVG
      // viewBox is in millimetres, so the path is scaled by 0.01 (units → mm).
      // strokeWidth is likewise in 0.01 mm and is scaled by the same factor.
      return (
        <path
          key={element.id}
          d={path.d}
          transform={`translate(${toMm(element.x)} ${toMm(element.y)}) scale(0.01)`}
          fill={path.fill ?? "none"}
          stroke={path.stroke ?? "none"}
          strokeWidth={path.stroke ? path.strokeWidth : undefined}
          opacity={path.opacity}
          visibility={baseTransform(element).visibility}
        />
      );
    }

    case "shape": {
      const shape = element as ShapeElement;
      const common = {
        fill: shape.fill ?? "none",
        stroke: shape.stroke ?? "none",
        strokeWidth: shape.stroke ? toMm(shape.strokeWidth) : undefined,
        opacity: shape.opacity,
        transform: baseTransform(element).transform,
        visibility: baseTransform(element).visibility,
      };
      if (shape.shapeType === "ellipse") {
        return (
          <ellipse
            key={element.id}
            cx={toMm(element.x) + toMm(element.width) / 2}
            cy={toMm(element.y) + toMm(element.height) / 2}
            rx={toMm(element.width) / 2}
            ry={toMm(element.height) / 2}
            {...common}
          />
        );
      }
      if (shape.shapeType === "line") {
        return (
          <line
            key={element.id}
            x1={toMm(element.x)}
            y1={toMm(element.y)}
            x2={toMm(element.x) + toMm(element.width)}
            y2={toMm(element.y) + toMm(element.height)}
            {...common}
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

    case "field.validationGrid":
      return renderValidationGrid(element, data, template, validations, legacyValidationOutput);

    default:
      return null;
  }
}

function renderValidationGrid(
  element: ValidationGridElement,
  _data: IdCardData,
  template: AdminTemplateConfig,
  validations: readonly CardValidationSnapshot[],
  legacyValidationOutput: boolean
): React.ReactNode {
  // All geometry is computed in millimetres (SVG user units); document values
  // are converted once via toMm. No expression mixes 0.01 mm and mm.
  // Legacy validation grid dimensions (from CSS):
  // - Table height: 17.6mm (element.height)
  // - Header row height: 5.6mm fixed
  // - First column width: 19mm fixed
  // - Other columns: split remaining evenly
  // - Border: 0.35mm #2b6cb0 (legacy uses #2b6cb0, not #5d90c6)
  // - Header background: #d3e5f6
  // - Header font: 6px, Arial, bold, centered
  // - Body font: cellStyle.fontSize (9px), Arial, bold, centered
  const x = toMm(element.x);
  const y = toMm(element.y);
  const width = toMm(element.width);
  const height = toMm(element.height);
  const cell = element.cellStyle;
  const bodyFont = `${toMm(cell.fontSize)}mm`;
  const headerFont = `${toMm(px(6))}mm`; // Legacy header uses 6px
  const borderColor = "#2b6cb0";
  const headerBg = "#d3e5f6";

  const { rows: validationRows } = validationGridFor(
    template.schoolYear,
    _data.gradeLevel,
    validations
  );
  // Historical cards flagged as legacy output always show the first semester of
  // the first row validated (matches LegacyCardBack).
  if (legacyValidationOutput && validationRows[0]) {
    validationRows[0].firstSemester = true;
  }

  const rowCount = validationRows.length;
  const headerHeight = 5.6; // Fixed legacy header height
  const bodyHeight = height - headerHeight;
  const rowHeight = rowCount > 0 ? bodyHeight / rowCount : bodyHeight;
  // Legacy first column is 19mm of a 48.1mm grid; the rest split evenly.
  const firstColWidth = 19;
  const otherColWidth = (width - firstColWidth) / 2;
  const colX = (colIndex: number) =>
    colIndex === 0 ? x : x + firstColWidth + (colIndex - 1) * otherColWidth;
  const colWidth = (colIndex: number) => (colIndex === 0 ? firstColWidth : otherColWidth);

  const logoDataUrl =
    "data:image/svg+xml," +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="#1d4f9c"/><path d="M12 5l2 4 4 .5-3 3 .7 4.2L12 15l-3.7 1.7.7-4.2-3-3 4-.5z" fill="#f7e03c"/></svg>'
    );

  return (
    <g key={element.id} visibility={baseTransform(element).visibility} opacity={baseTransform(element).opacity}>
      {/* Outer frame */}
      <rect x={x} y={y} width={width} height={height} fill="none" stroke={borderColor} strokeWidth={0.35} />
      
      {/* Header background */}
      <rect x={x} y={y} width={width} height={headerHeight} fill={headerBg} />
      
      {/* Vertical grid lines (internal) */}
      <line x1={x + firstColWidth} y1={y} x2={x + firstColWidth} y2={y + height} stroke={borderColor} strokeWidth={0.35} />
      <line x1={x + firstColWidth + otherColWidth} y1={y} x2={x + firstColWidth + otherColWidth} y2={y + height} stroke={borderColor} strokeWidth={0.35} />
      
      {/* Horizontal grid lines (internal) - header/body separator */}
      <line x1={x} y1={y + headerHeight} x2={x + width} y2={y + headerHeight} stroke={borderColor} strokeWidth={0.35} />
      {/* Body row separators */}
      {validationRows.slice(0, -1).map((_, rowIndex) => (
        <line
          key={`h-sep-${rowIndex}`}
          x1={x}
          y1={y + headerHeight + (rowIndex + 1) * rowHeight}
          x2={x + width}
          y2={y + headerHeight + (rowIndex + 1) * rowHeight}
          stroke={borderColor}
          strokeWidth={0.35}
        />
      ))}

      {/* Header cells text */}
      {["", "1st Sem", "2nd Sem"].map((label, colIndex) => (
        <text
          key={`hdr-text-${colIndex}`}
          x={colX(colIndex) + colWidth(colIndex) / 2}
          y={y + headerHeight * 0.68}
          textAnchor="middle"
          fontFamily={cell.fontFamily}
          fontSize={headerFont}
          fontWeight={900}
          fill={cell.color}
        >
          {label}
        </text>
      ))}

      {/* Body rows text and marks */}
      {validationRows.map((row, rowIndex) => {
        const rowY = y + headerHeight + rowIndex * rowHeight;
        const marks = [true, row.firstSemester, row.secondSemester];
        return (
          <g key={`row-${rowIndex}`}>
            <text
              x={x + firstColWidth * 0.5}
              y={rowY + rowHeight * 0.7}
              textAnchor="middle"
              fontFamily={cell.fontFamily}
              fontSize={bodyFont}
              fontWeight={900}
              fill={cell.color}
            >
              {row.label}
            </text>
            {marks.map((marked, colIndex) =>
              marked && colIndex > 0 ? (
                <image
                  key={`mark-${colIndex}`}
                  x={colX(colIndex) + colWidth(colIndex) * 0.2}
                  y={rowY + rowHeight * 0.2}
                  width={colWidth(colIndex) * 0.6}
                  height={rowHeight * 0.6}
                  preserveAspectRatio="xMidYMid meet"
                  href={logoDataUrl}
                />
              ) : null
            )}
            {element.showSchoolLogo && rowIndex === 0 ? (
              <image
                x={x + firstColWidth * 0.5 - 1.5}
                y={rowY + rowHeight * 0.5 - 1.5}
                width={3}
                height={3}
                preserveAspectRatio="xMidYMid meet"
                href={logoDataUrl}
              />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

/**
 * Renders a single face of a `TemplateDocument` as an `<svg>` element.
 *
 * This is the server-compatible core used by tests and by `DocumentFaceSvg`.
 * `photoUrl` is the resolved URL of the student's photo (or null when absent).
 */
export function renderDocumentFace(
  document: TemplateDocument,
  face: "front" | "back",
  data: IdCardData,
  validations: readonly CardValidationSnapshot[],
  template: AdminTemplateConfig,
  photoUrl?: string | null,
  legacyValidationOutput = false
): React.ReactElement {
  const faceDoc = document.faces[face];
  const sorted = [...faceDoc.elements].sort((a, b) => a.zIndex - b.zIndex);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${CANVAS_WIDTH_MM} ${CANVAS_HEIGHT_MM}`}
      width={`${CANVAS_WIDTH_MM}mm`}
      height={`${CANVAS_HEIGHT_MM}mm`}
      preserveAspectRatio="none"
      className="sjaa-doc-face"
      data-document-face={face}
      data-schema-version={document.schemaVersion}
      style={{ display: "block", width: "100%", height: "100%" }}
    >
      {sorted.map((element) =>
        renderElement(element, data, template, validations, legacyValidationOutput, photoUrl)
      )}
    </svg>
  );
}

/**
 * React component that renders one document face. Mirrors `LegacyCardFront`/
 * `LegacyCardBack` props so it is a drop-in replacement inside `IdCard`.
 */
export function DocumentFaceSvg({
  document,
  face,
  data,
  validations,
  template,
  photoUrl,
  legacyValidationOutput,
}: {
  document: TemplateDocument;
  face: "front" | "back";
  data: IdCardData;
  validations: readonly CardValidationSnapshot[];
  template: AdminTemplateConfig;
  photoUrl?: string | null;
  legacyValidationOutput?: boolean;
}): React.ReactElement {
  return renderDocumentFace(
    document,
    face,
    data,
    validations,
    template,
    photoUrl,
    legacyValidationOutput
  );
}