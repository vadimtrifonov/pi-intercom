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
		recipientFormat: "Pane label or block ID in any session on this Rex server. Six hex digits always denote an ID.",
		discoveryHint:
			"`intercom` resolves pane labels and block IDs itself. Use `rex block ls --all` only if you need to find the recipient.",

		async routeTo(to: string, signal?: AbortSignal) {
			const panes = await listPanes(pi, signal);
			const { blockId, ...route } = resolveRoute(panes, ownId, to);

			// Rex accepts a full block ID as the session that currently holds that block.
			const target = ["--session", blockId, "--block", blockId];
			const json = await rex(pi, ["do", ...target, "--json", "-e", READ_TERMINAL], signal);
			requirePiThatTakesPaste(JSON.parse(json), route.recipient);

			return {
				...route,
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

// Rex abbreviates block IDs to their last six hex digits.
const SHORT_ID = /^[0-9a-f]{6}$/i;
const FULL_ID = /^(?:block:)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

// Falling back to a label could redirect a reply after the original pane closes.
function matchingPanes(panes: Panes, to: string): string[] {
	const uuid = FULL_ID.exec(to)?.[1];
	if (uuid) {
		const id = `block:${uuid.toLowerCase()}`;
		return Object.hasOwn(panes, id) ? [id] : [];
	}

	const ids = Object.keys(panes);
	if (SHORT_ID.test(to)) {
		const short = to.toLowerCase();
		return ids.filter((id) => shortId(id) === short);
	}
	return ids.filter((id) => panes[id].label === to);
}

function address(panes: Panes, id: string): string {
	const short = shortId(id);
	return matchingPanes(panes, short).length === 1 ? short : id;
}

export function resolveRoute(panes: Panes, ownId: string, to: string) {
	if (!Object.hasOwn(panes, ownId)) throw new Error("Your pane is not on this Rex server.");
	if (!to) throw new Error("Specify a pane label or block ID.");
	const matches = matchingPanes(panes, to);
	if (matches.length === 0) throw new Error(`No pane matches "${to}".`);
	if (matches.length > 1) {
		const addresses = matches.map((id) => {
			const candidate = address(panes, id);
			if (id === ownId) return `${candidate} (your pane)`;

			const label = panes[id].label === to ? undefined : paneLabel(panes, id);
			const context = [label, panes[id].where].filter(Boolean).join(", ");
			return context ? `${candidate} (${context})` : candidate;
		});
		throw new Error(`Several panes match "${to}": ${addresses.join(", ")}.`);
	}

	const blockId = matches[0];
	if (blockId === ownId) throw new Error("That is your own pane.");
	return {
		sender: address(panes, ownId),
		senderLabel: paneLabel(panes, ownId),
		recipient: address(panes, blockId),
		recipientLabel: paneLabel(panes, blockId),
		blockId,
	};
}

function shortId(paneId: string): string {
	return paneId.slice(-6);
}

function paneLabel(panes: Panes, id: string): string | undefined {
	const { label } = panes[id];
	// Treat these labels as placeholders, not agent names.
	if (!label || label === "shell" || label === `Block ${id.slice(-8)}`) return undefined;

	const short = shortId(id);
	if (label === short || label.startsWith(`${short} · `)) return undefined;
	return label;
}

export function formatPane(address: string, label?: string): string {
	// A bare UUID may be a Herdr name, not a Rex block ID.
	const id = address.startsWith("block:") && FULL_ID.test(address) ? shortId(address) : address;
	return label ? `${id} · ${label}` : id;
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
