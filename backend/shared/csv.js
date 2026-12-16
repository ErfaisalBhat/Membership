// CSV files the admin downloads and opens in Excel.

// One quoted cell. Text Excel would run as a formula (=, +, -, @ ...) gets a leading '.
function cell(v) {
  let s = v == null ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

// Sends rows (arrays) under the header as "<name>-<yyyy-mm-dd>.csv".
function sendCsv(res, name, header, rows) {
  const lines = [header, ...rows].map((row) => row.map(cell).join(","));
  const stamp = new Date().toISOString().slice(0, 10);
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}-${stamp}.csv"`);
  res.send("﻿" + lines.join("\r\n")); // BOM so Excel reads UTF-8 names correctly
}

module.exports = { cell, sendCsv };
