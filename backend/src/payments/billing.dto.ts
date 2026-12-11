import { IsIn, IsString, Matches, MaxLength } from 'class-validator';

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
