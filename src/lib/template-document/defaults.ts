import type {
  TemplateDocument,
  TextElement,
  ImageElement,
  ShapeElement,
  PathElement,
  DataBoundTextElement,
  DataBoundImageElement,
  ValidationGridElement,
  FaceDocument,
  AssetMetadata,
  TextFieldRegistryKey,
  ImageFieldRegistryKey,
} from "@/lib/template-document";

const FONT_STACKS = {
  serif: "Cambria, Georgia, 'Times New Roman', serif",
  sans: "'Arial Rounded MT Bold','Trebuchet MS',Verdana,sans-serif",
  script: "'Segoe Script','Brush Script MT',Georgia,serif",
  mono: "Consolas, monospace",
  ui: "Inter, system-ui, sans-serif",
} as const;

const COLORS = {
  blue: "#1d4f9c",
  yellow: "#f3d533",
  gold: "#f7e03c",
  darkBlue: "#2a2a2a",
  white: "#ffffff",
  black: "#3a3a3a",
  lightBg: "#fbfaf4",
  darkHeader: "#254E70",
  footerText: "#E2E8F0",
  goldAccent: "#E5A823",
  validationBlue: "#2b5c9c",
  validationBg: "#d3e5f6",
  validationStroke: "#5d90c6",
  contactLabel: "#64748B",
  contactValue: "#0F172A",
  secondaryText: "#64748B",
  emergencyBg: "#E5A823",
  emergencyText: "#1B2A4A",
  landscapeHeader: "#1B2A4A",
  landscapeFooter: "#1B2A4A",
  landscapeFooterText: "#CBD5E1",
} as const;

function createTextElement(
  id: string,
  content: string,
  x: number,
  y: number,
  width: number,
  height: number,
  options: Partial<Omit<TextElement, "id" | "kind" | "content" | "x" | "y" | "width" | "height">> = {}
): TextElement {
  return {
    id,
    kind: "text",
    x,
    y,
    width,
    height,
    rotation: 0,
    zIndex: options.zIndex ?? 10,
    visible: true,
    locked: false,
    content,
    fontFamily: options.fontFamily ?? FONT_STACKS.serif,
    fontSize: options.fontSize ?? 10,
    fontWeight: options.fontWeight ?? "normal",
    color: options.color ?? COLORS.black,
    textAlign: options.textAlign ?? "left",
    lineHeight: options.lineHeight ?? 1.2,
    letterSpacing: options.letterSpacing ?? 0,
    textFit: options.textFit ?? "natural",
    textTransform: options.textTransform ?? "none",
    fontStyle: options.fontStyle ?? "normal",
    whiteSpace: options.whiteSpace ?? "normal",
  };
}

function createShapeElement(
  id: string,
  shapeType: "rect" | "ellipse" | "line",
  x: number,
  y: number,
  width: number,
  height: number,
  options: Partial<Omit<ShapeElement, "id" | "kind" | "shapeType" | "x" | "y" | "width" | "height">> = {}
): ShapeElement {
  return {
    id,
    kind: "shape",
    shapeType,
    x,
    y,
    width,
    height,
    rotation: 0,
    zIndex: options.zIndex ?? 5,
    visible: true,
    locked: false,
    fill: options.fill,
    stroke: options.stroke,
    strokeWidth: options.strokeWidth ?? 1,
    opacity: options.opacity ?? 1,
  };
}

function createPathElement(
  id: string,
  d: string,
  x: number,
  y: number,
  options: Partial<Omit<PathElement, "id" | "kind" | "d" | "x" | "y">> = {}
): PathElement {
  return {
    id,
    kind: "path",
    x,
    y,
    width: 1,
    height: 1,
    rotation: 0,
    zIndex: options.zIndex ?? 5,
    visible: true,
    locked: false,
    d,
    fill: options.fill,
    stroke: options.stroke,
    strokeWidth: options.strokeWidth ?? 1,
    opacity: options.opacity ?? 1,
  };
}

function createDataBoundTextElement(
  id: string,
  fieldId: TextFieldRegistryKey,
  x: number,
  y: number,
  width: number,
  height: number,
  options: Partial<Omit<DataBoundTextElement, "id" | "kind" | "fieldId" | "x" | "y" | "width" | "height">> = {}
): DataBoundTextElement {
  return {
    id,
    kind: "field.text",
    fieldId,
    x,
    y,
    width,
    height,
    rotation: 0,
    zIndex: options.zIndex ?? 20,
    visible: true,
    locked: false,
    fontFamily: options.fontFamily ?? FONT_STACKS.serif,
    fontSize: options.fontSize ?? 10,
    fontWeight: options.fontWeight ?? "normal",
    color: options.color ?? COLORS.black,
    textAlign: options.textAlign ?? "left",
    lineHeight: options.lineHeight ?? 1.2,
    letterSpacing: options.letterSpacing ?? 0,
    textFit: options.textFit ?? "natural",
    textTransform: options.textTransform ?? "none",
    fontStyle: options.fontStyle ?? "normal",
    whiteSpace: options.whiteSpace ?? "normal",
    maxLines: options.maxLines,
    truncation: options.truncation ?? "ellipsis",
  };
}

function createDataBoundImageElement(
  id: string,
  fieldId: ImageFieldRegistryKey,
  x: number,
  y: number,
  width: number,
  height: number,
  options: Partial<Omit<DataBoundImageElement, "id" | "kind" | "fieldId" | "x" | "y" | "width" | "height">> = {}
): DataBoundImageElement {
  return {
    id,
    kind: "field.image",
    fieldId,
    x,
    y,
    width,
    height,
    rotation: 0,
    zIndex: options.zIndex ?? 15,
    visible: true,
    locked: false,
    fit: options.fit ?? "contain",
    opacity: options.opacity ?? 1,
    placeholderAssetKey: options.placeholderAssetKey,
  };
}

function createValidationGridElement(
  id: string,
  x: number,
  y: number,
  width: number,
  height: number,
  options: Partial<Omit<ValidationGridElement, "id" | "kind" | "x" | "y" | "width" | "height">> = {}
): ValidationGridElement {
  return {
    id,
    kind: "field.validationGrid",
    x,
    y,
    width,
    height,
    rotation: 0,
    zIndex: options.zIndex ?? 20,
    visible: true,
    locked: false,
    rowCount: options.rowCount ?? 4,
    showSchoolLogo: options.showSchoolLogo ?? true,
    cellStyle: {
      fontFamily: FONT_STACKS.serif,
      fontSize: px(8),
      color: COLORS.black,
      ...options.cellStyle,
    },
  };
}

const MM_TO_UNITS = 100;

export function mm(x: number): number {
  return Math.round(x * MM_TO_UNITS);
}

/**
 * CSS pixel → canonical 0.01 mm units.
 *
 * The legacy renderer expressed several font sizes in CSS pixels (the student
 * name, the LRN line, the emergency-contact rows, the validation grid, the
 * principal block). The canonical document coordinate system is 0.01 mm, so a
 * legacy pixel value must be converted — never divided by 100 as if it were
 * already 0.01 mm. 1px = 25.4/96 mm = 26.4583… units.
 */
const PX_TO_UNITS = (25.4 / 96) * MM_TO_UNITS;

export function px(x: number): number {
  return Math.round(x * PX_TO_UNITS);
}

export const DEFAULT_TEMPLATE_DOCUMENT: TemplateDocument = {
  schemaVersion: 1,
  canvas: {
    width: 5398,
    height: 8560,
    unit: "0.01mm",
    orientation: "portrait",
  },
  faces: {
    front: createFrontFace(),
    back: createBackFace(),
  },
  assets: {},
};

function createFrontFace(): FaceDocument {
  const elements: FaceDocument["elements"] = [];

  elements.push(
    createShapeElement("front_bg", "rect", 0, 0, 5398, 8560, {
      zIndex: 0,
      fill: COLORS.lightBg,
      locked: true,
    })
  );

  elements.push(
    createPathElement("front_wave_blue", "M0 0H5398V520C4600 340 4000 920 3000 960C2100 990 1500 560 0 840Z", 0, 0, {
      zIndex: 5,
      fill: COLORS.blue,
      locked: true,
    })
  );

  elements.push(
    createPathElement("front_wave_yellow", "M0 840C1500 560 2100 990 3000 960C4000 920 4600 340 5398 520V660C4600 520 4000 1080 3000 1100C2100 1120 1500 740 0 1000Z", 0, 0, {
      zIndex: 6,
      fill: COLORS.yellow,
      locked: true,
    })
  );

  elements.push(
    createPathElement("front_wave_blue_small", "M2600 1140C3600 1060 4600 980 5398 680V1080C4600 1200 3600 1180 2600 1140Z", 0, 0, {
      zIndex: 7,
      fill: COLORS.blue,
      locked: true,
    })
  );

  elements.push(
    createShapeElement("front_header_band", "rect", 0, mm(13.6), 5398, mm(8.3), {
      zIndex: 8,
      fill: COLORS.blue,
      locked: true,
    })
  );

  // School headings, tagline and address lines are fixed-width artwork in the
  // legacy SVG (textLength + lengthAdjust). They use textFit:"fit" so the
  // renderer reproduces the exact width instead of letting them expand.
  // Legacy uses textAnchor="start" (left-aligned) for all textLength elements.
  // y coordinates are SVG baseline positions (matching legacy SVG text y attribute).
  elements.push(
    createTextElement("front_school_name_1", "SAN JOSE ADVENTIST", mm(13.1), mm(5.7), mm(38.3), mm(5), {
      zIndex: 10,
      fontFamily: FONT_STACKS.sans,
      fontSize: mm(3.7),
      fontWeight: 900,
      color: COLORS.gold,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createTextElement("front_school_name_2", "ACADEMY INC.", mm(19.1), mm(9.4), mm(26.8), mm(4), {
      zIndex: 10,
      fontFamily: FONT_STACKS.sans,
      fontSize: mm(3.7),
      fontWeight: 900,
      color: COLORS.gold,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createTextElement("front_tagline", '"The school that trains for service."', mm(13.3), mm(12.7), mm(37.5), mm(4), {
      zIndex: 10,
      fontFamily: FONT_STACKS.script,
      fontSize: mm(2.9),
      fontWeight: 700,
      color: "#c8372d",
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createTextElement("front_address_1", "V. Mariano St., San Roque 2, San Jose, Occ. Mindoro", mm(2.6), mm(16.3), mm(47), mm(3), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: mm(2.45),
      fontWeight: 700,
      color: COLORS.white,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createTextElement("front_address_2", "Tel. No.: (043) 491 - 2579", mm(15.5), mm(18.5), mm(21.6), mm(2.5), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: mm(2.45),
      fontWeight: 700,
      color: COLORS.white,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createTextElement("front_address_3", "Email Address: sjaa_sjaes@yahoo.com", mm(8.8), mm(20.8), mm(34.6), mm(2.5), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: mm(2.45),
      fontWeight: 700,
      color: COLORS.white,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createDataBoundTextElement("front_level_label", "grade_level", mm(6.4), mm(25.8), mm(42.2), mm(5), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: mm(4),
      fontWeight: 900,
      color: COLORS.darkBlue,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  // School logo: rendered by the card shell (SchoolLogo) at the legacy CSS
  // position (top 1mm, left 0.2mm, 12.4×12.4mm). The document keeps a
  // placeholder image element at the same geometry for completeness; the
  // renderer draws the shell logo and skips this element.
  elements.push(
    createDataBoundImageElement("front_logo", "student_photo", mm(0.2), mm(1), mm(12.4), mm(12.4), {
      zIndex: 12,
      fit: "contain",
      placeholderAssetKey: "placeholder_logo",
      locked: true,
    })
  );

  // Student photo: legacy .sjaa-front-photo is a 30.1×30.6mm box at
  // (11.1, 26.5) with a 0.9mm gold border and a cover image inset inside it.
  elements.push(
    createDataBoundImageElement("front_photo", "student_photo", mm(11.1), mm(26.5), mm(30.1), mm(30.6), {
      zIndex: 15,
      fit: "cover",
      locked: false,
    })
  );

  // Student name: legacy .sjaa-front-name, top 58.2mm, left 0.9mm, width
  // 52.2mm, 2-line clamp. Font size is applied by the compat overlay from the
  // legacy px value; the default here is the 10.5px baseline in 0.01mm units.
  elements.push(
    createDataBoundTextElement("front_name", "student_name", mm(0.9), mm(58.2), mm(52.2), mm(5.4), {
      zIndex: 20,
      fontFamily: FONT_STACKS.serif,
      fontSize: px(10.5),
      fontWeight: 900,
      color: "#1a1a1a",
      textAlign: "center",
      lineHeight: 1.05,
      maxLines: 2,
      truncation: "ellipsis",
      textTransform: "uppercase",
      locked: false,
    })
  );

  // LRN row: legacy .sjaa-front-lrn is a centred, single-line row at top
  // 62.4mm (11px, #1d4f9c). "LRN:" and the value are separate elements that
  // sit on the same baseline.
  elements.push(
    createTextElement("front_lrn_label", "LRN:", mm(14), mm(62.4), mm(10), mm(4), {
      zIndex: 15,
      fontFamily: "Verdana, 'Segoe UI', sans-serif",
      fontSize: px(11),
      fontWeight: 700,
      color: COLORS.blue,
      textAlign: "right",
      locked: true,
    })
  );

  elements.push(
    createDataBoundTextElement("front_lrn_value", "student_lrn", mm(26.2), mm(62.4), mm(24), mm(4), {
      zIndex: 20,
      fontFamily: FONT_STACKS.mono,
      fontSize: px(11),
      fontWeight: 700,
      color: COLORS.blue,
      textAlign: "left",
      letterSpacing: mm(0.35),
      locked: false,
    })
  );

  // Student signature: legacy .sjaa-student-signature box at (8, 67),
  // 38×12mm, with the "Student Signature" label at its bottom.
  elements.push(
    createDataBoundImageElement("front_student_signature", "student_signature", mm(8), mm(67), mm(38), mm(12), {
      zIndex: 15,
      fit: "contain",
      locked: false,
    })
  );

  elements.push(
    createTextElement("front_student_sig_label", "Student Signature", mm(8), mm(78.4), mm(38), mm(3), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: px(8),
      fontWeight: 700,
      color: "#1a1a1a",
      textAlign: "center",
      fontStyle: "italic",
      locked: true,
    })
  );

  elements.push(
    createPathElement("front_bottom_wave_1", "M0 7940C1200 7740 2400 8240 3400 8320C4400 8400 5000 8040 5398 7780V8060C5000 8300 4400 8660 3400 8620C2400 8580 1200 8140 0 8200Z", 0, 0, {
      zIndex: 5,
      fill: COLORS.yellow,
      locked: true,
    })
  );

  elements.push(
    createPathElement("front_bottom_wave_2", "M0 8200C1200 8140 2400 8580 3400 8620C4400 8660 5000 8300 5398 8060V8560H0Z", 0, 0, {
      zIndex: 6,
      fill: COLORS.blue,
      locked: true,
    })
  );

  elements.push(
    createPathElement("front_bottom_wave_3", "M0 7980C900 7840 1800 8060 2600 8120C1800 8340 800 8420 0 8360Z", 0, 0, {
      zIndex: 7,
      fill: COLORS.blue,
      locked: true,
    })
  );

  return { elements };
}

function createBackFace(): FaceDocument {
  const elements: FaceDocument["elements"] = [];

  elements.push(
    createShapeElement("back_bg", "rect", 0, 0, 5398, 8560, {
      zIndex: 0,
      fill: COLORS.lightBg,
      locked: true,
    })
  );

  elements.push(
    createPathElement("back_wave_blue", "M0 0H5398V440C4700 340 4200 680 3500 840C2700 1020 2100 1180 1400 1020C800 880 400 760 0 820Z", 0, 0, {
      zIndex: 5,
      fill: COLORS.blue,
      locked: true,
    })
  );

  elements.push(
    createPathElement("back_wave_yellow", "M0 820C400 760 800 880 1400 1020C2100 1180 2700 1020 3500 840C4200 680 4700 340 5398 440V580C4700 480 4200 820 3500 980C2700 1160 2100 1320 1400 1160C800 1020 400 900 0 960Z", 0, 0, {
      zIndex: 6,
      fill: COLORS.yellow,
      locked: true,
    })
  );

  elements.push(
    createPathElement("back_wave_blue_small", "M2970 940C3800 720 4600 640 5398 660V1120C4600 1140 3800 1100 2970 940Z", 0, 0, {
      zIndex: 7,
      fill: COLORS.blue,
      locked: true,
    })
  );

  elements.push(
    createShapeElement("back_esc_circle", "ellipse", mm(44.2) - mm(5.4), mm(8.4) - mm(5.4), mm(10.8), mm(10.8), {
      zIndex: 10,
      fill: COLORS.validationBg,
      stroke: COLORS.validationStroke,
      strokeWidth: mm(0.35),
      locked: true,
    })
  );

  elements.push(
    createTextElement("back_esc_text", "ESC", mm(44.2), mm(9.9), mm(9), mm(5), {
      zIndex: 11,
      fontFamily: "Arial, sans-serif",
      fontSize: mm(4.2),
      fontWeight: 900,
      color: COLORS.validationBlue,
      textAlign: "center",
      textFit: "natural",
      fontStyle: "italic",
      locked: true,
    })
  );

  elements.push(
    createTextElement("back_emergency_header_1", "In case of emergency or loss of this", mm(4), mm(16.7), mm(47.8), mm(4), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: mm(2.9),
      fontWeight: 400,
      color: COLORS.black,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  elements.push(
    createTextElement("back_emergency_header_2", "School ID, PLEASE CONTACT:", mm(7.7), mm(20.5), mm(39.9), mm(4), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: mm(2.9),
      fontWeight: 400,
      color: COLORS.black,
      textAlign: "left",
      textFit: "fit",
      locked: true,
    })
  );

  // Emergency contact rows: legacy .sjaa-back-contact-list sits at (2, 22.2)
  // and stacks name / address / phone rows 5.6mm tall with 6.2mm pitch, each
  // offset past a 5.6mm icon + 1mm gap (text starts at 8.6mm, width 43.4mm).
  elements.push(
    createDataBoundTextElement("back_emergency_name", "emergency_contact_name", mm(8.6), mm(22.2), mm(43.4), mm(5.6), {
      zIndex: 20,
      fontFamily: FONT_STACKS.serif,
      fontSize: px(11),
      fontWeight: 900,
      color: COLORS.contactValue,
      textAlign: "left",
      lineHeight: 1.12,
      maxLines: 2,
      truncation: "ellipsis",
      locked: false,
    })
  );

  elements.push(
    createDataBoundTextElement("back_emergency_address", "emergency_contact_address", mm(8.6), mm(28.6), mm(43.4), mm(5.6), {
      zIndex: 20,
      fontFamily: FONT_STACKS.serif,
      fontSize: px(8),
      fontWeight: 400,
      color: COLORS.contactValue,
      textAlign: "left",
      lineHeight: 1.12,
      maxLines: 2,
      truncation: "ellipsis",
      locked: false,
    })
  );

  elements.push(
    createDataBoundTextElement("back_emergency_phone", "emergency_contact_phone", mm(8.6), mm(34.8), mm(43.4), mm(5.6), {
      zIndex: 20,
      fontFamily: FONT_STACKS.mono,
      fontSize: px(10),
      fontWeight: 400,
      color: COLORS.contactValue,
      textAlign: "left",
      lineHeight: 1.12,
      locked: false,
    })
  );

  // Emergency contact icons: legacy renders lucide icons (UserRound, House, Phone)
  // inside a 5.6mm circle with 0.3mm #222222 border and 1mm padding.
  // Icon content area is 3.6mm; paths scaled from 24x24 viewBox by factor 15.
  // These are conditionally rendered based on template.showEmergencyContact.
  // Name icon (UserRound): circle head + body path
  elements.push(
    createShapeElement("back_emergency_icon_name_border", "ellipse", mm(2), mm(22.2), mm(5.6), mm(5.6), {
      zIndex: 15,
      stroke: "#222222",
      strokeWidth: mm(0.3),
      locked: true,
    })
  );
  elements.push(
    createPathElement("back_emergency_icon_name_head", "M180 120a75 75 0 1 0 0.001 0", mm(3), mm(23.2), {
      zIndex: 16,
      stroke: "#222222",
      strokeWidth: 23,
      locked: true,
    })
  );
  elements.push(
    createPathElement("back_emergency_icon_name_body", "M300 315a120 120 0 0 0-240 0", mm(3), mm(23.2), {
      zIndex: 16,
      stroke: "#222222",
      strokeWidth: 23,
      locked: true,
    })
  );

  // Address icon (House): two paths
  elements.push(
    createShapeElement("back_emergency_icon_address_border", "ellipse", mm(2), mm(28.6), mm(5.6), mm(5.6), {
      zIndex: 15,
      stroke: "#222222",
      strokeWidth: mm(0.3),
      locked: true,
    })
  );
  elements.push(
    createPathElement("back_emergency_icon_address_roof", "M225 315v-120a15 15 0 0 0-15-15h-60a15 15 0 0 0-15 15v120", mm(3), mm(29.6), {
      zIndex: 16,
      stroke: "#222222",
      strokeWidth: 23,
      locked: true,
    })
  );
  elements.push(
    createPathElement("back_emergency_icon_address_house", "M45 150a30 30 0 0 1 10.635-22.92l105-90a30 30 0 0 1 38.73 0l105 90a30 30 0 0 1 10.635 22.92v135a30 30 0 0 1-30 30h-30a30 30 0 0 1-30-30z", mm(3), mm(29.6), {
      zIndex: 16,
      stroke: "#222222",
      strokeWidth: 23,
      locked: true,
    })
  );

  // Phone icon (Phone): single complex path
  elements.push(
    createShapeElement("back_emergency_icon_phone_border", "ellipse", mm(2), mm(34.8), mm(5.6), mm(5.6), {
      zIndex: 15,
      stroke: "#222222",
      strokeWidth: mm(0.3),
      locked: true,
    })
  );
  elements.push(
    createPathElement("back_emergency_icon_phone", "M207.48 248.52a15 15 0 0 0 18.195-.4545l.5325-.6975A30 30 0 0 1 255 225h45a30 30 0 0 1 30 30v45a30 30 0 0 1-30 30A270 270 0 0 1 30 60a30 30 0 0 1 30-30h45a30 30 0 0 1 30 30v45a30 30 0 0 1-12 24l-.7025.265a15 15 0 0 0-.438 18.495A210 210 0 0 0 303.36 344.28", mm(3), mm(35.8), {
      zIndex: 16,
      stroke: "#222222",
      strokeWidth: 23,
      locked: true,
    })
  );

  // NOTE: the legacy portrait back has NO grade-level element. The previous
  // document added one at y 44mm that overlapped the validation block; it has
  // been removed to match the legacy layout.

  elements.push(
    createTextElement("back_validation_title", "VALIDATION:", mm(4), mm(41.3), mm(20), mm(4), {
      zIndex: 10,
      fontFamily: FONT_STACKS.serif,
      fontSize: px(12),
      fontWeight: 900,
      color: "#1a1a1a",
      textAlign: "left",
      locked: true,
    })
  );

  elements.push(
    createValidationGridElement("back_validation_grid", mm(3.8), mm(45.7), mm(48.1), mm(17.6), {
      zIndex: 20,
      rowCount: 4,
      showSchoolLogo: true,
      cellStyle: {
        fontFamily: "Arial, sans-serif",
        fontSize: px(9),
        color: "#1a1a1a",
      },
      locked: false,
    })
  );

  // Principal signature block: legacy .sjaa-principal-signature is a centred
  // column at (4, 64.6) 46mm wide, 15mm tall, bottom-aligned: a 30×8mm
  // signature image, then the name (9px, blue, uppercase) and title (6px).
  elements.push(
    createDataBoundImageElement("back_principal_signature", "principal_signature", mm(11.99), mm(64.6), mm(30), mm(8), {
      zIndex: 15,
      fit: "contain",
      locked: false,
    })
  );

  elements.push(
    createDataBoundTextElement("back_signatory_name", "signatory_name", mm(4), mm(72.4), mm(45.98), mm(4), {
      zIndex: 20,
      fontFamily: "Arial, sans-serif",
      fontSize: px(9),
      fontWeight: 900,
      color: COLORS.blue,
      textAlign: "center",
      lineHeight: 1.05,
      textTransform: "uppercase",
      locked: false,
    })
  );

  elements.push(
    createDataBoundTextElement("back_signatory_title", "signatory_title", mm(4), mm(76.2), mm(45.98), mm(3), {
      zIndex: 20,
      fontFamily: "Arial, sans-serif",
      fontSize: px(6),
      fontWeight: 700,
      color: "#64748B",
      textAlign: "center",
      locked: false,
    })
  );

  elements.push(
    createPathElement("back_bottom_wave_1", "M0 7940C1200 7740 2400 8240 3400 8320C4400 8400 5000 8040 5398 7780V8060C5000 8300 4400 8660 3400 8620C2400 8580 1200 8140 0 8200Z", 0, 0, {
      zIndex: 5,
      fill: COLORS.yellow,
      locked: true,
    })
  );

  elements.push(
    createPathElement("back_bottom_wave_2", "M0 8200C1200 8140 2400 8580 3400 8620C4400 8660 5000 8300 5398 8060V8560H0Z", 0, 0, {
      zIndex: 6,
      fill: COLORS.blue,
      locked: true,
    })
  );

  elements.push(
    createPathElement("back_bottom_wave_3", "M0 7980C900 7840 1800 8060 2600 8120C1800 8340 800 8420 0 8360Z", 0, 0, {
      zIndex: 7,
      fill: COLORS.blue,
      locked: true,
    })
  );

  return { elements };
}

export function getDefaultTemplateDocument(): TemplateDocument {
  return JSON.parse(JSON.stringify(DEFAULT_TEMPLATE_DOCUMENT));
}

export const PROTECTED_BASELINE_DOCUMENT: TemplateDocument = JSON.parse(JSON.stringify(DEFAULT_TEMPLATE_DOCUMENT));