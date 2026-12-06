/**
 * Shared request handling for the brand order upload routes (preview + save).
 * Responses carry fixed codes only — never file names, sheet text or cell values (PII).
 */
import { NextResponse } from "next/server";
import { z } from "zod";
import { getPrisma } from "@/lib/prisma";
import {
  MAX_UPLOAD_BYTES,
  detectOrderSheet,
  parseOrderRows,
  readOrderWorkbook,
  type OrderColumn,
  type OrderSheetSelection,
  type ParsedOrderLine,
} from "./parse-order-sheet";

const ALLOWED_EXTENSIONS = new Set(["xlsx", "xls", "csv"]);

const ORDER_COLUMNS = [
  "orderedAt", "orderKey", "lineKey", "product", "option", "quantity", "amount", "status",
  "buyerName", "buyerPhone", "recipientName", "recipientPhone", "address", "addressDetail", "zipCode",
] as const satisfies readonly OrderColumn[];

export const selectionSchema = z.object({
  sheetName: z.string().min(1).max(200),
  headerRow: z.number().int().min(0).max(50),
  mapping: z.partialRecord(z.enum(ORDER_COLUMNS), z.number().int().min(0).max(500)),
  returnSheets: z.array(z.string().max(200)).max(20),
});

const fail = (code: string, status = 400) => NextResponse.json({ code }, { status });

export type ParsedUpload = {
  selection: OrderSheetSelection;
  headers: string[];
  lines: ParsedOrderLine[];
  skipped: number;
};

/**
 * Reads the multipart body, checks the campaign, parses the file. When the form carries a
 * `selection` (owner-confirmed mapping) it is used as-is; otherwise the header is detected.
 */
export async function parseUploadRequest(
  request: Request,
  campaignId: string,
): Promise<{ ok: true; upload: ParsedUpload } | { ok: false; response: NextResponse }> {
  const campaign = await getPrisma().salesCampaign.findUnique({ where: { id: campaignId }, select: { id: true, orderCampaignId: true } });
  if (!campaign) return { ok: false, response: fail("CAMPAIGN_NOT_FOUND", 404) };
  // Naver-linked campaigns already get their orders (and buyer identities) from the sync —
  // an upload would count the same buyers twice in the repurchase metric.
  if (campaign.orderCampaignId) return { ok: false, response: fail("CAMPAIGN_ORDER_LINKED", 409) };

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return { ok: false, response: fail("FILE_REQUIRED") };
  }
  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, response: fail("FILE_REQUIRED") };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, response: fail("FILE_TOO_LARGE", 413) };
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED_EXTENSIONS.has(ext)) return { ok: false, response: fail("FILE_TYPE") };

  const workbook = readOrderWorkbook(Buffer.from(await file.arrayBuffer()));
  if (!workbook.ok) return { ok: false, response: fail(workbook.code) };

  const detected = detectOrderSheet(workbook.sheets);
  let selection: OrderSheetSelection;
  let headers: string[] = [];
  const rawSelection = form.get("selection");
  if (typeof rawSelection === "string" && rawSelection.length > 0) {
    let json: unknown;
    try {
      json = JSON.parse(rawSelection);
    } catch {
      return { ok: false, response: fail("MAPPING_INCOMPLETE") };
    }
    const parsed = selectionSchema.safeParse(json);
    if (!parsed.success) return { ok: false, response: fail("MAPPING_INCOMPLETE") };
    selection = parsed.data;
    const sheet = workbook.sheets.find((s) => s.sheetName === selection.sheetName);
    headers = (sheet?.rows[selection.headerRow] ?? []).map((cell) => String(cell ?? "").trim());
    // Every mapped column must exist in the chosen header row — otherwise the owner confirmed a
    // mapping against a different file and the parse would silently read blanks.
    if (!sheet || Object.values(selection.mapping).some((index) => index === undefined || index >= headers.length)) {
      return { ok: false, response: fail("MAPPING_INCOMPLETE") };
    }
  } else {
    if (!detected.ok) return { ok: false, response: fail(detected.code) };
    const { headers: detectedHeaders, ...rest } = detected;
    selection = { sheetName: rest.sheetName, headerRow: rest.headerRow, mapping: rest.mapping, returnSheets: rest.returnSheets };
    headers = detectedHeaders;
  }

  const result = parseOrderRows(workbook.sheets, selection);
  if (!result.ok) return { ok: false, response: fail(result.code) };
  return { ok: true, upload: { selection, headers, lines: result.lines, skipped: result.skipped } };
}
