import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { AI_CHANNELS, type AiChannel } from './ai-prompt.engine.js';

export class GenerateSuggestionDto {
  @IsUUID('4')
  productId!: string;

  @IsIn(AI_CHANNELS)
  channel!: AiChannel;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  hints?: string;
}

export class ApplySuggestionDto {
  /** Explicit human confirmation required before mutating Product. */
  @IsBoolean()
  confirm!: boolean;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(250)
  overrideTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  overrideDescription?: string;
}

export class ListSuggestionsQuery {
  @IsOptional()
  @IsUUID('4')
  productId?: string;

  @IsOptional()
  @IsIn(['pending', 'applied', 'rejected'])
  status?: 'pending' | 'applied' | 'rejected';
}

export class UsageQuery {
  @IsOptional()
  @Matches(/^[0-9]{4}-(0[1-9]|1[0-2])$/)
  period?: string;
}

export class BulkEnrichDto {
  @IsIn(AI_CHANNELS)
  channel!: AiChannel;

  /** Target product IDs (max 50). If omitted, enriches up to 50 company products. */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  productIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  hints?: string;
}

/** AIU-02: Extract color, material and category suggestions from a product image. */
export class ExtractImageAttributesDto {
  @IsUUID('4')
  productId!: string;

  /** Optional specific image belonging to productId; defaults to primary image (position 0). */
  @IsOptional()
  @IsUUID('4')
  imageId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  hints?: string;
}

/** IMG-03: white-background version of a product image (preview, or added as a new image). */
export class CleanBackgroundDto {
  @IsUUID('4')
  productId!: string;

  /** Optional specific image of productId; defaults to the primary image. */
  @IsOptional()
  @IsUUID('4')
  imageId?: string;

  /** false (default): preview only. true: add the result as a NEW image; the original is kept. */
  @IsOptional()
  @IsBoolean()
  apply?: boolean;
}

/** AIU-02: Apply user-confirmed image attributes to the product. */
export class ApplyImageAttributesDto {
  @IsUUID('4')
  productId!: string;

  /** Explicit human confirmation required before mutating Product. */
  @IsBoolean()
  confirm!: boolean;

  @IsOptional()
  @IsUUID('4')
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  color?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  material?: string;

  @IsOptional()
  @IsBoolean()
  appendToDescription?: boolean;
}
