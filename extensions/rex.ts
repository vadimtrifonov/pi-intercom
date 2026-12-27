import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Process = { pid: number; name: string };
type TerminalState = {
	rootStatus?: { app?: string; state: string; owner?: Process | null };
	foreground?: Process;
	bracketedPaste: boolean;
};
type Pane = { label: string; where: string };
type Panes = Record<string, Pane>;
type Completion = { form: string; target: Pane & { block_id: string } };

const READ_TERMINAL = `
local function call(method)
    return assert(rex.block.call("com.superlogical.terminal", method))
end

-- The root record comes first when present. Only child records have IDs.
local rootStatus = call("program_status").records[1]
if rootStatus and rootStatus.id then rootStatus = nil end

local bracketedPaste = false
for _, mode in ipairs(call("modes").modes or {}) do
    if mode.name == "bracketed_paste" then bracketedPaste = mode.set end
end

return {
    rootStatus = rootStatus,
    foreground = call("process").foreground,
    bracketedPaste = bracketedPaste,
}
`;

export function pane(pi: ExtensionAPI, ownId: string) {
	return {
		recipientFormat: "Pane label, ID, or `from` value in any session on this Rex server.",
		discoveryHint: "To find recipients, use `rex block ls --all`.",

		async routeTo(to: string, signal?: AbortSignal) {
			const panes = await listPanes(pi, signal);
			const { sender, recipient, recipientId } = resolveRoute(panes, ownId, to);

			// Rex accepts a full block ID as the session that currently holds that block.
			const target = ["--session", recipientId, "--block", recipientId];
			const json = await rex(pi, ["do", ...target, "--json", "-e", READ_TERMINAL], signal);
			requirePiThatTakesPaste(JSON.parse(json), recipient);

			return {
				sender,
				recipient,
				async submit(text: string) {
					await rex(pi, ["send", "--submit", ...target, "--", text], signal);
				},
			};
		},
	};
}

async function listPanes(pi: ExtensionAPI, signal?: AbortSignal): Promise<Panes> {
	// An empty prefix without a session context matches every block on the server.
	const query = JSON.stringify({ kinds: ["block"], prefix: "" });
	const json = await rex(pi, ["api", "call", "target.complete", query], signal);
	const { completions }: { completions: Completion[] | null } = JSON.parse(json);

	// Rex offers both labels and short IDs. Keep one entry per pane, keyed by its full ID.
	const panes: Panes = {};
	for (const { form, target } of completions ?? []) {
		if (form === "id") panes[target.block_id] = target;
	}
	return panes;
}

async function rex(pi: ExtensionAPI, args: string[], signal?: AbortSignal): Promise<string> {
	const { stdout, stderr, code } = await pi.exec("rex", args, { signal });
	if (code !== 0) throw new Error(stderr.trim() || `rex ${args[0]} failed with code ${code}`);
	return stdout;
}

// `rex block ls` shows the last six characters of a pane ID.
const SHORT_ID_LENGTH = 6;
const SHORT_ID_BEFORE_LABEL = new RegExp(`^[0-9a-f]{${SHORT_ID_LENGTH}}(?= )`);

export function resolveRoute(panes: Panes, ownId: string, to: string) {
	if (!Object.hasOwn(panes, ownId)) throw new Error("Your pane is not on this Rex server.");

	// A reply may carry the sender's whole address, and its label may be out of date.
	const ending = SHORT_ID_BEFORE_LABEL.exec(to)?.[0] ?? to;
	const matches = Object.keys(panes).filter(
		(id) => panes[id].label === to || (ending.length >= SHORT_ID_LENGTH && id.endsWith(ending)),
	);
	if (matches.length === 0) throw new Error(`No pane has the label or ID "${to}".`);
	if (matches.length > 1) {
		const addresses = matches.map((id) => `${labeledId(id, panes[id].label)} (${panes[id].where})`);
		throw new Error(`Several panes match "${to}": ${addresses.join(", ")}.`);
	}

	const recipientId = matches[0];
	if (recipientId === ownId) throw new Error("That is your own pane.");
	return { sender: address(ownId, panes), recipient: address(recipientId, panes), recipientId };
}

function address(paneId: string, panes: Panes): string {
	const label = panes[paneId].label;
	const noOtherPaneHasLabel = Object.values(panes).filter((pane) => pane.label === label).length === 1;
	return label && noOtherPaneHasLabel ? labeledId(paneId, label) : shortId(paneId);
}

function labeledId(paneId: string, label: string): string {
	const id = shortId(paneId);
	return label === id || label.startsWith(`${id} `) ? label : `${id} ${label}`;
}

function shortId(paneId: string): string {
	return paneId.slice(-SHORT_ID_LENGTH);
}

export function requirePiThatTakesPaste({ rootStatus, foreground, bracketedPaste }: TerminalState, paneAddress: string): void {
	const piIsInForeground = rootStatus?.app === "pi" && isSameProcess(rootStatus.owner, foreground);
	if (!piIsInForeground) throw new Error(`Pi is not running in ${paneAddress}.`);

	// Enter would answer the open dialog of a Pi that runs without this extension.
	if (rootStatus.state === "blocked") throw new Error(`Pi in ${paneAddress} is waiting for its user.`);

	if (!bracketedPaste) throw new Error(`Pi in ${paneAddress} does not accept a paste.`);
}

function isSameProcess(a?: Process | null, b?: Process | null): boolean {
	return !!a && !!b && a.pid === b.pid && a.name === b.name;
}
