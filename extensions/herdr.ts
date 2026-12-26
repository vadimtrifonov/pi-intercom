import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const TIMEOUT_MS = 10_000;

type Agent = { name?: string; pane_id: string };

export function pane(pi: ExtensionAPI, ownId: string) {
	return {
		recipientFormat: "Herdr agent name or pane ID",

		async routeTo(to: string, signal?: AbortSignal) {
			const recipient = await agent(pi, to, signal);
			if (recipient.pane_id === ownId) throw new Error("That is your own pane.");
			return {
				// Not cached: `herdr agent rename` can change the name at any time.
				sender: await agent(pi, ownId, signal).then(addressOf, () => ownId),
				recipient: addressOf(recipient),
				async submit(text: string) {
					await herdr(pi, ["agent", "prompt", recipient.pane_id, text], signal);
				},
			};
		},
	};
}

function addressOf(agent: Agent): string {
	return agent.name ?? agent.pane_id;
}

async function agent(pi: ExtensionAPI, nameOrPaneId: string, signal?: AbortSignal): Promise<Agent> {
	return JSON.parse(await herdr(pi, ["agent", "get", nameOrPaneId], signal)).result.agent;
}

async function herdr(pi: ExtensionAPI, args: string[], signal?: AbortSignal): Promise<string> {
	const { stdout, stderr, code } = await pi.exec("herdr", args, { signal, timeout: TIMEOUT_MS });
	if (code !== 0) throw new Error(errorMessage(stderr) || `herdr ${args[0]} ${args[1]} failed with code ${code}`);
	return stdout;
}

function errorMessage(stderr: string): string {
	try {
		return JSON.parse(stderr).error.message;
	} catch {
		return stderr.trim();
	}
}
