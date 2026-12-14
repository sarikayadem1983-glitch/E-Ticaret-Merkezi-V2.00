import {
  ArrayNotEmpty,
  ArrayUnique,
  IsIn,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { MODULES, type ModuleCode } from '../plans/modules.catalog.js';

/** SUB-03: create an idempotent hosted checkout session for a paid plan. */
export class CreateCheckoutDto {
  @IsIn(['starter', 'pro', 'business'], {
    message: 'Geçerli ücretli paket seçin (starter, pro, business)',
  })
  planCode!: 'starter' | 'pro' | 'business';

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,100}$/, {
    message: 'idempotencyKey 8-100 karakter (A-Z, a-z, 0-9, _, -) olmalı',
  })
  idempotencyKey!: string;

  @IsString()
  @MaxLength(500)
  @Matches(/^https:\/\/[^\s]+$/, {
    message: 'returnUrl geçerli bir HTTPS adresi olmalı',
  })
  returnUrl!: string;
}

/** OPS-04: the portals to pay for; the price is always computed on the server. */
export class PortalCheckoutDto {
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsIn(MODULES, { each: true, message: 'Geçerli portal seçin' })
  modules!: ModuleCode[];

  @IsString()
  @Matches(/^[A-Za-z0-9_-]{8,100}$/, {
    message: 'idempotencyKey 8-100 karakter (A-Z, a-z, 0-9, _, -) olmalı',
  })
  idempotencyKey!: string;

  @IsString()
  @MaxLength(500)
  @Matches(/^https:\/\/[^\s]+$/, {
    message: 'returnUrl geçerli bir HTTPS adresi olmalı',
  })
  returnUrl!: string;
}

export class TestPaymentDto {
  @IsString()
  @Matches(/^mock_[0-9a-f]{24}$/, { message: 'Geçersiz test ödemesi' })
  sessionId!: string;
}
