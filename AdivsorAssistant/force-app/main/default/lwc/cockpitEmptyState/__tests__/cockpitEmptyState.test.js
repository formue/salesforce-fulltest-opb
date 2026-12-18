import { createElement } from "lwc";
import CockpitEmptyState from "c/cockpitEmptyState";

const mount = (props = {}) => {
  const el = createElement("c-cockpit-empty-state", { is: CockpitEmptyState });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};
const q = (el, sel) => el.shadowRoot.querySelector(sel);

describe("c-cockpit-empty-state", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("uses the SLDS illustration blueprint, decorative to screen readers", () => {
    const el = mount({ heading: "Nothing here", body: "Add one." });
    const root = q(el, ".slds-illustration");
    expect(root.className).toContain("slds-illustration_small");
    expect(q(el, "svg").getAttribute("aria-hidden")).toBe("true");
    expect(q(el, ".slds-illustration__header").textContent).toBe(
      "Nothing here"
    );
  });

  it("draws by meaning: done and search have their own drawings", () => {
    const done = mount({ heading: "x", illustration: "done" });
    expect(q(done, "circle")).not.toBeNull();
    expect(q(done, "rect")).toBeNull();
    const none = mount({ heading: "x" });
    expect(q(none, "rect")).not.toBeNull();
  });

  it("shows an action only when given one, and raises emptyaction", () => {
    const plain = mount({ heading: "x" });
    expect(q(plain, "lightning-button")).toBeNull();

    const el = mount({ heading: "x", actionLabel: "New" });
    const handler = jest.fn();
    el.addEventListener("emptyaction", handler);
    q(el, "lightning-button").click();
    expect(handler).toHaveBeenCalledTimes(1);
  });
});
