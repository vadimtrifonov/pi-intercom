import {
	type ExtensionAPI,
	type ExtensionContext,
	getMarkdownTheme,
	type KeybindingHints,
	type Theme,
} from "@earendil-works/pi-coding-agent";
import { Box, type Component, Container, Markdown, matchesKey, Spacer, Text, truncateToWidth } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { composeEnvelope, type Envelope, parseEnvelope } from "./envelope.ts";
import * as herdr from "./herdr.ts";
import * as rex from "./rex.ts";

const CUSTOM_TYPE = "intercom";
const BRACKETED_PASTE = /^\x1b\[200~([\s\S]*)\x1b\[201~$/;
const PREVIEW_LINES = 5;
const SUMMARY_MAX_CHARS = 200;

type IntercomMessage = { customType: string; content: string; display: boolean; details: { summary: string } };
type Delivery = { triggerTurn: boolean; deliverAs?: "steer" | "followUp" };
type Route = {
	sender: string;
	senderLabel?: string;
	recipient: string;
	recipientLabel?: string;
	submit(text: string): Promise<void>;
};
type OwnPane = {
	recipientFormat: string;
	discoveryHint?: string;
	routeTo(to: string, signal?: AbortSignal): Promise<Route>;
};

export default function (pi: ExtensionAPI) {
	const undelivered: IntercomMessage[] = [];
	let inRun = false;

	pi.on("before_agent_start", () => {
		inRun = true;
	});
	pi.on("agent_settled", () => {
		inRun = false;

		// The TUI clears the queue on abort or when the user restores it to the editor.
		// Keep any undelivered messages in the transcript without starting another turn.
		for (const message of undelivered.splice(0)) {
			pi.sendMessage(message, { triggerTurn: false });
		}
	});

	function deliver(text: string, envelope: Envelope, ctx: ExtensionContext, delivery: Delivery) {
		const message: IntercomMessage = {
			customType: CUSTOM_TYPE,
			content: text,
			display: true,
			details: { summary: summarize(rex.formatPane(envelope.from, envelope.label), envelope.body) },
		};
		const waitsInPiQueue = delivery.triggerTurn && !ctx.isIdle();
		if (waitsInPiQueue && ctx.mode === "tui") {
			undelivered.push(message);
			const runIsStopping = ctx.signal?.aborted;
			// Pi would keep the message in its queue, unseen, until the next run.
			// It is stored when the run ends, after the messages that arrived before it.
			if (runIsStopping) return;
		}
		pi.sendMessage(message, delivery);
	}

	// Both multiplexers paste the message and press Enter.
	// Intercept both events so Enter doesn't submit the user's draft.
	pi.on("session_start", (_event, ctx) => {
		let enterIsDue = false;
		ctx.ui.onTerminalInput((data) => {
			const paste = BRACKETED_PASTE.exec(data)?.[1];
			if (paste !== undefined) {
				const text = cleanPaste(paste);
				const envelope = parseEnvelope(text);
				if (!envelope) return undefined;
				// During compaction or a branch summary, triggerTurn would start a new turn instead of steering one.
				const piCanTakeTurn = ctx.isIdle() || inRun;
				deliver(text, envelope, ctx, { triggerTurn: piCanTakeTurn });
				enterIsDue = true;
				return { consume: true };
			}
			if (enterIsDue && matchesKey(data, "enter")) {
				enterIsDue = false;
				return { consume: true };
			}
			return undefined;
		});
	});

	pi.on("input", (event, ctx) => {
		const envelope = parseEnvelope(event.text);
		const exitsWhenPromptReturns = ctx.mode === "print" || ctx.mode === "json";
		if (!envelope || event.images?.length || exitsWhenPromptReturns) return;
		deliver(event.text, envelope, ctx, { triggerTurn: true, deliverAs: event.streamingBehavior });
		return { action: "handled" };
	});

	pi.on("message_start", ({ message }) => {
		if (message.role !== "custom" || message.customType !== CUSTOM_TYPE) return;
		const index = undelivered.findIndex((sent) => sent.content === message.content);
		if (index >= 0) undelivered.splice(index, 1);
	});

	pi.registerMessageRenderer(CUSTOM_TYPE, (message, { expanded, outputPad, keyHint }, theme) => {
		const envelope = parseEnvelope(typeof message.content === "string" ? message.content : "");
		if (!envelope) return undefined;

		const header = messageHeader("intercom from", rex.formatPane(envelope.from, envelope.label), theme);
		const body = new Markdown(envelope.body, 0, 0, getMarkdownTheme(), {
			color: (line) => theme.fg("customMessageText", line),
		});

		const box = new Box(outputPad, 1, (line) => theme.bg("customMessageBg", line));
		box.addChild(new Text(header, 0, 0));
		box.addChild(new Spacer(1));
		box.addChild(expanded ? body : collapsed(body, theme, keyHint));
		return box;
	});

	// Herdr comes first: when it runs inside a Rex pane, all its panes inherit that pane's REX_BLOCK.
	const herdrPaneId = process.env.HERDR_PANE_ID;
	const rexPaneId = process.env.REX_BLOCK;
	const ownPane: OwnPane | undefined = herdrPaneId
		? herdr.pane(pi, herdrPaneId)
		: rexPaneId
			? rex.pane(pi, rexPaneId)
			: undefined;

	if (!ownPane) return;

	const promptGuidelines = ["Do not summarize intercom exchanges for the user."];
	if (ownPane.discoveryHint) promptGuidelines.push(ownPane.discoveryHint);

	pi.registerTool({
		name: CUSTOM_TYPE,
		label: "Intercom",
		description: "To reply, use `from` as `to`.",
		promptSnippet: "Message an agent in another pane.",
		promptGuidelines,
		parameters: Type.Object({
			to: Type.String({ description: ownPane.recipientFormat }),
			message: Type.String(),
		}),
		renderCall({ to = "", message = "" }, theme) {
			const view = new Container();
			view.addChild(new Text(messageHeader("intercom to", rex.formatPane(to), theme), 0, 0));
			view.addChild(new Spacer(1));
			// Pi's HTML export cannot expand a collapsed tool call.
			view.addChild(new Markdown(cleanPaste(message), 0, 0, getMarkdownTheme()));
			view.addChild(new Spacer(1));
			return view;
		},
		async execute(_toolCallId, { to, message }, signal) {
			const body = cleanPaste(message);
			if (!body) throw new Error("The message is empty.");
			const route = await ownPane.routeTo(to, signal);
			await route.submit(composeEnvelope({ from: route.sender, label: route.senderLabel, body }));
			const label = route.recipientLabel ? ` (${route.recipientLabel})` : "";
			return { content: [{ type: "text", text: `Submitted to ${route.recipient}${label}.` }], details: undefined };
		},
	});
}

function cleanPaste(text: string): string {
	return text
		.replace(/\r\n?/g, "\n")
		.replace(/[\x00-\x08\x0b-\x1f]/g, "")
		.trim();
}

function summarize(sender: string, body: string): string {
	const chars = [...body.replace(/\s+/g, " ").trim()];
	const start = chars.length > SUMMARY_MAX_CHARS ? `${chars.slice(0, SUMMARY_MAX_CHARS).join("")}…` : chars.join("");
	return `from ${sender} · ${start}`;
}

function messageHeader(direction: string, peer: string, theme: Theme): string {
	return `${theme.fg("toolTitle", theme.bold(direction))} ${theme.fg("accent", peer)}`;
}

function collapsed(content: Component, theme: Theme, keyHint: KeybindingHints["keyHint"]): Component {
	return {
		render(width) {
			const lines = content.render(width);
			if (lines.length <= PREVIEW_LINES) return lines;

			const hint = `${theme.fg("muted", "... (")}${keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
			return [...lines.slice(0, PREVIEW_LINES), truncateToWidth(hint, width, "...")];
		},
		invalidate() {
			content.invalidate();
		},
	};
}
