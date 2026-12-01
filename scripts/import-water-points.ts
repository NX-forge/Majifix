import "dotenv/config";
import { PrismaClient } from "../src/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

type SourceConfig = { file: string; county: string; prefix: string; kind: "borehole" | "mixed" };
type CsvRow = { rowNumber: number; values: Record<string, string> };
type WaterPointInput = {
  code: string;
  name: string;
  type: "BOREHOLE" | "HANDPUMP" | "MOTORISED_SYSTEM" | "SPRING" | "OTHER";
  county: string;
  subCounty: string | null;
  community: string | null;
  latitude: number | null;
  longitude: number | null;
  peopleServed: number | null;
  servesSchool: boolean | null;
  servesHealthFacility: boolean | null;
  alternativeWaterAvailable: boolean | null;
  status: "UNKNOWN";
  sourceDataset: string;
  sourceRowNumber: number;
  sourceData: Record<string, string>;
};

const sources: SourceConfig[] = [
  { file: "Garissa_cleaned.csv", county: "Garissa", prefix: "GAR", kind: "borehole" },
  { file: "Isiolo_water_points_cleaned - Isiolo_water_points_cleaned.csv", county: "Isiolo", prefix: "ISI", kind: "mixed" },
  { file: "Marsabit.csv", county: "Marsabit", prefix: "MAR", kind: "mixed" },
  { file: "Turkana.csv", county: "Turkana", prefix: "TUR", kind: "borehole" },
  { file: "Wajir.csv", county: "Wajir", prefix: "WAJ", kind: "mixed" },
];

function parseCsv(text: string, filename: string): CsvRow[] {
  const input = text.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];
    if (quoted) {
      if (char === '"' && input[index + 1] === '"') { cell += '"'; index += 1; }
      else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell.length === 0) quoted = true;
    else if (char === ",") { record.push(cell); cell = ""; }
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && input[index + 1] === "\n") index += 1;
      record.push(cell); cell = "";
      if (record.some((value) => value.trim() !== "")) records.push(record);
      record = [];
    } else cell += char;
  }
  if (quoted) throw new Error(`${filename}: unterminated quoted CSV field.`);
  if (cell !== "" || record.length > 0) { record.push(cell); if (record.some((value) => value.trim() !== "")) records.push(record); }
  if (records.length === 0) throw new Error(`${filename}: no CSV header or data rows found.`);

  const rawHeaders = records[0];
  const headers = rawHeaders.map((header, index) => header.trim() || `unnamed_column_${index + 1}`);
  const seen = new Map<string, number>();
  const uniqueHeaders = headers.map((header) => {
    const occurrence = (seen.get(header) ?? 0) + 1;
    seen.set(header, occurrence);
    return occurrence === 1 ? header : `${header}_${occurrence}`;
  });

  return records.slice(1).map((values, index) => {
    const extras = values.slice(uniqueHeaders.length);
    if (extras.some((value) => value.trim() !== "")) throw new Error(`${filename}, data row ${index + 1}: has non-empty values beyond the header columns.`);
    const normalizedValues = uniqueHeaders.map((_, column) => values[column] ?? "");
    return { rowNumber: index + 1, values: Object.fromEntries(uniqueHeaders.map((header, column) => [header, normalizedValues[column].trim()])) };
  });
}

function headerKey(value: string) { return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(); }
function value(row: CsvRow, ...keys: string[]): string {
  const wanted = new Set(keys.map(headerKey));
  for (const [key, cell] of Object.entries(row.values)) if (wanted.has(headerKey(key)) && cell.trim()) return cell.trim();
  return "";
}
function parseNumber(text: string): number | null {
  const cleaned = text.replaceAll(",", "").trim();
  if (!cleaned || /^(n\/?a|na|null|none|unknown|-)$/i.test(cleaned)) return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}
function mapType(text: string, kind: SourceConfig["kind"]): WaterPointInput["type"] {
  if (kind === "borehole") return "BOREHOLE";
  const normalized = headerKey(text);
  if (normalized.includes("spring")) return "SPRING";
  if (normalized.includes("borehole") || normalized === "bh" || normalized === "b h") return "BOREHOLE";
  if (normalized.includes("handpump") || normalized.includes("hand pump")) return "HANDPUMP";
  if (normalized.includes("motorised") || normalized.includes("motorized")) return "MOTORISED_SYSTEM";
  return "OTHER";
}
function explicitBoolean(row: CsvRow, keys: string[]): boolean | null {
  const text = value(row, ...keys).toLowerCase();
  if (["yes", "y", "true", "1"].includes(text)) return true;
  if (["no", "n", "false", "0"].includes(text)) return false;
  return null;
}
function sourceRecord(row: CsvRow): Record<string, string> {
  return Object.fromEntries(Object.entries(row.values).filter(([key]) => !/manager|phone|email|contact|owner/i.test(key)));
}
function toWaterPoint(row: CsvRow, source: SourceConfig): { point: WaterPointInput; coordinateIssue: boolean; typeUnmapped: boolean } {
  const sourceType = value(row, "waterpoint type", "water point type", "source_", "source", "type");
  const latitude = parseNumber(value(row, "latitude", "lat"));
  const longitude = parseNumber(value(row, "longitude_decimal", "longitude", "lon", "long"));
  const coordinatesValid = latitude !== null && longitude !== null && !(latitude === 0 && longitude === 0)
    && latitude >= -4.8 && latitude <= 5.5 && longitude >= 33.5 && longitude <= 42.5;
  const people = parseNumber(value(row, "total no.of people", "total no of people", "people served", "estimated people served"));
  const name = value(row, "name", "location") || `Unnamed water point ${String(row.rowNumber).padStart(4, "0")}`;
  const countyLocation = value(row, "sub county", "subcounty", "sub county name");
  const community = value(row, "village community", "village", "community");
  const point: WaterPointInput = {
    code: `${source.prefix}-IMP-${String(row.rowNumber).padStart(4, "0")}`,
    name: name.slice(0, 120),
    type: mapType(sourceType, source.kind),
    county: source.county,
    subCounty: countyLocation ? countyLocation.slice(0, 80) : null,
    community: community ? community.slice(0, 100) : null,
    latitude: coordinatesValid ? latitude : null,
    longitude: coordinatesValid ? longitude : null,
    peopleServed: people !== null && Number.isInteger(people) && people >= 0 && people <= 1_000_000 ? people : null,
    servesSchool: explicitBoolean(row, ["serves school", "school served"]),
    servesHealthFacility: explicitBoolean(row, ["serves health facility", "health facility served"]),
    alternativeWaterAvailable: explicitBoolean(row, ["alternative water available", "alternative source available"]),
    status: "UNKNOWN",
    sourceDataset: source.file,
    sourceRowNumber: row.rowNumber,
    sourceData: sourceRecord(row),
  };
  return { point, coordinateIssue: !coordinatesValid, typeUnmapped: source.kind === "mixed" && !sourceType };
}

async function main() {
  const apply = process.argv.includes("--apply");
  const { readFile } = await import("node:fs/promises");
  const parsed = await Promise.all(sources.map(async (source) => {
    const text = await readFile(`data/${source.file}`, "utf8");
    const rows = parseCsv(text, source.file);
    return { source, rows };
  }));
  const converted = parsed.flatMap(({ source, rows }) => rows.map((row) => ({ ...toWaterPoint(row, source), source })));
  const codes = new Set<string>();
  for (const item of converted) {
    if (codes.has(item.point.code)) throw new Error(`Generated duplicate import code ${item.point.code}.`);
    codes.add(item.point.code);
    if (item.point.name.length < 3) throw new Error(`${item.source.file}, row ${item.point.sourceRowNumber}: water-point name is too short.`);
  }

  const countsByCounty = Object.fromEntries(sources.map((source) => [source.county, converted.filter((item) => item.source.county === source.county).length]));
  const sourceStatuses = converted.filter(({ point }) => Object.entries(point.sourceData).some(([key, cell]) => /status/i.test(key) && cell.trim())).length;
  const validationReport = {
    mode: "VALIDATE ONLY",
    sourceFiles: parsed.map(({ source, rows }) => ({ file: source.file, county: source.county, rows: rows.length })),
    candidateRows: converted.length,
    candidateRowsByCounty: countsByCounty,
    rowsWithoutUsableCoordinates: converted.filter((item) => item.coordinateIssue).length,
    rowsWithMissingSourceType: converted.filter((item) => item.typeUnmapped).length,
    rowsWithSourceStatus: sourceStatuses,
    rowsWithPopulationEstimate: converted.filter(({ point }) => point.peopleServed !== null).length,
    currentStatusSetToUnknown: converted.length,
    note: "Source status and survey measurements are preserved in restricted source metadata; imported service status remains Unknown pending field verification.",
  };
  if (process.argv.includes("--validate-only")) {
    console.info(JSON.stringify(validationReport, null, 2));
    return;
  }

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required to check the import against the registry.");
  const adapter = new PrismaPg({ connectionString });
  const prisma = new PrismaClient({ adapter });
  try {
    const existingCounts = await prisma.waterPoint.groupBy({ by: ["county"], _count: { _all: true }, orderBy: { county: "asc" } });
    const existingByCode = new Map<string, { sourceDataset: string | null; sourceRowNumber: number | null }>();
    for (let offset = 0; offset < converted.length; offset += 500) {
      const batchCodes = converted.slice(offset, offset + 500).map(({ point }) => point.code);
      const existing = await prisma.waterPoint.findMany({ where: { code: { in: batchCodes } }, select: { code: true, sourceDataset: true, sourceRowNumber: true } });
      for (const item of existing) existingByCode.set(item.code, { sourceDataset: item.sourceDataset, sourceRowNumber: item.sourceRowNumber });
    }
    const conflicts = converted.filter(({ point }) => {
      const existing = existingByCode.get(point.code);
      return existing && (existing.sourceDataset !== point.sourceDataset || existing.sourceRowNumber !== point.sourceRowNumber);
    });
    if (conflicts.length) throw new Error(`Import stopped: ${conflicts.length} generated codes already belong to other records. No rows were written.`);
    const pending = converted.filter(({ point }) => !existingByCode.has(point.code)).map(({ point }) => point);
    const report = {
      mode: apply ? "APPLY" : "DRY RUN",
      sourceFiles: parsed.map(({ source, rows }) => ({ file: source.file, county: source.county, rows: rows.length })),
      candidateRows: converted.length,
      existingRowsByCounty: Object.fromEntries(existingCounts.map(({ county, _count }) => [county, _count._all])),
      candidateRowsByCounty: countsByCounty,
      alreadyImported: converted.length - pending.length,
      newRowsToCreate: pending.length,
      rowsWithoutUsableCoordinates: converted.filter((item) => item.coordinateIssue).length,
      rowsWithUnmappedType: converted.filter((item) => item.typeUnmapped).length,
      currentStatusSetToUnknown: converted.length,
      note: "Source status and survey measurements are preserved in restricted source metadata; imported service status remains Unknown pending field verification.",
    };
    console.info(JSON.stringify(report, null, 2));
    if (!apply) { console.info("Dry run only. Pass --apply after reviewing this report to create records."); return; }
    if (pending.length === 0) { console.info("No new records to import."); return; }

    let createdTotal = 0;
    await prisma.$transaction(async (tx) => {
      for (let offset = 0; offset < pending.length; offset += 200) {
        const batch = pending.slice(offset, offset + 200);
        const created = await tx.waterPoint.createManyAndReturn({
          data: batch,
          select: { id: true, code: true, county: true, sourceDataset: true, sourceRowNumber: true },
        });
        await tx.auditLog.createMany({ data: created.map((point) => ({
          actorId: "SYSTEM_WATER_POINT_IMPORT",
          actorEmail: "system-import@majifix.local",
          action: "WATER_POINT_IMPORTED",
          entityType: "WaterPoint",
          entityId: point.id,
          metadata: { code: point.code, county: point.county, sourceDataset: point.sourceDataset, sourceRowNumber: point.sourceRowNumber },
        })) });
        createdTotal += created.length;
      }
    }, { maxWait: 15_000, timeout: 120_000 });
    console.info(JSON.stringify({ created: createdTotal, transaction: "committed", auditEvents: createdTotal }, null, 2));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error("Water-point import failed.", error);
  process.exitCode = 1;
});
