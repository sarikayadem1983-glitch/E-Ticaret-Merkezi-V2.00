import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { CompanyRoleDto } from '../invitations/invitations.dto.js';

/**
 * Replaces a member's whole access: `{ tenantRole: 'admin' }` or
 * `{ companyRoles: [...] }` (exactly one; checked in the service, like an
 * invitation). Owner is never assignable.
 */
export class UpdateAccessDto {
  @IsOptional()
  @IsIn(['admin'])
  tenantRole?: 'admin';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CompanyRoleDto)
  companyRoles?: CompanyRoleDto[];
}

/** USR-21: the owner proves who they are again before giving the store away. */
export class TransferOwnershipDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  /** TOTP or recovery code; required when the owner uses 2FA. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  code?: string;
}
