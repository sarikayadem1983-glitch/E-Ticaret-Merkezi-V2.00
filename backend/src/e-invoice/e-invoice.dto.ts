import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  Max,
  Min,
  IsEmail,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';

export const PROVIDER_CODES = ['trendyol-efaturam'] as const;
export type ProviderCode = (typeof PROVIDER_CODES)[number];

/** EFT-01: integrator account. Credentials are write-only; responses are masked. */
export class CreateEInvoiceAccountDto {
  @IsIn(PROVIDER_CODES, { message: 'Desteklenmeyen entegratör' })
  provider!: ProviderCode;

  @IsIn(['test', 'live'])
  mode!: 'test' | 'live';

  @IsEmail({}, { message: 'Geçerli bir e-posta girin' })
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;

  @IsOptional()
  @Matches(/^[A-Z0-9]{3}$/, { message: 'Seri 3 büyük harf/rakam olmalı' })
  prefixEarsiv?: string;

  @IsOptional()
  @Matches(/^[A-Z0-9]{3}$/, { message: 'Seri 3 büyük harf/rakam olmalı' })
  prefixEfatura?: string;
}

export class UpdateEInvoiceAccountDto {
  @IsOptional()
  @IsIn(['test', 'live'])
  mode?: 'test' | 'live';

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** Credentials change only together (e-posta + parola). */
  @IsOptional()
  @IsEmail({}, { message: 'Geçerli bir e-posta girin' })
  @MaxLength(254)
  email?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password?: string;

  @IsOptional()
  @Matches(/^[A-Z0-9]{3}$/, { message: 'Seri 3 büyük harf/rakam olmalı' })
  prefixEarsiv?: string;

  @IsOptional()
  @Matches(/^[A-Z0-9]{3}$/, { message: 'Seri 3 büyük harf/rakam olmalı' })
  prefixEfatura?: string;
}

/** EFT-02: draft from an order. */
export class CreateEInvoiceDto {
  @IsUUID()
  orderId!: string;

  @IsOptional()
  @IsIn(['EARSIVFATURA', 'TICARIFATURA'])
  profile?: 'EARSIVFATURA' | 'TICARIFATURA';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** User's answer after checking the integrator portal for an unknown outcome. */
export class ResolveEInvoiceDto {
  @IsIn(['sent', 'not_sent'])
  result!: 'sent' | 'not_sent';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  providerInvoiceNo?: string;
}

/** EFT-03: cancel a sent e-invoice within its legal cancellation window. */
export class CancelEInvoiceDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3, { message: 'İptal nedeni en az 3 karakter olmalı' })
  @MaxLength(300)
  reason!: string;
}

/** EFT-03: records the outcome of an unconfirmed cancellation, or a portal e-Fatura cancellation. */
export class ResolveCancelDto {
  @IsIn(['cancelled', 'active'])
  result!: 'cancelled' | 'active';

  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(3, { message: 'İptal nedeni en az 3 karakter olmalı' })
  @MaxLength(300)
  reason?: string;
}

export class CreditNoteLineDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  index!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity!: number;
}

/** EFT-03: create a credit note (iade faturası) draft from a sent SATIS invoice. */
export class CreateCreditNoteDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1, { message: 'En az bir iade kalemi seçin' })
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreditNoteLineDto)
  items?: CreditNoteLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

/** EFT-05: calendar month in Turkish time. */
export class ExportEInvoicesQuery {
  @Matches(/^20\d{2}-(0[1-9]|1[0-2])$/, { message: 'Ay YYYY-AA biçiminde olmalı' })
  month!: string;
}

/** FKC-02: invoice list filters; page/per_page like the other lists (snake_case). */
export class ListEInvoicesQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  per_page: number = 50;

  @IsOptional()
  @IsIn(['draft', 'sent', 'cancelled'])
  status?: 'draft' | 'sent' | 'cancelled';

  @IsOptional()
  @IsIn(['none', 'sending', 'sent', 'test', 'failed', 'unknown'])
  issue_state?: 'none' | 'sending' | 'sent' | 'test' | 'failed' | 'unknown';

  @IsOptional()
  @IsIn(['test', 'live'])
  mode?: 'test' | 'live';

  /** Created on or after (ISO date/time). */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Created before (ISO date/time). */
  @IsOptional()
  @IsDateString()
  to?: string;
}

/** FKC-04: preview (dry-run) desktop FaturaKes backup migration. */
export class DesktopMigrationPreviewDto {
  /** Target cloud e-invoice account under the company (credentials are NOT imported). */
  @IsUUID()
  accountId!: string;

  /** Encrypted `FaturaKes-backup-v1` envelope from desktop FaturaKes. */
  @IsOptional()
  @IsObject()
  envelope?: Record<string, unknown>;

  /** Password for the encrypted `FaturaKes-backup-v1` envelope (12-256 chars). */
  @IsOptional()
  @IsString()
  @MinLength(12)
  @MaxLength(256)
  password?: string;

  /** Optional already-decrypted FaturaKes v1 snapshot (orders + invoices). */
  @IsOptional()
  @IsObject()
  snapshot?: Record<string, unknown>;

  /** Whether desktop `draft` invoices should be imported (default false). */
  @IsOptional()
  @IsBoolean()
  includeDrafts?: boolean;
}

/** FKC-04: execute customer-confirmed desktop FaturaKes backup migration. */
export class DesktopMigrationImportDto extends DesktopMigrationPreviewDto {
  /** Explicit customer confirmation is mandatory before writing migrated records. */
  @IsBoolean()
  confirm!: boolean;
}

/** EFT-04: send a sent e-invoice's HTTPS link to the order's marketplace (Trendyol/Hepsiburada). */
export class SendInvoiceLinkDto {
  @IsString()
  @MaxLength(1000)
  @Matches(/^https:\/\/[^\s]+$/, { message: 'Geçerli bir HTTPS fatura bağlantısı girin' })
  invoiceLink!: string;

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{1,64}$/, { message: 'Geçerli bir paket numarası girin' })
  shipmentPackageId!: string;
}
