import * as XLSX from "xlsx";
import { extractBearerOrCookie } from "@/lib/auth.mjs";
import { handleOptions } from "@/lib/cors.mjs";

export async function OPTIONS(request) {
  return handleOptions(request);
}

export async function GET(request) {
  const session = extractBearerOrCookie(request);
  if (!session) {
    return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const wb = XLSX.utils.book_new();

  // Sheet 1: DATA (exact format expected by upload parser)
  const dataAoa = [
    ["S.NO", "NAME", "STATE", "AMOUNT", "TRACKING ID"],
    [1, "SAMPLE PARTY NAME (REPLACE ME)", "DELHI", 5000, "13090326373976"],
    [2, "SAMPLE BIGSHIP ORDER (REPLACE ME)", "MAHARASHTRA", 3200, "323808087"],
  ];
  const dataSheet = XLSX.utils.aoa_to_sheet(dataAoa);
  dataSheet["!cols"] = [
    { wch: 8 },
    { wch: 36 },
    { wch: 20 },
    { wch: 14 },
    { wch: 22 },
  ];
  // Force TRACKING ID column cells to text format so Excel doesn't convert long AWBs to 1.309E+13
  for (const cellRef of ["E2", "E3"]) {
    if (dataSheet[cellRef]) {
      dataSheet[cellRef].t = "s";
      dataSheet[cellRef].z = "@";
    }
  }
  XLSX.utils.book_append_sheet(wb, dataSheet, "DATA");

  // Sheet 2: INSTRUCTIONS
  const infoAoa = [
    ["Column Name", "Required", "Format / Notes", "Example"],
    ["S.NO", "Optional", "Serial number (1, 2, 3...)", "1"],
    ["NAME", "Yes", "Party / Customer / Invoice name", "ADCON ENTERPRISE"],
    ["STATE", "Optional", "Destination state", "WEST BENGAL"],
    ["AMOUNT", "Optional", "Numeric invoice amount (no commas needed)", "16800"],
    [
      "TRACKING ID",
      "Yes",
      "Delhivery AWB (13-15 digits) OR Bigship LR / AWB / Order ID. Format column as Text so long numbers don't turn into scientific notation.",
      "13090326373976",
    ],
  ];
  const infoSheet = XLSX.utils.aoa_to_sheet(infoAoa);
  infoSheet["!cols"] = [{ wch: 16 }, { wch: 12 }, { wch: 68 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, infoSheet, "INSTRUCTIONS");

  const buffer = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });

  return new Response(buffer, {
    status: 200,
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": 'attachment; filename="cargo-upload-template.xlsx"',
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": request.headers.get("origin") || "*",
    },
  });
}
