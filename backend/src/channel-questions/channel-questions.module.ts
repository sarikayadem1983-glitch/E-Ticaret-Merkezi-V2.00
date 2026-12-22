import { Module } from '@nestjs/common';
import { AccessModule } from '../access/access.module.js';
import { ChannelQuestionsController } from './channel-questions.controller.js';
import { ChannelQuestionsService } from './channel-questions.service.js';

/** Sole owner of `channel_questions`; exported for marketplace sync handlers. */
@Module({
  imports: [AccessModule],
  controllers: [ChannelQuestionsController],
  providers: [ChannelQuestionsService],
  exports: [ChannelQuestionsService],
})
export class ChannelQuestionsModule {}
