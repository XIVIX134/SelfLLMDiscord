import { fetch } from "undici";

const GOOGLE_CSE_ENDPOINT = "https://www.googleapis.com/customsearch/v1";

export type GoogleItem = {
	title?: string;
	link?: string;
	snippet?: string;
	displayLink?: string;
};

export async function googleSearch(query: string): Promise<GoogleItem[]> {
	const key = process.env.GOOGLE_CSE_KEY;
	const cx = process.env.GOOGLE_CSE_CX;
	if (!key || !cx) {
		throw new Error("Missing GOOGLE_CSE_KEY or GOOGLE_CSE_CX");
	}
	const url = new URL(GOOGLE_CSE_ENDPOINT);
	url.searchParams.set("key", key);
	url.searchParams.set("cx", cx);
	url.searchParams.set("q", query);
	url.searchParams.set("num", "5");
	const res = await fetch(url.toString(), { method: "GET" });
	if (!res.ok) {
		const text = await res.text().catch(() => "");
		throw new Error(`google cse ${res.status}: ${text || res.statusText}`);
	}
	const data = await res.json() as any;
	return (data.items || []) as GoogleItem[];
}

export function formatSearchResults(items: GoogleItem[]): string {
	if (!items || items.length === 0) {
		return "No results.";
	}
	const lines = items.map((it, idx) => {
		const title = (it.title || "Untitled").trim();
		const link = (it.link || "").trim();
		const snippet = (it.snippet || "").trim();
		const idxStr = String(idx + 1).padStart(2, " ");
		return `${idxStr}. ${title}\n   ${snippet}\n   ${link}`;
	});
	return lines.join("\n");
}


