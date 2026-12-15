import { Coverage } from "./market-coverage/Coverage";
import { Migration } from "./migration/Migration";
import { RealizedAnalysis } from "./realized-analysis/RealizedAnalysis";
import type { JournalFeature } from "./types";
import { Executions } from "./executions/Executions";
import { OpeningPositions } from "./opening-positions/OpeningPositions";
import { IncomeCharges } from "./income-charges/IncomeCharges";
import { Ipos } from "./ipos/Ipos";
import { Snapshots } from "./snapshots/Snapshots";
import { History } from "./history/History";
import { Imports } from "./imports/Imports";
import { Reviews } from "./reviews/Reviews";
import { Valuations } from "./valuations/Valuations";
import { CompanyActions } from "./company-actions/CompanyActions";
import { Symbols } from "./symbols/Symbols";
import { Backups } from "./backups/Backups";
export const features: JournalFeature[] = [
  { id: "executions", label: "Executions & positions", component: Executions },
  {
    id: "realized-analysis",
    label: "Realized analysis",
    component: RealizedAnalysis,
  },
  { id: "symbols", label: "Symbols & search", component: Symbols },
  { id: "valuations", label: "Holdings & valuation", component: Valuations },
  { id: "coverage", label: "Market coverage", component: Coverage },
  { id: "reviews", label: "Execution reviews", component: Reviews },
  { id: "history", label: "History & order", component: History },
  {
    id: "opening-positions",
    label: "Opening positions",
    component: OpeningPositions,
  },
  {
    id: "company-actions",
    label: "Company actions",
    component: CompanyActions,
  },
  { id: "ipos", label: "IPO records", component: Ipos },
  { id: "income-charges", label: "Income & charges", component: IncomeCharges },
  {
    id: "snapshots",
    label: "Statement & account snapshots",
    component: Snapshots,
  },
  { id: "imports", label: "Historical intake", component: Imports },
  { id: "migration", label: "Migration reconciliation", component: Migration },
  { id: "backups", label: "Data & backup", component: Backups },
];
