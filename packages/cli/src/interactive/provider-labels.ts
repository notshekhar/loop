import { parseCustomProviderId } from "@notshekhar/loop-core";

interface ProviderText {
    name: string;
    /** What the sign-in list says after the name. */
    detail: string;
}

const PROVIDERS: Record<string, ProviderText> = {
    xai: { name: "xAI", detail: " (Grok) — OAuth subscription or API key" },
    anthropic: { name: "Anthropic", detail: " — API key" },
    openai: { name: "OpenAI", detail: " — Continue with ChatGPT (plan) or API key" },
    "openai-chatgpt": { name: "ChatGPT", detail: " — using your ChatGPT plan" },
    google: { name: "Google", detail: " — API key" },
    openrouter: { name: "OpenRouter", detail: " — API key" },
    "github-copilot": { name: "GitHub Copilot", detail: " — OAuth (device flow)" },
    deepseek: { name: "DeepSeek", detail: " — API key" },
    mistral: { name: "Mistral", detail: " — API key" },
    glm: { name: "Zhipu GLM", detail: " (open.bigmodel.cn) — API key" },
    zai: { name: "z.ai", detail: " (GLM, international) — API key" },
    kimi: { name: "Kimi", detail: " (Moonshot AI) — API key" },
    groq: { name: "Groq", detail: " — API key" },
    cerebras: { name: "Cerebras", detail: " — API key" },
    zenmux: { name: "ZenMux", detail: " (gateway, 200+ models) — API key" },
    vercel: { name: "Vercel AI Gateway", detail: " (200+ models) — API key" },
    bedrock: { name: "Amazon Bedrock", detail: " — AWS credentials, auto-detected (aws CLI / env / SSO)" },
    ollama: { name: "Ollama", detail: " — local, no key (must be running)" },
};

/** The provider as a sign-in choice: its name and how it signs in; "" for one loop doesn't ship. */
export function providerLabel(id: string): string {
    const known = PROVIDERS[id];
    return known ? known.name + known.detail : "";
}

/** The provider's name alone; a custom gateway goes by the name the user gave it. */
export function providerName(id: string): string {
    return PROVIDERS[id]?.name ?? parseCustomProviderId(id) ?? id;
}
