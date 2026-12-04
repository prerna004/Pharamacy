import { config } from '../config.js';
import { redactPII } from '../security/crypto.js';

export interface AiCompletionRequest {
  systemPrompt: string;
  userPrompt: string;
  maxTokens?: number;
}

export interface AiCompletionResponse {
  content: string;
  providerMode: 'LIVE_ZDR_LLM' | 'LOCAL_DETERMINISTIC_FALLBACK';
  model: string;
  estimatedCostUsd: number;
}

/**
 * Modular Zero-Data-Retention (ZDR) AI Provider abstraction.
 * Always scrubs PII before calling external endpoints and falls back cleanly
 * to local deterministic logic when API credentials are not configured.
 */
export async function invokeZdrAi(
  req: AiCompletionRequest,
  localFallback: () => string
): Promise<AiCompletionResponse> {
  const scrubbedUserPrompt = redactPII(req.userPrompt);

  if (config.aiProviderUrl && config.aiApiKey) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.aiApiKey}`,
      };
      if (config.aiZdrEnabled) {
        headers['X-Zero-Data-Retention'] = 'true';
      }

      const res = await fetch(`${config.aiProviderUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.aiModel,
          temperature: 0.1,
          max_tokens: req.maxTokens ?? 600,
          messages: [
            { role: 'system', content: req.systemPrompt },
            { role: 'user', content: scrubbedUserPrompt },
          ],
        }),
        signal: AbortSignal.timeout(8000),
      });

      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
          usage?: { total_tokens?: number };
        };
        const content = data.choices?.[0]?.message?.content?.trim();
        if (content) {
          const totalTokens = data.usage?.total_tokens ?? 500;
          // DeepSeek/Qwen quantized runtime estimate: ~$0.14 / 1M tokens
          const estimatedCostUsd = Number(((totalTokens / 1_000_000) * 0.14).toFixed(6));
          return {
            content,
            providerMode: 'LIVE_ZDR_LLM',
            model: config.aiModel,
            estimatedCostUsd,
          };
        }
      }
    } catch {
      // Graceful fallback below
    }
  }

  return {
    content: localFallback(),
    providerMode: 'LOCAL_DETERMINISTIC_FALLBACK',
    model: 'pharmaos-deterministic-edge-v1',
    estimatedCostUsd: 0,
  };
}
