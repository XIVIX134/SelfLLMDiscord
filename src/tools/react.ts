import type { Message } from "discord.js-selfbot-v13";

export async function reactToMessage(message: Message, emoji: string): Promise<string> {
	try {
		if (typeof (message as any).react === "function") {
			await (message as any).react(emoji);
			return `Reacted with ${emoji}`;
		}
		return `Unable to react in this context`;
	} catch (err) {
		return `Failed to react: ${(err as Error).message || String(err)}`;
	}
}


