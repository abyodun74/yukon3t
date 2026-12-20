// A minimal DOM, just enough for react-dom/client to mount, update and unmount real components in Vitest's `node`
// environment (the repo has no jsdom/happy-dom): elements, text nodes, attributes, inline styles, event listeners with
// capture and bubble phases, focus. Tests that use it call installMiniDom() BEFORE importing react-dom/client (react-dom
// decides at import time whether a DOM exists) and set IS_REACT_ACT_ENVIRONMENT. No layout, no CSS, no selectors beyond
// the small helpers below.

type Listener = { fn: (e: MiniEvent) => void; capture: boolean };

export class MiniEvent {
  readonly type: string;
  readonly bubbles: boolean;
  readonly cancelable: boolean;
  target: MiniNode | null = null;
  currentTarget: MiniNode | null = null;
  eventPhase = 0;
  defaultPrevented = false;
  timeStamp = Date.now();
  button = 0;
  buttons = 0;
  key = "";
  isTrusted = true;
  stopped = false;
  constructor(
    type: string,
    init: { bubbles?: boolean; cancelable?: boolean; key?: string } = {},
  ) {
    this.type = type;
    this.bubbles = init.bubbles ?? true;
    this.cancelable = init.cancelable ?? true;
    this.key = init.key ?? "";
  }
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  stopPropagation() {
    this.stopped = true;
  }
  getModifierState() {
    return false;
  }
}

export class MiniNode {
  nodeType: number;
  nodeName: string;
  ownerDocument: MiniDocument | null;
  parentNode: MiniNode | null = null;
  childNodes: MiniNode[] = [];
  private listeners = new Map<string, Listener[]>();

  constructor(
    nodeType: number,
    nodeName: string,
    ownerDocument: MiniDocument | null,
  ) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }

  get parentElement(): MiniElement | null {
    return this.parentNode instanceof MiniElement ? this.parentNode : null;
  }
  get firstChild(): MiniNode | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): MiniNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }
  get nextSibling(): MiniNode | null {
    const p = this.parentNode;
    if (!p) return null;
    return p.childNodes[p.childNodes.indexOf(this) + 1] ?? null;
  }
  get previousSibling(): MiniNode | null {
    const p = this.parentNode;
    if (!p) return null;
    return p.childNodes[p.childNodes.indexOf(this) - 1] ?? null;
  }

  appendChild<T extends MiniNode>(child: T): T {
    return this.insertBefore(child, null);
  }
  insertBefore<T extends MiniNode>(child: T, ref: MiniNode | null): T {
    child.parentNode?.removeChild(child);
    const at = ref ? this.childNodes.indexOf(ref) : -1;
    if (ref && at < 0)
      throw new Error("insertBefore: reference is not a child");
    if (at < 0) this.childNodes.push(child);
    else this.childNodes.splice(at, 0, child);
    child.parentNode = this;
    return child;
  }
  removeChild<T extends MiniNode>(child: T): T {
    const at = this.childNodes.indexOf(child);
    if (at < 0) throw new Error("removeChild: not a child");
    this.childNodes.splice(at, 1);
    child.parentNode = null;
    return child;
  }
  remove() {
    this.parentNode?.removeChild(this);
  }
  contains(other: MiniNode | null): boolean {
    for (let n = other; n; n = n.parentNode) if (n === this) return true;
    return false;
  }

  get textContent(): string {
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(value: string) {
    for (const c of [...this.childNodes]) this.removeChild(c);
    if (value !== "" && value !== null && value !== undefined)
      this.appendChild(this.doc().createTextNode(String(value)));
  }

  protected doc(): MiniDocument {
    return this.ownerDocument ?? (this as unknown as MiniDocument);
  }

  /** Only `tag[attr="value"]...` selectors (what react-dom asks for to restore a radio group). */
  querySelectorAll(selector: string): MiniElement[] {
    const m = /^([a-z0-9-]*)((?:\[[a-z-]+="(?:[^"\\]|\\.)*"\])*)$/i.exec(
      selector.trim(),
    );
    if (!m) throw new Error(`mini-dom: unsupported selector ${selector}`);
    const tag = m[1].toLowerCase();
    const attrs = [...m[2].matchAll(/\[([a-z-]+)="((?:[^"\\]|\\.)*)"\]/gi)].map(
      ([, name, value]) => [name, value.replace(/\\(.)/g, "$1")] as const,
    );
    return findAll(
      this,
      (el) =>
        (!tag || el.localName === tag) &&
        attrs.every(([name, value]) => propOrAttr(el, name) === value),
    );
  }

  addEventListener(
    type: string,
    fn: (e: MiniEvent) => void,
    options?: boolean | { capture?: boolean; passive?: boolean },
  ) {
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    const list = this.listeners.get(type) ?? [];
    if (!list.some((l) => l.fn === fn && l.capture === capture))
      list.push({ fn, capture });
    this.listeners.set(type, list);
  }
  removeEventListener(
    type: string,
    fn: (e: MiniEvent) => void,
    options?: boolean | { capture?: boolean },
  ) {
    const capture = typeof options === "boolean" ? options : !!options?.capture;
    const list = this.listeners.get(type);
    if (list)
      this.listeners.set(
        type,
        list.filter((l) => !(l.fn === fn && l.capture === capture)),
      );
  }
  /** Capture phase from the top down, then the target and the bubble phase up (stopPropagation honoured). */
  dispatchEvent(e: MiniEvent): boolean {
    const path: MiniNode[] = [this];
    for (let n = this.parentNode; n; n = n.parentNode) path.push(n);
    e.target = this;
    const run = (node: MiniNode, capture: boolean) => {
      e.currentTarget = node;
      for (const l of [...(node.listeners.get(e.type) ?? [])])
        if (l.capture === capture) l.fn(e);
    };
    e.eventPhase = 1;
    for (let i = path.length - 1; i >= 1 && !e.stopped; i--) run(path[i], true);
    e.eventPhase = 2;
    if (!e.stopped) run(this, true);
    if (!e.stopped) run(this, false);
    e.eventPhase = 3;
    if (e.bubbles)
      for (let i = 1; i < path.length && !e.stopped; i++) run(path[i], false);
    e.currentTarget = null;
    e.eventPhase = 0;
    return !e.defaultPrevented;
  }
}

export class MiniText extends MiniNode {
  data: string;
  constructor(data: string, doc: MiniDocument) {
    super(3, "#text", doc);
    this.data = data;
  }
  get nodeValue(): string {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = String(v);
  }
  override get textContent(): string {
    return this.data;
  }
  override set textContent(v: string) {
    this.data = String(v);
  }
}

export class MiniComment extends MiniNode {
  data: string;
  constructor(data: string, doc: MiniDocument) {
    super(8, "#comment", doc);
    this.data = data;
  }
  override get textContent(): string {
    return "";
  }
}

const HTML_NS = "http://www.w3.org/1999/xhtml";

class MiniStyle {
  [prop: string]: unknown;
  setProperty(name: string, value: string) {
    this[name] = value;
  }
  removeProperty(name: string) {
    delete this[name];
  }
}

export class MiniElement extends MiniNode {
  readonly tagName: string;
  readonly localName: string;
  readonly namespaceURI: string;
  readonly attributes = new Map<string, string>();
  readonly style = new MiniStyle();
  [prop: string]: unknown;

  constructor(tag: string, ns: string, doc: MiniDocument) {
    super(1, ns === HTML_NS ? tag.toUpperCase() : tag, doc);
    this.tagName = this.nodeName;
    this.localName = tag;
    this.namespaceURI = ns;
  }
  setAttribute(name: string, value: string) {
    this.attributes.set(name, String(value));
  }
  setAttributeNS(_ns: string | null, name: string, value: string) {
    this.setAttribute(name, value);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }
  removeAttribute(name: string) {
    this.attributes.delete(name);
  }
  removeAttributeNS(_ns: string | null, name: string) {
    this.attributes.delete(name);
  }
  focus() {
    this.doc().activeElement = this;
  }
  blur() {
    const d = this.doc();
    if (d.activeElement === this) d.activeElement = d.body;
  }
  click() {
    this.dispatchEvent(new MiniEvent("click"));
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      right: 320,
      bottom: 200,
      width: 320,
      height: 200,
      x: 0,
      y: 0,
    };
  }
  get clientWidth() {
    return 320;
  }
  get clientHeight() {
    return 200;
  }
}

export class MiniDocument extends MiniNode {
  readonly documentElement: MiniElement;
  readonly head: MiniElement;
  readonly body: MiniElement;
  activeElement: MiniElement | null;
  defaultView: unknown = null;

  constructor() {
    super(9, "#document", null);
    this.documentElement = this.createElement("html");
    this.head = this.createElement("head");
    this.body = this.createElement("body");
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }
  createElement(tag: string): MiniElement {
    return new MiniElement(tag, HTML_NS, this);
  }
  createElementNS(ns: string, tag: string): MiniElement {
    return new MiniElement(tag, ns, this);
  }
  createTextNode(data: string): MiniText {
    return new MiniText(data, this);
  }
  createComment(data: string): MiniComment {
    return new MiniComment(data, this);
  }
  getElementById(id: string): MiniElement | null {
    return findAll(this, (el) => el.getAttribute("id") === id)[0] ?? null;
  }
}

/** Every element under `root` (depth first, document order) that matches. */
export function findAll(
  root: MiniNode,
  match: (el: MiniElement) => boolean,
): MiniElement[] {
  const out: MiniElement[] = [];
  const walk = (n: MiniNode) => {
    for (const c of n.childNodes) {
      if (c instanceof MiniElement) {
        if (match(c)) out.push(c);
        walk(c);
      }
    }
  };
  walk(root);
  return out;
}

export function hasClass(el: MiniElement, name: string): boolean {
  return (el.getAttribute("class") ?? "").split(/\s+/).includes(name);
}

/** Installs a fresh document and window on globalThis; returns the document. */
export function installMiniDom(): MiniDocument {
  const document = new MiniDocument();
  class HTMLIFrameElement {}
  const listeners: Record<string, unknown> = {};
  const window = {
    document,
    HTMLIFrameElement,
    navigator: globalThis.navigator,
    location: {
      href: "http://localhost/",
      protocol: "http:",
      host: "localhost",
      hostname: "localhost",
      origin: "http://localhost",
    },
    event: undefined,
    addEventListener: (type: string, fn: unknown) => {
      listeners[type] = fn;
    },
    removeEventListener: () => {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: (cb: (t: number) => void) =>
      globalThis.setTimeout(() => cb(Date.now()), 0) as unknown as number,
    cancelAnimationFrame: (id: number) => globalThis.clearTimeout(id),
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
  };
  document.defaultView = window;
  const globals: Record<string, unknown> = {
    window,
    document,
    HTMLIFrameElement,
    HTMLInputElement: MiniElement,
    HTMLElement: MiniElement,
    localStorage: window.localStorage,
  };
  for (const [name, value] of Object.entries(globals))
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  return document;
}

/** Removes what installMiniDom put on globalThis. */
export function uninstallMiniDom() {
  const g = globalThis as Record<string, unknown>;
  for (const name of [
    "window",
    "document",
    "HTMLIFrameElement",
    "HTMLInputElement",
    "HTMLElement",
    "localStorage",
  ])
    delete g[name];
}

/** An element's property, else its attribute (react-dom sets some as one, some as the other). */
export function propOrAttr(el: MiniElement, name: string): string | null {
  const v = el[name];
  if (v !== undefined && v !== null) return String(v);
  return el.getAttribute(name);
}

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, String(v)),
    removeItem: (k: string) => void m.delete(k),
    clear: () => m.clear(),
    key: (i: number) => [...m.keys()][i] ?? null,
    get length() {
      return m.size;
    },
  };
}
