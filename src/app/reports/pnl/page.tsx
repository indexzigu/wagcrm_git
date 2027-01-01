import { PnlReportClient } from "@/components/crm/pnl-report-client";
import { getCachedPnlReportData, getCachedPnlYears } from "@/lib/cached-crm-data";
import { pickPnlYear } from "@/lib/pnl-report";

export default async function PnlReportPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string | string[] }>;
}) {
  const [{ year }, pnlYears] = await Promise.all([searchParams, getCachedPnlYears()]);
  const report = await getCachedPnlReportData(pickPnlYear(year, pnlYears));

  return <PnlReportClient report={report} years={pnlYears.years} />;
}
