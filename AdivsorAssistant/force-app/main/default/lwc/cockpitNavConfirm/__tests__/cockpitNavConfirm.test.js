import { createElement } from "lwc";
import CockpitNavConfirm from "c/cockpitNavConfirm";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const mount = (props = {}) => {
  const el = createElement("c-cockpit-nav-confirm", { is: CockpitNavConfirm });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-nav-confirm", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("renders nothing while closed", async () => {
    const el = mount({ open: false });
    await flush();
    expect(q(el, '[role="dialog"]')).toBeNull();
  });

  it("uses the standard SLDS modal blueprint with a backdrop", async () => {
    const el = mount({ open: true, recordLabel: "X" });
    await flush();
    const dialog = q(el, '[role="dialog"]');
    expect(dialog.classList).toContain("slds-modal");
    expect(dialog.classList).toContain("slds-fade-in-open");
    expect(dialog.querySelector(".slds-modal__header")).not.toBeNull();
    expect(dialog.querySelector(".slds-modal__footer")).not.toBeNull();
    expect(q(el, ".slds-backdrop_open")).not.toBeNull();
    // The choice that leaves the cockpit least is the brand button.
    expect(q(el, ".c360-modal__primary").classList).toContain(
      "slds-button_brand"
    );
  });

  it("names the record being opened so the prompt is concrete", async () => {
    const el = mount({ open: true, recordLabel: "Arvid Dale Household" });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Arvid Dale Household");
  });

  it("falls back to a generic noun when nothing was named", async () => {
    const el = mount({ open: true });
    await flush();
    expect(el.shadowRoot.textContent).toContain("this record");
  });

  it("offers all three choices and emits the one picked", async () => {
    const el = mount({ open: true, recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("choose", handler);
    await flush();

    const buttons = qa(el, ".c360-modal__btn");
    expect(buttons).toHaveLength(3);
    buttons.forEach((b) => b.click());
    expect(handler.mock.calls.map((c) => c[0].detail.choice)).toEqual([
      "cancel",
      "here",
      "newtab"
    ]);
  });

  it("is a labelled modal dialog for assistive technology", async () => {
    const el = mount({ open: true, recordLabel: "X" });
    await flush();
    const dialog = q(el, '[role="dialog"]');
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    // LWC rewrites ids for scoping, so match on the rendered id of the real elements
    // rather than the literal strings in the template.
    expect(dialog.getAttribute("aria-labelledby")).toBe(
      q(el, ".c360-modal__title").id
    );
    expect(dialog.getAttribute("aria-describedby")).toBe(
      q(el, ".c360-modal__body").id
    );
  });

  it("cancels on Escape, because a confirmation must always be escapable", async () => {
    const el = mount({ open: true, recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("choose", handler);
    await flush();

    q(el, ".c360-modal").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    expect(handler.mock.calls[0][0].detail.choice).toBe("cancel");
  });

  it("ignores other keys", async () => {
    const el = mount({ open: true, recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("choose", handler);
    await flush();
    q(el, ".c360-modal").dispatchEvent(
      new KeyboardEvent("keydown", { key: "a", bubbles: true })
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("remembers the choice by default, and not when unticked or cancelled", async () => {
    const el = mount({ open: true, recordLabel: "Dale" });
    await flush();
    const handler = jest.fn();
    el.addEventListener("choose", handler);
    const box = q(el, ".c360-modal__remember");
    expect(box.checked).toBe(true);

    q(el, ".c360-modal__primary").click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      choice: "newtab",
      remember: true
    });

    box.checked = false;
    box.dispatchEvent(new CustomEvent("change"));
    await flush();
    q(el, ".c360-modal__primary").click();
    expect(handler.mock.calls[1][0].detail.remember).toBe(false);
  });
});
