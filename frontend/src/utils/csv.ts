export interface ParsedCsvSummary {
  headers: string[];
  rows: Record<string, string>[];
  rowCount: number;
  columnCount: number;
  missingCells: number;
  duplicateRows: number;
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export function parseCsvPreview(text: string, maxPreviewRows = 120): ParsedCsvSummary {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return {
      headers: [],
      rows: [],
      rowCount: 0,
      columnCount: 0,
      missingCells: 0,
      duplicateRows: 0,
    };
  }

  const headers = splitCsvLine(lines[0]).map((h, idx) => h || `column_${idx + 1}`);
  const dataLines = lines.slice(1);
  const seen = new Set<string>();
  let duplicateRows = 0;
  let missingCells = 0;
  const rows: Record<string, string>[] = [];

  for (let i = 0; i < dataLines.length; i += 1) {
    const rawLine = dataLines[i];
    if (seen.has(rawLine)) {
      duplicateRows += 1;
    } else {
      seen.add(rawLine);
    }

    const values = splitCsvLine(rawLine);
    const rowObj: Record<string, string> = {};

    for (let c = 0; c < headers.length; c += 1) {
      const val = values[c] ?? '';
      if (val === '' || val.toLowerCase() === 'null' || val.toLowerCase() === 'nan') {
        missingCells += 1;
      }
      rowObj[headers[c]] = val;
    }

    if (rows.length < maxPreviewRows) {
      rows.push(rowObj);
    }
  }

  return {
    headers,
    rows,
    rowCount: dataLines.length,
    columnCount: headers.length,
    missingCells,
    duplicateRows,
  };
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.style.display = 'none';
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function exportRowsToCsv(
  filename: string,
  headers: string[],
  rows: (string | number | null | undefined)[][],
): void {
  const escapeCell = (cell: string | number | null | undefined): string => {
    const str = cell === null || cell === undefined ? '' : String(cell);
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  triggerBlobDownload(blob, filename);
}
