export type ReportValue = string | number | null;

export interface ReportSection {
  id: string;
  title: string;
  notes: string[];
  tables: { title: string; columns: string[]; rows: ReportValue[][] }[];
}

export interface MorningReport {
  version: 2;
  provenance: 'recorded';
  shiftId: string;
  sources: string[];
  sections: ReportSection[];
  log: { at: string; type: string; subject: string; detail: string }[];
}
