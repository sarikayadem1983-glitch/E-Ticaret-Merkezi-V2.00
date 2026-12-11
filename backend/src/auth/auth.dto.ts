import { Transform } from 'class-transformer';
import {
  Equals,
  IsEmail,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PRIVACY_NOTICE_VERSION } from '../legal/privacy-notice.js';

const normalizeEmail = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() : value;

export class RegisterDto {
  @IsString()
  @Length(2, 100)
  tenantName: string;

  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'tenantSlug küçük harf, rakam ve tire içerebilir',
  })
  @Length(3, 50)
  tenantSlug: string;

  @IsString()
  @Length(2, 100)
  name: string;

  @Transform(normalizeEmail)
  @IsEmail()
  @MaxLength(254)
  email: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password: string;

  /** OPS-05: the privacy notice version the user accepted (must be current). */
  @Equals(PRIVACY_NOTICE_VERSION, {
    message: 'Aydınlatma metninin güncel sürümünü onaylayın',
  })
  privacyNoticeVersion: string;

  /** INF-15: CAPTCHA token required when CAPTCHA_PROVIDER != none. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  captchaToken?: string;
}

/** OPS-05: account erasure re-confirms the password. */
export class EraseAccountDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

export class LoginDto {
  @Transform(normalizeEmail)
  @IsEmail()
  email: string;

  @IsString()
  @MaxLength(128)
  password: string;

  /** INF-15: CAPTCHA token required after repeated failed login attempts. */
  @IsOptional()
  @IsString()
  @MaxLength(4096)
  captchaToken?: string;
}

export class RefreshTokenDto {
  @IsString()
  @Length(20, 200)
  refreshToken: string;
}

export class SwitchTenantDto {
  @IsUUID()
  tenantId: string;

  @IsString()
  @Length(20, 200)
  refreshToken: string;
}

export class AbortSwitchTenantDto {
  /** The token pair's refresh token returned by switch-tenant. */
  @IsString()
  @Length(20, 200)
  refreshToken: string;

  /** The refresh token that was sent to switch-tenant. */
  @IsString()
  @Length(20, 200)
  previousRefreshToken: string;
}
