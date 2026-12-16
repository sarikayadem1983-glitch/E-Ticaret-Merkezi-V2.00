import { IsBoolean, IsString, MaxLength, MinLength } from 'class-validator';

export class SetupTwoFactorDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class ConfirmTwoFactorDto {
  @IsString()
  @MinLength(6)
  @MaxLength(16)
  code!: string;
}

export class DisableTwoFactorDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(32)
  code!: string;
}

export class RegenerateRecoveryCodesDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(16)
  code!: string;
}

export class UpdateTwoFactorPolicyDto {
  @IsBoolean()
  require2faForAdmins!: boolean;
}

export class VerifyTwoFactorLoginDto {
  @IsString()
  @MinLength(20)
  @MaxLength(2048)
  challengeToken!: string;

  @IsString()
  @MinLength(6)
  @MaxLength(32)
  code!: string;
}
