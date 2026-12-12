import { Module } from '@nestjs/common';
import { loadAiEngineConfig } from './ai-engine.config.js';
import { AiEngineService } from './ai-engine.service.js';
import { AiQuotaService } from './ai-quota.service.js';
import { AI_PROVIDER } from './providers/ai-provider.interface.js';
import { OpenAiCompatibleAiProvider } from './providers/openai-compatible.provider.js';
import { RuleAiProvider } from './providers/rule-ai.provider.js';

/**
 * AIE-01: Standalone AI engine module.
 * - Zero dependency on other domain modules (catalog, orders, inventory, etc.)
 * - Only writes tenant usage/cost metrics to `ai_usage_ledger`.
 * - Provider selection validated fail-closed at startup.
 */
@Module({
  providers: [
    AiQuotaService,
    AiEngineService,
    {
      provide: AI_PROVIDER,
      useFactory: () => {
        const config = loadAiEngineConfig(process.env);
        if (config.provider === 'openai-compatible') {
          return new OpenAiCompatibleAiProvider({
            apiKey: config.apiKey,
            model: config.model,
            baseUrl: config.baseUrl,
            timeoutMs: config.timeoutMs,
            maxOutputTokens: config.maxOutputTokens,
          });
        }
        return new RuleAiProvider();
      },
    },
  ],
  exports: [AiEngineService, AiQuotaService, AI_PROVIDER],
})
export class AiEngineModule {}
