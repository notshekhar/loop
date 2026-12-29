/**
 * What an ACP client can pick for a session, as `configOptions`: the model,
 * the thinking level, and the agent (loop's agents, `plan` among them). fx
 * and Zed read the categories — `model`, `thought_level`, `mode` — to draw
 * their pickers. Every choice applies from the session's next turn.
 */
import type { SessionConfigOption } from "@agentclientprotocol/sdk/unstable";
import {
    getCatalog,
    getProjectModel,
    listUsableProviders,
    settingsStore,
    THINKING_LEVEL_DESCRIPTIONS,
    THINKING_LEVELS,
    type ModelInfo,
    type ThinkingLevel,
} from "@notshekhar/loop-core";
import { providerName } from "../interactive/provider-labels";

export const MODEL_OPTION = "model";
export const EFFORT_OPTION = "effort";
export const MODE_OPTION = "mode";
/** The agent a session runs with when nothing was picked. */
export const DEFAULT_AGENT = "default";

/** What one session runs with. */
export interface SessionChoices {
    modelId: string;
    thinking: ThinkingLevel;
    agent: string;
}

export interface AgentSummary {
    name: string;
}

/** The model a new session starts on, as loop's TUI and print mode choose it. */
export function defaultModelFor(cwd: string): string | undefined {
    return getProjectModel(cwd) ?? (settingsStore.get("defaultModel") as string | undefined);
}

export function defaultThinking(): ThinkingLevel {
    const saved = settingsStore.get("thinkingLevel") as ThinkingLevel | undefined;
    return saved && THINKING_LEVELS.includes(saved) ? saved : "off";
}

async function usableModels(): Promise<ModelInfo[]> {
    const [catalog, providers] = await Promise.all([getCatalog(), listUsableProviders()]);
    const usable = new Set<string>(providers);
    return Object.values(catalog).filter((m) => m.available && usable.has(m.provider));
}

/** The context window `modelId` runs with, or 0 when the catalog doesn't know it. */
export async function contextWindowOf(modelId: string): Promise<number> {
    return (await getCatalog())[modelId]?.contextWindow ?? 0;
}

/** Whether `modelId` is one a client may switch a session to. */
export async function isSelectableModel(modelId: string): Promise<boolean> {
    return (await usableModels()).some((m) => m.id === modelId);
}

/** How the catalog marks a gateway's models (`OR · GPT-5`), said in full by the provider's name. */
const GATEWAY_MARK = /^(?:OR|ZM|VG|Copilot) · /;

/**
 * `OpenRouter / GPT-5`, as opencode names its models: two providers serve the
 * same model, and clients flatten option groups, so the name has to say which.
 */
function modelLabel(model: ModelInfo): string {
    return `${providerName(model.provider)} / ${model.name.replace(GATEWAY_MARK, "")}`;
}

async function modelOption(current: string): Promise<SessionConfigOption> {
    const options = (await usableModels()).map((model) => ({ value: model.id, name: modelLabel(model) }));
    // The session's model stays selectable even if the catalog has since dropped it.
    if (!options.some((option) => option.value === current)) options.push({ value: current, name: current });
    return {
        id: MODEL_OPTION,
        name: "Model",
        category: "model",
        type: "select",
        currentValue: current,
        options,
    };
}

function effortOption(current: ThinkingLevel): SessionConfigOption {
    return {
        id: EFFORT_OPTION,
        name: "Thinking",
        category: "thought_level",
        type: "select",
        currentValue: current,
        options: THINKING_LEVELS.map((level) => ({
            value: level,
            name: level,
            description: THINKING_LEVEL_DESCRIPTIONS[level],
        })),
    };
}

function modeOption(current: string, agents: readonly AgentSummary[]): SessionConfigOption {
    const names = [DEFAULT_AGENT, ...agents.map((a) => a.name).filter((n) => n !== DEFAULT_AGENT)];
    return {
        id: MODE_OPTION,
        name: "Agent",
        category: "mode",
        type: "select",
        currentValue: names.includes(current) ? current : DEFAULT_AGENT,
        options: names.map((name) => ({ value: name, name: name === DEFAULT_AGENT ? "Default" : name })),
    };
}

export async function configOptions(
    choices: SessionChoices,
    agents: readonly AgentSummary[],
): Promise<SessionConfigOption[]> {
    return [await modelOption(choices.modelId), effortOption(choices.thinking), modeOption(choices.agent, agents)];
}

/**
 * The choices after a client set `configId` to `value`, or an error message
 * saying why it can't be.
 */
export async function applyChoice(
    choices: SessionChoices,
    configId: string,
    value: string,
    agents: readonly AgentSummary[],
): Promise<SessionChoices | string> {
    switch (configId) {
        case MODEL_OPTION:
            return (await isSelectableModel(value)) ? { ...choices, modelId: value } : `Model not available: ${value}`;
        case EFFORT_OPTION:
            return THINKING_LEVELS.includes(value as ThinkingLevel)
                ? { ...choices, thinking: value as ThinkingLevel }
                : `Unknown thinking level: ${value}`;
        case MODE_OPTION:
            return value === DEFAULT_AGENT || agents.some((a) => a.name === value)
                ? { ...choices, agent: value }
                : `Unknown agent: ${value}`;
        default:
            return `Unknown config option: ${configId}`;
    }
}
