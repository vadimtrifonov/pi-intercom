import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

type Process = { pid: number; name: string };
type ProgramStatus = { records: { id?: string; app?: string; state: string; owner?: Process | null }[] };
type Modes = { modes: { name: string; set: boolean }[] | null };
type Pane = { block_id: string; label: string };

// `rex block ls` shows the last six characters of a pane ID.
const SHORT_ID_LENGTH = 6;
const SHORT_ID_BEFORE_LABEL = new RegExp(`^[0-9a-f]{${SHORT_ID_LENGTH}}(?= )`);

export function pane(pi: ExtensionAPI, ownId: string) {
	return {
		recipientFormat: "Rex pane label or ID",

		async routeTo(to: string, signal?: AbortSignal) {
			const panes: Pane[] = JSON.parse(await rex(pi, ["block", "ls", "--json"], signal)).blocks;
			const recipient = paneAddressedBy(to, panes).block_id;
			if (recipient === ownId) throw new Error("That is your own pane.");
			await requirePiThatTakesPaste(pi, recipient, signal);
			return {
				sender: address(ownId, panes),
				recipient: shortId(recipient),
				async submit(text: string) {
					await rex(pi, ["send", "--submit", "--block", recipient, "--", text], signal);
				},
			};
		},
	};
}

function paneAddressedBy(to: string, panes: Pane[]): Pane {
	// A reply may carry the sender's whole address, and its label may be out of date.
	const possibleIdEndings = [to, SHORT_ID_BEFORE_LABEL.exec(to)?.[0] ?? ""].filter(
		(ending) => ending.length >= SHORT_ID_LENGTH,
	);
	const matches = panes.filter(
		({ block_id, label }) => label === to || possibleIdEndings.some((ending) => block_id.endsWith(ending)),
	);
	if (matches.length === 0) throw new Error(`No pane has the label or ID "${to}".`);
	if (matches.length > 1) {
		const addresses = matches.map(({ block_id, label }) => `${shortId(block_id)} ${label}`);
		throw new Error(`Several panes match "${to}": ${addresses.join(", ")}.`);
	}
	return matches[0];
}

function address(paneId: string, panes: Pane[]): string {
	const label = panes.find(({ block_id }) => block_id === paneId)?.label;
	const noOtherPaneHasLabel = panes.filter((pane) => pane.label === label).length === 1;
	return label && noOtherPaneHasLabel ? `${shortId(paneId)} ${label}` : shortId(paneId);
}

function shortId(paneId: string): string {
	return paneId.slice(-SHORT_ID_LENGTH);
}

async function requirePiThatTakesPaste(pi: ExtensionAPI, pane: string, signal?: AbortSignal): Promise<void> {
	const call = async (method: string) => JSON.parse(await rex(pi, ["block", "call", "--block", pane, method], signal));
	const [{ records }, { foreground }, { modes }]: [ProgramStatus, { foreground?: Process | null }, Modes] =
		await Promise.all([call("program_status"), call("process"), call("modes")]);

	const rootStatus = records.find((record) => !record.id);
	const piIsInForeground = rootStatus?.app === "pi" && isSameProcess(rootStatus.owner, foreground);
	if (!piIsInForeground) throw new Error(`Pi is not running in ${shortId(pane)}.`);

	// Enter would answer the open dialog of a Pi that runs without this extension.
	if (rootStatus?.state === "blocked") throw new Error(`Pi in ${shortId(pane)} is waiting for its user.`);

	const bracketedPasteIsOn = modes?.some(({ name, set }) => name === "bracketed_paste" && set);
	if (!bracketedPasteIsOn) throw new Error(`Pi in ${shortId(pane)} does not accept a paste.`);
}

function isSameProcess(a?: Process | null, b?: Process | null): boolean {
	return !!a && !!b && a.pid === b.pid && a.name === b.name;
}

async function rex(pi: ExtensionAPI, args: string[], signal?: AbortSignal): Promise<string> {
	const { stdout, stderr, code } = await pi.exec("rex", args, { signal });
	if (code !== 0) throw new Error(stderr.trim() || `rex ${args[0]} failed with code ${code}`);
	return stdout;
}
