import { IsIn, IsOptional, IsUUID } from 'class-validator';

export const REPORT_TYPES = ['sales', 'stock'] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export const EXPORT_FORMATS = ['xlsx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const REPORT_CADENCES = ['daily', 'weekly', 'monthly'] as const;
export type ReportCadence = (typeof REPORT_CADENCES)[number];

export class CreateReportScheduleDto {
  @IsIn(REPORT_TYPES)
  reportType!: ReportType;

  @IsIn(EXPORT_FORMATS)
  format!: ExportFormat;

  @IsIn(REPORT_CADENCES)
  cadence!: ReportCadence;

  /** Must be an active user in the current tenant with permission to read this report. */
  @IsUUID('4')
  recipientUserId!: string;

  @IsOptional()
  @IsUUID('4')
  companyId?: string;
}
