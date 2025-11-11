import { fetch } from "undici";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type XaiResponse = {
  output_text?: string;
  output?: Array<{
    type?: string;
    content?: Array<
      | { type?: "output_text"; text?: string }
      | { type?: "tool_use"; name?: string; input?: unknown }
      | { type?: string; [k: string]: unknown }
    >;
  }>;
} & Record<string, unknown>;

export type ToolDefinition = {
  type: "function";
  name: string;
  description?: string;
  parameters: Record<string, unknown>;
};

export type ToolCall = {
  id: string;
  name: string;
  input: unknown;
};

export class XaiClient {
  private readonly apiKey: string;
  private readonly model: string;
  private readonly label: string;
  private readonly reasoningEffort: "none" | "low" | "medium" | "high";

  constructor(opts: {
    apiKey: string;
    model?: string;
    label?: string;
    reasoningEffort?: "none" | "low" | "medium" | "high";
  }) {
    this.apiKey = opts.apiKey;
    this.model = opts.model ?? "grok-4-fast-non-reasoning";
    this.label = opts.label ?? "XIVIX_AI";
    this.reasoningEffort = opts.reasoningEffort ?? "none";
  }

  async respond(messages: ChatMessage[], temperature = 1): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.model,
      // Responses API accepts a structured "input"; we send role/content pairs.
      input: messages.map((m) => ({ role: m.role, content: m.content })),
      temperature,
    };

    const res = await fetch("https://api.x.ai/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`x.ai ${res.status}: ${text || res.statusText}`);
    }
    const data = (await res.json()) as XaiResponse;
    const text = this.extractText(data);
    return text
      ? this.ensureLabel(text)
      : this.ensureLabel("Sorry, I could not generate a response.");
  }

  async respondWithTools(params: {
    messages: ChatMessage[];
    tools: ToolDefinition[];
    temperature?: number;
    // Executor returns string output to feed back to the model
    execute: (call: ToolCall) => Promise<string>;
    maxPasses?: number;
  }): Promise<{ text: string; toolsUsed: string[] }> {
    const maxPasses = params.maxPasses ?? 3;
    const toolsUsed: string[] = [];

    // Responses API input format
    const input: any[] = params.messages.map((m) => ({
      role: m.role,
      content: m.content,
    }));

    for (let pass = 0; pass < maxPasses; pass++) {
      const body: Record<string, unknown> = {
        model: this.model,
        input,
        temperature: params.temperature ?? 1,
        tools: params.tools,
      };

      const res = await fetch("https://api.x.ai/v1/responses", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`x.ai ${res.status}: ${text || res.statusText}`);
      }
      const data = (await res.json()) as XaiResponse;

      // Collect function_call items from output
      const functionCalls: ToolCall[] = [];
      if (Array.isArray(data.output)) {
        for (const item of data.output) {
          if ((item as any).type === "function_call") {
            const fc = item as any;
            functionCalls.push({
              id: fc.call_id,
              name: fc.name,
              input: JSON.parse(fc.arguments || "{}"),
            });
          }
        }
      }

      if (functionCalls.length === 0) {
        // No function calls; return final text
        const final = this.extractText(data);
        const labeled = final
          ? this.ensureLabel(final)
          : this.ensureLabel("Sorry, I could not generate a response.");
        return { text: labeled, toolsUsed };
      }

      // Append model output to input
      if (Array.isArray(data.output)) {
        input.push(...data.output);
      }

      // Execute tools and append function_call_output
      for (const call of functionCalls) {
        try {
          const out = await params.execute(call);
          toolsUsed.push(call.name);
          input.push({
            type: "function_call_output",
            call_id: call.id,
            output: out,
          });
        } catch (err) {
          toolsUsed.push(call.name + ":error");
          input.push({
            type: "function_call_output",
            call_id: call.id,
            output: `Error: ${(err as Error).message || String(err)}`,
          });
        }
      }
    }

    // Fallback if exceeded passes
    return { text: this.ensureLabel("Tool loop exceeded."), toolsUsed };
  }

  private ensureLabel(text: string): string {
    // No longer add label as prefix - will be added as subtext instead
    return text.trim();
  }

  getLabel(): string {
    return this.label;
  }

  private extractText(resp: XaiResponse): string {
    if (
      typeof resp.output_text === "string" &&
      resp.output_text.trim().length > 0
    ) {
      return resp.output_text;
    }
    const first = resp.output?.[0];
    if (!first) return "";
    if (Array.isArray(first.content)) {
      for (const c of first.content) {
        // Prefer explicit output_text chunks
        if (
          c &&
          (c as any).type === "output_text" &&
          typeof (c as any).text === "string"
        ) {
          return (c as any).text as string;
        }
      }
      // Fallback: concatenate any text-like fields
      const joined = first.content
        .map((c) => (c as any).text)
        .filter((t: unknown) => typeof t === "string")
        .join("\n")
        .trim();
      if (joined) return joined;
    }
    return "";
  }
}
