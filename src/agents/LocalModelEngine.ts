/**
 * LocalModelEngine — optional in-browser GGUF inference adapter stub.
 * Keeps the build cleanly self-contained without bundling multi-GB weights.
 * When no local model is loaded, LLMBrainAdapter automatically falls back to
 * the fast local UtilityGOAPBrain.
 */
export interface LocalChatOptions {
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

class LocalModelEngine {
  ready = false;

  async chat(_prompt: string, _opts?: LocalChatOptions): Promise<string> {
    throw new Error('No local GGUF model loaded. Use Ollama/OpenAI provider or rule-based AI.');
  }
}

export const localEngine = new LocalModelEngine();
