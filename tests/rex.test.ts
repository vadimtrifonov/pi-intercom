import assert from "node:assert/strict";
import { test } from "node:test";
import { formatPane, requirePiThatTakesPaste, resolveRoute } from "../extensions/rex.ts";

const author = "block:00000000-0000-0000-0000-000000a1b2c3";
const reviewer = "block:00000000-0000-0000-0000-000000d4e5f6";
const other = "block:00000000-0000-0000-0000-000000123456";
const twin = "block:11111111-1111-1111-1111-111111d4e5f6";
const panes = {
	[author]: { label: "build", where: "project" },
	[reviewer]: { label: "review", where: "project" },
};

test("a reply follows the sender even when another pane takes its label", () => {
	const request = resolveRoute(panes, author, "review");
	assert.deepEqual(request, {
		sender: "a1b2c3",
		senderLabel: "build",
		recipient: "d4e5f6",
		recipientLabel: "review",
		blockId: reviewer,
	});

	const renamed = {
		...panes,
		[author]: { label: "release", where: "project" },
		[other]: { label: "build", where: "docs" },
	};
	assert.equal(resolveRoute(renamed, reviewer, request.sender).blockId, author);
});

test("a pane cannot send to itself by label", () => {
	assert.throws(() => resolveRoute(panes, author, "build"));
});

test("an ID never falls back to a matching label, even after the original pane closes", () => {
	for (const to of ["d4e5f6", "D4E5F6", reviewer.slice(6), reviewer]) {
		const closed = { [author]: panes[author], [other]: { label: to, where: "docs" } };
		assert.equal(resolveRoute({ ...panes, ...closed }, author, to).blockId, reviewer);
		assert.throws(() => resolveRoute(closed, author, to), /No pane/);
	}
});

test("an ID prefix or a longer UUID suffix is part of a literal label", () => {
	for (const label of ["d4e5f6 review", "d4e5f6 · review", "0d4e5f6"]) {
		const labeled = { ...panes, [other]: { label, where: "docs" } };
		const route = resolveRoute(labeled, author, label);
		assert.equal(route.blockId, other);
		assert.equal(route.recipientLabel, label);
	}
});

test("a reply cannot switch to a pane that shared the sender's short ID", () => {
	const shared = { ...panes, [twin]: { label: "docs", where: "docs" } };
	const { sender } = resolveRoute(shared, twin, "build");
	assert.equal(sender, twin);
	const reply = resolveRoute(shared, author, sender);
	assert.equal(reply.blockId, twin);
	assert.equal(reply.recipient, twin);
	assert.equal(reply.recipientLabel, "docs");
	assert.throws(() => resolveRoute(panes, author, sender), /No pane/);
});

test("ambiguity errors suggest only IDs that select a single pane across the server", () => {
	const shared = {
		...panes,
		[other]: { label: "review", where: "docs" },
		[twin]: { label: "build log", where: "logs" },
	};
	assert.equal(resolveRoute(shared, reviewer, "build").senderLabel, "review");
	assert.throws(() => resolveRoute(shared, other, "review"), {
		message: `Several panes match "review": ${reviewer} (project), 123456 (your pane).`,
	});
	assert.throws(() => resolveRoute(shared, author, "d4e5f6"), {
		message: `Several panes match "d4e5f6": ${reviewer} (review, project), ${twin} (build log, logs).`,
	});
});

test("default and ID-prefixed labels resolve but are omitted from messages and confirmations", () => {
	for (const label of ["shell", "Block 00d4e5f6", "d4e5f6", "d4e5f6 · project · main"]) {
		const labeled = { ...panes, [reviewer]: { label, where: "project" } };
		const route = resolveRoute(labeled, author, label);
		assert.equal(route.blockId, reviewer);
		assert.equal(route.recipientLabel, undefined);
		assert.equal(resolveRoute(labeled, reviewer, "build").senderLabel, undefined);
	}
});

test("only a Rex block address is abbreviated in a transcript", () => {
	assert.equal(formatPane(reviewer), "d4e5f6");
	assert.equal(formatPane(reviewer.slice(6)), reviewer.slice(6));
});

const rootStatus = { app: "pi", state: "working", owner: { pid: 42, name: "node" } };
const ready = { foreground: { ...rootStatus.owner }, rootStatus, bracketedPaste: true };

test("a working Pi accepts messages but a blocked Pi does not", () => {
	requirePiThatTakesPaste(ready, "review");
	const blocked = { ...ready, rootStatus: { ...rootStatus, state: "blocked" } };
	assert.throws(() => requirePiThatTakesPaste(blocked, "review"));
});

test("a matching foreground process is not enough if the app is not Pi", () => {
	const otherApp = { ...ready, rootStatus: { ...rootStatus, app: "other" } };
	assert.throws(() => requirePiThatTakesPaste(otherApp, "review"));
});

test("a stale Pi status does not authorize a different foreground process", () => {
	const stale = { ...ready, foreground: { pid: 43, name: "node" } };
	assert.throws(() => requirePiThatTakesPaste(stale, "review"));
});

test("a pane with bracketed paste disabled is refused", () => {
	assert.throws(() => requirePiThatTakesPaste({ ...ready, bracketedPaste: false }, "review"));
});
