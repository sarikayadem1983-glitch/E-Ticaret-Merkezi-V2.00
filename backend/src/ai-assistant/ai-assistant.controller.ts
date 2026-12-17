import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import {
  type AuthUser,
  CurrentUser,
  RequirePermissions,
} from '../auth/decorators.js';
import { STOCK_READ } from '../reports/reports.service.js';
import { AskQuestionDto } from './ai-assistant.dto.js';
import { AiAssistantService } from './ai-assistant.service.js';

@Controller('ai-assistant')
export class AiAssistantController {
  constructor(private readonly assistant: AiAssistantService) {}

  @Post('ask')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(STOCK_READ)
  ask(@CurrentUser() user: AuthUser, @Body() dto: AskQuestionDto) {
    return this.assistant.ask(user, dto);
  }
}
