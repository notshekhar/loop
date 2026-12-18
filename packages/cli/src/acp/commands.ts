/**
 * The slash commands a session offers its ACP client: `/compact` and the
 * project's skills, by bare name. A typed skill command becomes the same
 * message the TUI's `/skill:name` sends, so the turn sees the skill exactly
 * as it does in the terminal.
 */
import type { AvailableCommand } from "@agentclientprotocol/sdk/unstable";
import { loadProjectSkills, skillMessage, type Skill } from "@notshekhar/loop-core";

const COMPACT: AvailableCommand = {
    name: "compact",
    description: "Summarise the conversation so far to free up context",
    input: { hint: "what the summary should keep (optional)" },
};

/** loop's own prefix, accepted too so a habit from the terminal still works. */
const TUI_SKILL_PREFIX = "skill:";

async function skillsIn(cwd: string): Promise<Skill[]> {
    return (await loadProjectSkills(cwd).catch(() => ({ skills: [] as Skill[] }))).skills;
}

export async function availableCommands(cwd: string): Promise<AvailableCommand[]> {
    const skills = (await skillsIn(cwd)).filter((skill) => skill.name !== COMPACT.name);
    return [
        COMPACT,
        ...skills.map((skill) => ({ name: skill.name, description: skill.description, input: { hint: "what to do" } })),
    ];
}

/** `/name args` naming one of the project's skills, as the message to send; null when it names none. */
export async function expandSkillCommand(input: string, cwd: string): Promise<string | null> {
    const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(input.trim());
    if (!match) return null;
    const name = match[1]!.startsWith(TUI_SKILL_PREFIX) ? match[1]!.slice(TUI_SKILL_PREFIX.length) : match[1]!;
    const skill = (await skillsIn(cwd)).find((s) => s.name === name);
    return skill ? skillMessage(skill, (match[2] ?? "").trim()) : null;
}
