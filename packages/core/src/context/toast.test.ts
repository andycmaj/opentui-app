import { afterEach, expect, test } from "bun:test";
import { createRoot } from "solid-js";
import { createToasts, MAX_ERRORS, type Toasts } from "./toast";

let destroy: (() => void) | undefined;
afterEach(() => {
  destroy?.();
  destroy = undefined;
});

const toasts = (): Toasts =>
  createRoot((dispose) => {
    const t = createToasts();
    destroy = () => {
      t.dispose();
      dispose();
    };
    return t;
  });

test("an error outlives its duration; an info toast does not", async () => {
  const t = toasts();
  t.showToast("it broke", 10, "error");
  t.showToast("saved", 10);
  expect(t.info()?.message).toBe("saved");
  await Bun.sleep(60);
  expect(t.info()).toBeNull();
  expect(t.errors().map((e) => e.message)).toEqual(["it broke"]);
});

test("a newer info toast is not cleared by the older one's timer", async () => {
  const t = toasts();
  t.showToast("first", 20);
  await Bun.sleep(10);
  t.showToast("second", 80);
  await Bun.sleep(30);
  expect(t.info()?.message).toBe("second");
});

test("errors stack; dismiss takes the newest, one at a time", () => {
  const t = toasts();
  t.showToast("first", 4000, "error");
  t.showToast("second", 4000, "error");
  t.showToast("second", 4000, "error");
  expect(t.errors().map((e) => [e.message, e.times])).toEqual([
    ["first", 1],
    ["second", 2],
  ]);
  expect(t.dismissError()).toBe(true);
  expect(t.errors().map((e) => e.message)).toEqual(["first"]);
  expect(t.dismissError()).toBe(true);
  expect(t.dismissError()).toBe(false);
});

test("the same message stacks again once another error is between", () => {
  const t = toasts();
  t.showToast("a", 0, "error");
  t.showToast("b", 0, "error");
  t.showToast("a", 0, "error");
  expect(t.errors().map((e) => [e.message, e.times])).toEqual([
    ["a", 1],
    ["b", 1],
    ["a", 1],
  ]);
});

test("a flood keeps the newest errors only", () => {
  const t = toasts();
  for (let i = 0; i < MAX_ERRORS + 5; i++) t.showToast(`e${i}`, 0, "error");
  expect(t.errors()).toHaveLength(MAX_ERRORS);
  expect(t.errors()[0]?.message).toBe("e5");
  expect(t.errors().at(-1)?.message).toBe(`e${MAX_ERRORS + 4}`);
});

test("toast() is the newest error, else the info toast", () => {
  const t = toasts();
  expect(t.toast()).toBeNull();
  t.showToast("saved", 4000);
  expect(t.toast()).toMatchObject({ message: "saved", variant: "info" });
  t.showToast("it broke", 4000, "error");
  expect(t.toast()).toMatchObject({ message: "it broke", variant: "error" });
  t.dismissError();
  expect(t.toast()?.message).toBe("saved");
});

test("clearToast drops the info toast and every error", () => {
  const t = toasts();
  t.showToast("saved", 4000);
  t.showToast("a", 0, "error");
  t.showToast("b", 0, "error");
  t.clearToast();
  expect(t.info()).toBeNull();
  expect(t.errors()).toEqual([]);
});
