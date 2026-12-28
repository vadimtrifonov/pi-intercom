const ENVELOPE = /^<intercom from="([^">\n]+)"(?: label="([^"\n]*)")?>(.*)<\/intercom>\s*$/s;

export type Envelope = { from: string; label?: string; body: string };

export function parseEnvelope(text: string): Envelope | undefined {
	const match = ENVELOPE.exec(text);
	if (!match) return undefined;
	const [, from, label, body] = match;
	return { from, label: label && decodeLabel(label), body: body.trim() };
}

export function composeEnvelope({ from, label, body }: Envelope): string {
	// Agents copy `from` into `to` without decoding XML entities.
	const address = from.replace(/[">\x00-\x1f]/g, "");
	const metadata = label ? ` label="${encodeLabel(label)}"` : "";
	return `<intercom from="${address}"${metadata}>\n${body}\n</intercom>`;
}

function encodeLabel(value: string): string {
	return value
		.replace(/[\x00-\x1f]/g, "")
		.replaceAll("&", "&amp;")
		.replaceAll('"', "&quot;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;");
}

function decodeLabel(value: string): string {
	return value.replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}
