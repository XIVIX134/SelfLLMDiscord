import { fetch } from "undici";

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const GRAY = "\x1b[90m";
const CYAN = "\x1b[36m";
const YELLOW = "\x1b[33m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";

function ts(): string {
  const d = new Date();
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${DIM}${GRAY}${hh}:${mm}:${ss}${RESET}`;
}

export async function generateImage(prompt: string): Promise<string> {
  const GEMINI_API_KEY = process.env.GEMINI_API_KEY;

  console.log(
    `${ts()} ${CYAN}[Image Gen]${RESET} ${BOLD}Starting image generation${RESET}`
  );
  console.log(
    `${ts()} ${CYAN}[Image Gen]${RESET} ${DIM}Prompt:${RESET} ${prompt.substring(
      0,
      100
    )}${prompt.length > 100 ? "..." : ""}`
  );

  if (!GEMINI_API_KEY) {
    console.log(
      `${ts()} ${RED}[Image Gen]${RESET} ${BOLD}ERROR:${RESET} GEMINI_API_KEY not set`
    );
    throw new Error("GEMINI_API_KEY environment variable is not set");
  }

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent",
    {
      method: "POST",
      headers: {
        "x-goog-api-key": GEMINI_API_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        contents: [
          {
            parts: [{ text: prompt }],
          },
        ],
      }),
    }
  );

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    console.log(
      `${ts()} ${RED}[Image Gen]${RESET} ${BOLD}API Error ${
        response.status
      }:${RESET}`
    );
    console.log(`${ts()} ${RED}[Image Gen]${RESET} ${DIM}${errorText}${RESET}`);
    throw new Error(
      `Gemini API error ${response.status}: ${errorText || response.statusText}`
    );
  }

  const data = (await response.json()) as any;

  // Extract base64 image data from response
  const candidates = data.candidates || [];
  if (candidates.length === 0) {
    console.log(
      `${ts()} ${RED}[Image Gen]${RESET} ${BOLD}ERROR:${RESET} No candidates in response`
    );
    throw new Error("No image generated");
  }

  const parts = candidates[0]?.content?.parts || [];
  for (const part of parts) {
    if (part.inlineData?.data) {
      const dataLength = part.inlineData.data.length;
      console.log(
        `${ts()} ${GREEN}[Image Gen]${RESET} ${BOLD}Success!${RESET} Generated image (${Math.round(
          dataLength / 1024
        )}KB base64)`
      );
      return part.inlineData.data; // Return base64 encoded image
    }
  }

  console.log(
    `${ts()} ${RED}[Image Gen]${RESET} ${BOLD}ERROR:${RESET} No image data in response parts`
  );
  console.log(
    `${ts()} ${RED}[Image Gen]${RESET} ${DIM}Response:${RESET} ${JSON.stringify(
      data
    ).substring(0, 200)}...`
  );
  throw new Error("No image data found in response");
}

export function formatImageResponse(base64Data: string): string {
  // Return a success message - the actual image will be uploaded separately
  return `Image generated successfully. Base64 data length: ${base64Data.length} characters.`;
}
