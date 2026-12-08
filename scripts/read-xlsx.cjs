/* eslint-disable @typescript-eslint/no-require-imports */
// Usage: node scripts/read-xlsx.cjs [workbook.xlsx]  (default: the worker list)
const { loadSheetRows, loadWorkerSheetRows } = require("./worker-sheet.cjs");

const rows = process.argv[2] ? loadSheetRows(process.argv[2]) : loadWorkerSheetRows();

console.log(JSON.stringify(rows, null, 2));
