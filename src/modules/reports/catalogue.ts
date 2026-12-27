/** Every report there is. Its columns, filters, who may open it and its query are one entry. */
import "server-only";

import type { Report } from "./define";
import { diagnosticReports, inpatientReports, outpatientReports, recordReports, theatreReports } from "./queries/care";
import { cash, incomeReports, taxReports } from "./queries/money";
import { qualityReports } from "./queries/quality";
import { pharmacyReports, storeReports } from "./queries/stock";

export const REPORTS: Report[] = [
  ...cash, ...incomeReports, ...taxReports, ...outpatientReports, ...inpatientReports, ...diagnosticReports, ...pharmacyReports, ...storeReports, ...theatreReports, ...recordReports, ...qualityReports,
];
export const reportOf = (key: string) => REPORTS.find((r) => r.key === key) ?? null;
