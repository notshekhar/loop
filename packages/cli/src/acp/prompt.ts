/**
 * An ACP prompt (content blocks) as what loop's `session.send` takes: the
 * message text, and images as base64 payloads (the host writes them to temp
 * files and attaches them, as it does for the desktop app). Embedded files
 * (`resource`) are inlined with their path; links (`resource_link`) are
 * mentioned for the model to open.
 */
import type { ContentBlock } from "@agentclientprotocol/sdk/unstable";

export interface LoopPrompt {
    input: string;
    images: { data: string; mediaType: string }[];
}

function filePathOf(uri: string): string {
    return uri.startsWith("file://") ? decodeURIComponent(new URL(uri).pathname) : uri;
}

function blockText(block: ContentBlock): string | null {
    switch (block.type) {
        case "text":
            return block.text;
        case "resource_link":
            return `@${filePathOf(block.uri)}`;
        case "resource":
            if (!("text" in block.resource)) return `@${filePathOf(block.resource.uri)}`;
            return `<file path="${filePathOf(block.resource.uri)}">\n${block.resource.text}\n</file>`;
        default:
            return null;
    }
}

export function loopPrompt(blocks: readonly ContentBlock[]): LoopPrompt {
    const input = blocks
        .map(blockText)
        .filter((t): t is string => !!t)
        .join("\n\n");
    const images = blocks.flatMap((block) =>
        block.type === "image" ? [{ data: block.data, mediaType: block.mimeType }] : [],
    );
    return { input, images };
}

/** `/compact [focus]` typed as the whole prompt — fx sends it this way too. */
export function compactRequest(prompt: LoopPrompt): { focus: string } | null {
    if (prompt.images.length) return null;
    const match = /^\/compact(?:\s+([\s\S]*))?$/.exec(prompt.input.trim());
    return match ? { focus: (match[1] ?? "").trim() } : null;
}
