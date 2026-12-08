/* eslint-disable @typescript-eslint/no-require-imports */
const path = require("node:path");
const XLSX = require("xlsx");
const iconv = require("iconv-lite");

const workbookPath = path.join(
  __dirname,
  "..",
  "lib",
  "mocks",
  "רשימת עובדים ת.ז 25.11.2025.xlsx",
);

const decodeCell = (value) => {
  if (typeof value !== "string") {
    return value;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  if (/[\u0590-\u05FF]/.test(trimmed)) {
    return trimmed;
  }

  // Only Latin-1 range text can be legacy Windows-1255 bytes; keep anything else (₪, €).
  if (/[^\x00-\xff]/.test(trimmed)) {
    return trimmed;
  }

  const buffer = Buffer.alloc(trimmed.length);
  for (let i = 0; i < trimmed.length; i += 1) {
    buffer[i] = trimmed.charCodeAt(i);
  }

  const decoded = iconv.decode(buffer, "win1255").trim();
  return decoded || trimmed;
};

// Rows (arrays of cells) of the first sheet of any workbook, with legacy
// Windows-1255 Hebrew text decoded. Also used by import-landed-costs.mjs.
function loadSheetRows(filePath, sheetIndex = 0, options = { defval: null }) {
  const workbook = XLSX.readFile(filePath);
  const sheet = workbook.Sheets[workbook.SheetNames[sheetIndex]];
  if (!sheet) throw new Error(`Sheet ${sheetIndex} not found in ${filePath}`);
  const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, ...options });
  return rawRows.map((row) => row.map((cell) => decodeCell(cell)));
}

function loadWorkerSheetRows() {
  return loadSheetRows(workbookPath, 0, {});
}

module.exports = {
  loadSheetRows,
  loadWorkerSheetRows,
};


