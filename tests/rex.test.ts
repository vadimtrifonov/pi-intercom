import assert from "node:assert/strict";
import { test } from "node:test";
import { requirePiThatTakesPaste, resolveRoute } from "../extensions/rex.ts";

const author = "block:00000000-0000-0000-0000-000000a1b2c3";
const reviewer = "block:00000000-0000-0000-0000-000000d4e5f6";
const other = "block:00000000-0000-0000-0000-000000123456";
const panes = {
	[author]: { label: "build", where: "project" },
	[reviewer]: { label: "review", where: "project" },
};

test("a reply follows the sender even when another pane takes its label", () => {
	const request = resolveRoute(panes, author, "review");
	assert.deepEqual(request, { sender: "a1b2c3 build", recipient: "d4e5f6 review", recipientId: reviewer });

	const renamed = {
		...panes,
		[author]: { label: "release", where: "project" },
		[other]: { label: "build", where: "docs" },
	};
	const reply = resolveRoute(renamed, reviewer, request.sender);
	assert.equal(reply.recipientId, author);
});

test("a pane cannot send to itself by label", () => {
	assert.throws(() => resolveRoute(panes, author, "build"));
});

test("a label cannot silently win over another pane's ID", () => {
	const collision = { ...panes, [other]: { label: "d4e5f6", where: "docs" } };
	assert.throws(() => resolveRoute(collision, author, "d4e5f6"), /123456/);
});

test("duplicate labels require an ID and are omitted from the address", () => {
	const shared = { ...panes, [other]: { label: "review", where: "docs" } };
	assert.throws(() => resolveRoute(shared, author, "review"), /d4e5f6/);
	const route = resolveRoute(shared, author, "d4e5f6");
	assert.equal(route.recipientId, reviewer);
	assert.equal(route.recipient, "d4e5f6");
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
