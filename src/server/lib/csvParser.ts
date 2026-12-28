/**
 * Zero-dependency RFC-4180 compliant CSV parser.
 * Handles UTF-8 BOM, CRLF/LF line endings, quoted fields with commas/newlines,
 * and escaped double quotes ("").
 */
export function parseCsvRows(rawContent: string): string[][] {
  const content = rawContent.charCodeAt(0) === 0xfeff ? rawContent.slice(1) : rawContent;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i];
    if (inQuotes) {
      if (ch === '"' && content[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || (ch === '\r' && content[i + 1] === '\n')) {
      if (ch === '\r') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (ch === '\r') {
      row.push(field);
      field = '';
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.length > 0)) {
      rows.push(row);
    }
  }

  return rows;
}

export function parseCsvRecords(rawContent: string): Array<Record<string, string>> {
  const rows = parseCsvRows(rawContent);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim());
  const records: Array<Record<string, string>> = [];
  for (let i = 1; i < rows.length; i++) {
    const values = rows[i];
    const rec: Record<string, string> = {};
    for (let j = 0; j < header.length; j++) {
      rec[header[j]] = (values[j] ?? '').trim();
    }
    records.push(rec);
  }
  return records;
}
