// The progressive path updates only one vote form, leaving composers alone.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const vm = require("node:vm");
const script = readFileSync("commentail/static/commentail/commentail.js", "utf8");

function harness(status) {
  const handlers = {}, calls = [];
  const button = { name: "vote", value: "remove_like", dataset: { reaction: "like" } };
  const error = { hidden: true };
  const block = { getAttribute: () => null };
  const nextButton = { focus() { this.focused = true; } };
  const action = "https://local.invalid/comments/7/react/";
  const next = { action, querySelector: () => nextButton };
  const form = {
    action, dataset: { failed: "Retry", limited: "Slow down" },
    matches: (selector) => selector === "form.commentail-reactions",
    closest: () => block, querySelector: () => error, querySelectorAll: () => [button],
    getAttribute(key) { return this[key]; },
    setAttribute(key, value) { this[key] = value; },
    removeAttribute(key) { delete this[key]; },
    replaceWith(node) { this.replacement = node; },
  };
  const document = { readyState: "complete", activeElement: button,
    addEventListener(name, callback) { handlers[name] = callback; },
    querySelectorAll() { return []; } };
  const window = { location: new URL(action), fetch: true, DOMParser: true, AbortController };
  class DOMParser {
    parseFromString() { return { querySelector: () => next }; }
  }
  class FormData extends Map {
    constructor() { super(); }
    append(key, value) { this.set(key, value); }
  }
  const fetch = async (url, options) => {
    calls.push(options);
    if (!status) throw new Error("offline");
    return { status, ok: status === 200, text: async () => "" };
  };
  vm.runInNewContext(script, { document, window, fetch, URL, DOMParser, AbortController, FormData, setTimeout, clearTimeout });
  const submit = () => handlers.submit({ target: form, submitter: button, preventDefault() {} });
  return { submit, calls, form, next, nextButton, error, document, handlers };
}

test("the heart explains approval on hover or keyboard focus without casting a vote", () => {
  const { handlers, document, calls } = harness(200);
  let keyboard = false;
  const label = {};
  const heart = {
    open: false,
    contains: (node) => node === label || node === summary,
  };
  const summary = {
    closest: (selector) => selector === "details.commentail-heart" ? heart : null,
    matches: () => keyboard,
  };
  document.querySelectorAll = () => heart.open ? [heart] : [];
  const mouse = { type: "pointerover", pointerType: "mouse", target: summary, relatedTarget: null };
  const leave = { ...mouse, type: "pointerout" };
  handlers.pointerover({ ...mouse, pointerType: "touch" });
  assert.equal(heart.open, false); // Native tap toggles it once.
  handlers.pointerover(mouse);
  assert.equal(heart.open, true);
  handlers.pointerout({ ...leave, relatedTarget: label });
  assert.equal(heart.open, true);
  handlers.keydown({ key: "Escape", target: summary, preventDefault() {} });
  assert.equal(heart.open, false);
  keyboard = true; // Escape can leave the summary matching :focus-visible.
  handlers.pointerover(mouse);
  handlers.pointerout(leave);
  assert.equal(heart.open, false);

  handlers.focusin({ target: summary });
  handlers.pointerover(mouse);
  handlers.pointerout(leave);
  assert.equal(heart.open, true);
  handlers.focusout({ target: summary });
  assert.equal(heart.open, false);
  assert.equal(calls.length, 0);
});

test("a double activation sends one explicit choice and restores focus", async () => {
  const h = harness(200);
  h.submit();
  h.submit();
  await new Promise(setImmediate);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].body.get("vote"), "remove_like");
  assert.equal(h.calls[0].method, "POST");
  assert.equal(h.form.replacement, h.next);
  assert.equal(h.nextButton.focused, true);
});

test("network, access and throttle errors keep the form available for retry", async () => {
  for (const status of [0, 403, 429]) {
    const h = harness(status);
    h.submit();
    await new Promise(setImmediate);
    assert.equal(h.form.replacement, undefined);
    assert.equal(h.error.hidden, false);
    assert.equal(h.error.textContent, status === 429 ? "Slow down" : "Retry");
    h.submit();
    await new Promise(setImmediate);
    assert.equal(h.calls.length, 2);
  }
});
