// Lightweight color & chat-like logging without external deps
const RESET = '\x1b[0m';
const DIM = '\x1b[2m';
const BOLD = '\x1b[1m';
const GRAY = '\x1b[90m';
const BLUE = '\x1b[34m';
const GREEN = '\x1b[32m';
const MAGENTA = '\x1b[35m';
const CYAN = '\x1b[36m';
const YELLOW = '\x1b[33m';

function ts(): string {
	const d = new Date();
	const hh = String(d.getHours()).padStart(2, '0');
	const mm = String(d.getMinutes()).padStart(2, '0');
	const ss = String(d.getSeconds()).padStart(2, '0');
	return `${DIM}${GRAY}${hh}:${mm}:${ss}${RESET}`;
}

function wrap(text: string, width = 100): string[] {
	const words = text.split(/\s+/);
	const lines: string[] = [];
	let cur = '';
	for (const w of words) {
		if ((cur + ' ' + w).trim().length > width) {
			if (cur) lines.push(cur);
			cur = w;
		} else {
			cur = cur ? cur + ' ' + w : w;
		}
	}
	if (cur) lines.push(cur);
	return lines;
}

function locationLabel(kind: 'DM' | 'GUILD', guild?: string, channel?: string): string {
	if (kind === 'DM') return `${MAGENTA}DM${RESET}`;
	const g = guild ? `${guild}` : 'Guild';
	const c = channel ? `#${channel}` : '#channel';
	return `${BLUE}${g}${RESET}${GRAY}/${RESET}${CYAN}${c}${RESET}`;
}

function boxLines(header: string, body: string, color: string): string[] {
	const content = wrap(body, 96);
	const top = `${color}┌─ ${header} ${RESET}`;
	const formatted = content.map(line => `${color}│ ${RESET}${line}`);
	const bottom = `${color}└${'─'.repeat(98)}${RESET}`;
	return [top, ...formatted, bottom];
}

export function logIncoming(opts: {
	author: string;
	authorId?: string;
	text: string;
	isDM: boolean;
	guildName?: string;
	channelName?: string;
}): void {
	const authorDisplay = opts.authorId 
		? `${BOLD}${opts.author}${RESET} ${DIM}${GRAY}(${opts.authorId})${RESET}`
		: `${BOLD}${opts.author}${RESET}`;
	const header = `${ts()} ${authorDisplay} ${GRAY}→${RESET} ${locationLabel(opts.isDM ? 'DM' : 'GUILD', opts.guildName, opts.channelName)}`;
	for (const line of boxLines(header, opts.text || '', YELLOW)) {
		console.log(line);
	}
}

export function logOutgoing(opts: {
	botLabel: string;
	text: string;
	isDM: boolean;
	guildName?: string;
	channelName?: string;
	model?: string;
}): void {
	const modelInfo = opts.model ? `${DIM}${GRAY}[${opts.model}]${RESET}` : '';
	const header = `${ts()} ${BOLD}${opts.botLabel}${RESET} ${modelInfo} ${GRAY}→${RESET} ${locationLabel(opts.isDM ? 'DM' : 'GUILD', opts.guildName, opts.channelName)}`;
	for (const line of boxLines(header, opts.text || '', GREEN)) {
		console.log(line);
	}
}

export function logReady(userTag: string): void {
	console.log(`${ts()} ${BOLD}Logged in as${RESET} ${CYAN}${userTag}${RESET}`);
}


