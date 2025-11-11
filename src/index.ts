import "bun"; // ensure Bun types
import { Client } from "discord.js-selfbot-v13";
import { XaiClient, ChatMessage } from "./xai";
import { buildSystemPrompt } from "./prompts";
import { RollingMemory } from "./memory";
import { logIncoming, logOutgoing, logReady } from "./log";
import { reactToMessage } from "./tools/react";
import { googleSearch, formatSearchResults } from "./tools/search";
import { generateImage, formatImageResponse } from "./tools/imagegen";
import type { ToolDefinition } from "./xai";

const DISCORD_USER_TOKEN = process.env.DISCORD_USER_TOKEN;
const XAI_API_KEY = process.env.XAI_API_KEY;
const LLM_LABEL = process.env.LLM_LABEL || "Jarvis";
const REPLY_RATE_LIMIT_MS = Number(process.env.REPLY_RATE_LIMIT_MS || 4000);
const MAX_INPUT_CHARS = Number(process.env.MAX_INPUT_CHARS || 2000);
const MAX_CONTEXT_MESSAGES = Number(process.env.MAX_CONTEXT_MESSAGES || 10);

// Blacklisted user IDs - bot will not respond to these users
const BLACKLISTED_USERS = new Set<string>(
  (process.env.BLACKLISTED_USERS || "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
);

if (!DISCORD_USER_TOKEN) {
  console.error("Missing DISCORD_USER_TOKEN");
  process.exit(1);
}
if (!XAI_API_KEY) {
  console.error("Missing XAI_API_KEY");
  process.exit(1);
}

const client = new Client();

const xai = new XaiClient({
  apiKey: XAI_API_KEY,
  model: "grok-4-fast-non-reasoning",
  label: LLM_LABEL,
  reasoningEffort: "none",
});

const memory = new RollingMemory(MAX_CONTEXT_MESSAGES);

const toolDefs: ToolDefinition[] = [
  {
    type: "function",
    name: "react_to_message",
    description: "React to the current Discord message with an emoji.",
    parameters: {
      type: "object",
      properties: {
        emoji: { type: "string", description: "Emoji to react with" },
      },
      required: ["emoji"],
    },
  },
  {
    type: "function",
    name: "web_search",
    description:
      "Search the web using Google Custom Search and return top results.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "Search query" } },
      required: ["query"],
    },
  },
  {
    type: "function",
    name: "generate_image",
    description:
      "Generate an image using Google Gemini 2.5 Flash Image model based on a descriptive text prompt.",
    parameters: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description:
            "Detailed, descriptive prompt for image generation. Be specific about style, composition, lighting, colors, and subject matter.",
        },
      },
      required: ["prompt"],
    },
  },
];

// Basic per-user cooldown to reduce spam
const lastReplyByUser = new Map<string, number>();
// Channel-level cooldown for blocked/permission errors (5 minutes)
const channelCooldowns = new Map<string, number>();
const CHANNEL_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes

function shouldRateLimit(userId: string): boolean {
  const now = Date.now();
  const last = lastReplyByUser.get(userId) || 0;
  if (now - last < REPLY_RATE_LIMIT_MS) return true;
  lastReplyByUser.set(userId, now);
  return false;
}

function isChannelCooledDown(channelId: string): boolean {
  const now = Date.now();
  const cooldownEnd = channelCooldowns.get(channelId) || 0;
  return now < cooldownEnd;
}

function setChannelCooldown(channelId: string): void {
  const now = Date.now();
  channelCooldowns.set(channelId, now + CHANNEL_COOLDOWN_MS);
  console.log(
    `Channel ${channelId} on cooldown until ${new Date(
      now + CHANNEL_COOLDOWN_MS
    ).toLocaleTimeString()}`
  );
}

function isDM(message: any): boolean {
  return message.channel?.type === "DM";
}

function isMentioningSelf(message: any): boolean {
  const meId = client.user?.id;
  if (!meId) return false;
  try {
    return Boolean(message.mentions?.users?.has?.(meId));
  } catch {
    return false;
  }
}

function cyrillicize(text: string): string {
  // Replace ALL Latin letters with visually similar Cyrillic characters (100%)
  const replacements: Record<string, string> = {
    a: "а",
    A: "А", // Cyrillic a
    e: "е",
    E: "Е", // Cyrillic e
    o: "о",
    O: "О", // Cyrillic o
    p: "р",
    P: "Р", // Cyrillic r (looks like p)
    c: "с",
    C: "С", // Cyrillic s (looks like c)
    y: "у",
    Y: "У", // Cyrillic u (looks like y)
    x: "х",
    X: "Х", // Cyrillic kh (looks like x)
  };

  let result = text;
  for (const [latin, cyrillic] of Object.entries(replacements)) {
    // Replace ALL occurrences (100%)
    result = result.replace(new RegExp(latin, "g"), cyrillic);
  }

  return result;
}

function buildMessages(
  threadId: string,
  input: string,
  meta: {
    userId: string;
    displayName: string;
    mention: string;
  }
): ChatMessage[] {
  const system: ChatMessage = {
    role: "system",
    content:
      buildSystemPrompt(LLM_LABEL) +
      `\n\nUser context:\n- display_name: ${meta.displayName}\n- user_id: ${meta.userId}\n- user_mention: ${meta.mention}\n`,
  };
  // Pull recent memory for thread
  const prior = memory.get(threadId).map<ChatMessage>((m) => ({
    role: m.role,
    content: m.content,
  }));
  const user: ChatMessage = {
    role: "user",
    content: input.slice(0, MAX_INPUT_CHARS),
  };
  return [system, ...prior, user];
}

client.on("ready", () => {
  if (client.user?.tag) logReady(client.user.tag);
  else console.log("Logged in");
});

client.on("messageCreate", async (message: any) => {
  try {
    // Ignore our own messages and other bots
    if (message.author?.id === client.user?.id) return;
    if (message.author?.bot) return;

    // Check if user is blacklisted
    const userId = message.author?.id ?? "unknown";
    if (BLACKLISTED_USERS.has(userId)) {
      console.log(`Ignoring message from blacklisted user: ${userId}`);
      return;
    }

    const inDM = isDM(message);
    const inGuildMention = !inDM && isMentioningSelf(message);
    if (!inDM && !inGuildMention) return;

    // Check channel cooldown (for blocked/permission errors)
    const channelId = message.channel?.id ?? "unknown";
    if (isChannelCooledDown(channelId)) return;

    // Simple rate limit per sender
    if (shouldRateLimit(userId)) return;

    const content: string = String(message.content ?? "").trim();
    if (!content) return;

    // Pretty log incoming
    logIncoming({
      author: message.author?.tag || message.author?.username || "user",
      authorId: userId,
      text: content,
      isDM: inDM,
      guildName: message.guild?.name,
      channelName: message.channel?.name,
    });

    const threadId: string =
      message.channel?.id ?? message.guildId ?? "unknown";

    const authorId: string = message.author?.id ?? "unknown";
    const displayName: string =
      (message.member?.displayName as string | undefined) ||
      message.author?.globalName ||
      message.author?.username ||
      "user";
    const mention = `<@${authorId}>`;

    const msgs = buildMessages(threadId, content, {
      userId: authorId,
      displayName,
      mention,
    });

    // Append user message to memory AFTER building messages (so it's not duplicated in context)
    memory.append(threadId, { role: "user", content, at: Date.now() } as any);

    const exec = async (call: { name: string; input: any }) => {
      if (call.name === "react_to_message") {
        const emoji = String(call.input?.emoji || "👍");
        return await reactToMessage(message, emoji);
      }
      if (call.name === "web_search") {
        const query = String(call.input?.query || "").trim();
        if (!query) return "No query provided.";
        const items = await googleSearch(query);
        return formatSearchResults(items);
      }
      if (call.name === "generate_image") {
        const prompt = String(call.input?.prompt || "").trim();
        if (!prompt) return "No prompt provided for image generation.";
        const base64Image = await generateImage(prompt);
        // Store image for later upload
        (message as any)._generatedImage = base64Image;
        return formatImageResponse(base64Image);
      }
      return `Unknown tool: ${call.name}`;
    };

    const { text: reply, toolsUsed } = await xai.respondWithTools({
      messages: msgs,
      tools: toolDefs,
      temperature: 1,
      execute: exec,
      maxPasses: 3,
    });
    if (!reply) return;

    // Apply Cyrillic character replacement to LLM response
    const cyrillicReply = cyrillicize(reply);

    // Build subtext with label and tools (only for Discord display)
    const subtextParts: string[] = [xai.getLabel()];
    if (toolsUsed.length > 0) {
      subtextParts.push(`Tools: ${Array.from(new Set(toolsUsed)).join(", ")}`);
    }
    const subtext = `-# ${subtextParts.join(" • ")}`;
    const finalReply = cyrillicReply + "\n" + subtext;

    // Log outgoing before sending
    logOutgoing({
      botLabel: LLM_LABEL,
      text: finalReply,
      isDM: inDM,
      guildName: message.guild?.name,
      channelName: message.channel?.name,
      model: "grok-4-fast-non-reasoning",
    });

    // If guild mention, reply in thread; for DM, direct reply
    try {
      // Check if an image was generated
      const generatedImage = (message as any)._generatedImage;

      if (
        generatedImage &&
        message.channel &&
        typeof message.channel.send === "function"
      ) {
        // Send image as attachment
        const buffer = Buffer.from(generatedImage, "base64");
        await message.channel.send({
          content: finalReply,
          files: [{ attachment: buffer, name: "generated_image.png" }],
        });
      } else if (typeof message.reply === "function") {
        await message.reply(finalReply);
      } else if (
        message.channel &&
        typeof message.channel.send === "function"
      ) {
        await message.channel.send(finalReply);
      }

      // Store assistant reply WITHOUT subtext (clean text for LLM memory)
      memory.append(threadId, { role: "assistant", content: reply } as any);
    } catch (sendErr: any) {
      // Handle Discord API errors (blocked content, missing permissions)
      const errorCode = sendErr?.code;
      const errorStatus = sendErr?.httpStatus;

      if (
        errorCode === 200000 ||
        errorCode === 50013 ||
        errorStatus === 400 ||
        errorStatus === 403
      ) {
        console.error(
          `Discord API error in channel ${channelId}: ${
            sendErr?.message || sendErr
          }`
        );
        console.error(`Error code: ${errorCode}, HTTP status: ${errorStatus}`);
        setChannelCooldown(channelId);
      } else {
        // Other errors, just log
        console.error("Discord send error", sendErr);
      }
    }
  } catch (err) {
    console.error("handler error", err);
  }
});

client.login(DISCORD_USER_TOKEN);
