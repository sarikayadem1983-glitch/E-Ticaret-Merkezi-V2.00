import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

class SupplierFields {
  @IsOptional()
  @IsString()
  @Length(1, 20)
  taxNumber?: string;

  @IsOptional()
  @IsEmail()
  @Length(3, 254)
  email?: string;

  @IsOptional()
  @IsString()
  @Length(1, 30)
  phone?: string;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  note?: string;
}

export class CreateSupplierDto extends SupplierFields {
  @IsUUID()
  companyId!: string;

  @Transform(trim)
  @IsString()
  @Length(1, 200)
  name!: string;
}

export class UpdateSupplierDto extends SupplierFields {
  @IsOptional()
  @Transform(trim)
  @IsString()
  @Length(1, 200)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class OrderLineDto {
  @IsUUID()
  variantId!: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;

  /** TRY, VAT excluded. */
  @IsOptional()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  unitCost?: string;
}

export class CreateOrderDto {
  @IsUUID()
  supplierId!: string;

  @IsUUID()
  warehouseId!: string;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  note?: string;

  @IsOptional()
  @IsDateString()
  expectedAt?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((l: OrderLineDto) => l.variantId)
  @ValidateNested({ each: true })
  @Type(() => OrderLineDto)
  lines!: OrderLineDto[];
}

export class ReceiptLineDto {
  @IsUUID()
  lineId!: string;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;
}

export class CreateReceiptDto {
  /** Chosen by the client; repeating it never moves stock twice. */
  @IsUUID()
  receiptKey!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique((l: ReceiptLineDto) => l.lineId)
  @ValidateNested({ each: true })
  @Type(() => ReceiptLineDto)
  lines!: ReceiptLineDto[];
}

export class ListPurchasingQuery {
  @IsOptional()
  @IsUUID()
  company_id?: string;
}
