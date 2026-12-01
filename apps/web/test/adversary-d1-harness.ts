// Adversary d1 harness: runs a Money page component as its own function, with React's useState replaced by a plain
// slot list, so a test can read what the component would show and call the handlers it hands to its inputs, with no
// DOM. Real: the component code under test, lib/money, lib/split. Faked: React's useState only (each test file mounts
// it with vi.mock("react")), the browser's window.location and the browser store (in the tests).
//
// A "node" is what a component returns: a React element ({ type, props }), a string, a number, an array or null.

type Node = unknown;
type El = { type: unknown; props: Record<string, unknown> };

const isEl = (n: unknown): n is El => typeof n === "object" && n !== null && "props" in n && "type" in n;

const slots: unknown[] = [];
let at = 0;

/** React's useState, as a slot list that lives until `reset()`. */
export function fakeUseState<T>(init: T | (() => T)): [T, (v: T | ((p: T) => T)) => void] {
  const i = at++;
  if (!(i in slots)) slots[i] = typeof init === "function" ? (init as () => T)() : init;
  return [
    slots[i] as T,
    (v) => {
      slots[i] = typeof v === "function" ? (v as (p: T) => T)(slots[i] as T) : v;
    },
  ];
}

export function reset() {
  slots.length = 0;
  at = 0;
}

/** Mounts `component(props)` and returns a function that renders it again (after a handler changed its state). */
export function mount<P>(component: (p: P) => Node, props: P): () => Node {
  reset();
  return () => {
    at = 0;
    return component(props);
  };
}

/** Every element in the tree, in document order, looking through children and every prop that holds a node. */
export function all(n: Node, out: El[] = []): El[] {
  if (Array.isArray(n)) n.forEach((c) => all(c, out));
  else if (isEl(n)) {
    out.push(n);
    for (const [k, v] of Object.entries(n.props)) if (k !== "ref" && typeof v !== "function") all(v, out);
  }
  return out;
}

export const find = (n: Node, pred: (e: El) => boolean): El | undefined => all(n).find(pred);

/** The first function component in the tree whose function is named `name` (for a component the file does not export). */
export const componentNamed = (n: Node, name: string): El | undefined => find(n, (e) => typeof e.type === "function" && (e.type as { name: string }).name === name);

/** The text a node holds, with numbers as digits, joined without separators (the page's words, not its markup). */
export function text(n: Node): string {
  if (typeof n === "string") return n;
  if (typeof n === "number") return String(n);
  if (Array.isArray(n)) return n.map(text).join("");
  if (isEl(n)) {
    return Object.entries(n.props)
      .filter(([k, v]) => k !== "ref" && typeof v !== "function" && k !== "className" && k !== "style" && !k.startsWith("aria-") && k !== "id" && k !== "href")
      .map(([, v]) => text(v))
      .join("");
  }
  return "";
}

/** An in-memory Storage, as the other money tests use. */
export function memStore() {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

/** A React change/submit event with just what the handlers read. */
export const change = (value: string) => ({ target: { value }, currentTarget: { value } });
export const submit = () => ({ preventDefault: () => {} });

export type { El };
