export function csvCell(value: string | number | null): string {
  const text = value == null ? "" : String(value);
  const safeText = /^[\s\u0000-\u001f]*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}
