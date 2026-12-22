import { Controller, Get, Query } from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { ListChannelQuestionsQuery } from './channel-questions.dto.js';
import {
  ChannelQuestionsService,
  READ,
} from './channel-questions.service.js';

@Controller('channel-questions')
export class ChannelQuestionsController {
  constructor(private readonly questions: ChannelQuestionsService) {}

  @Get()
  @RequirePermissions(READ)
  list(
    @CurrentUser() user: AuthUser,
    @Query() query: ListChannelQuestionsQuery,
  ) {
    return this.questions.list(user, query);
  }
}
