import assert from "node:assert/strict";
import { test } from "node:test";
import { composeEnvelope, parseEnvelope } from "../extensions/envelope.ts";

test("a label describes the sender without changing the return address", () => {
	const message = { from: "611428", label: "reviewer", body: "The review is done." };
	const text = composeEnvelope(message);
	assert.equal(text, '<intercom from="611428" label="reviewer">\nThe review is done.\n</intercom>');
	assert.deepEqual(parseEnvelope(text), message);
});

test("an unnamed sender needs only a return address", () => {
	const text = composeEnvelope({ from: "611428", body: "Hello" });
	assert.equal(text, '<intercom from="611428">\nHello\n</intercom>');
	assert.equal(parseEnvelope(text)?.from, "611428");
});

test("only a complete envelope occupying the entire input is a message", () => {
	const fragment = '<intercom from="611428" label="reviewer">\nThe review is done.';
	assert.equal(parseEnvelope(fragment), undefined);
	assert.equal(parseEnvelope(`${fragment}\n</intercom>\nMy draft`), undefined);
});

test("unquoted attributes do not identify an Intercom message", () => {
	assert.equal(parseEnvelope("<intercom from=611428 label=reviewer>Hi</intercom>"), undefined);
	assert.equal(parseEnvelope('<intercom from="611428" label=reviewer>Hi</intercom>'), undefined);
});

test("markup in a label stays in the label", () => {
	const message = { from: "611428", label: 'QA "units" & <Проверка> &quot;', body: "One\nTwo" };
	assert.deepEqual(parseEnvelope(composeEnvelope(message)), message);
});
