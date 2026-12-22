import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export const CHANNEL_QUESTION_STATUSES = [
  'WAITING',
  'ANSWERED',
  'REPORTED',
  'REJECTED',
  'UNANSWERED',
] as const;

export type ChannelQuestionStatus = (typeof CHANNEL_QUESTION_STATUSES)[number];

const emptyToUndefined = ({ value }: { value: unknown }) =>
  value === '' || value === null ? undefined : value;

const optionalInt = ({ value }: { value: unknown }) => {
  if (value === '' || value === null || value === undefined) return undefined;
  return Number(value);
};

export class ListChannelQuestionsQuery {
  @IsOptional()
  @Transform(optionalInt)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Transform(optionalInt)
  @IsInt()
  @Min(1)
  @Max(100)
  per_page: number = 20;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsUUID()
  company_id?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(CHANNEL_QUESTION_STATUSES)
  status?: ChannelQuestionStatus;
}
