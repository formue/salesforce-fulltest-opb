import { createElement } from "lwc";
import CockpitQuickLog from "c/cockpitQuickLog";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const mount = (props = { open: true }) => {
  const el = createElement("c-cockpit-quick-log", { is: CockpitQuickLog });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

const type = (el, selector, value) => {
  const input = q(el, selector);
  input.value = value;
  input.dispatchEvent(new CustomEvent("change"));
};

describe("c-cockpit-quick-log", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("renders nothing while closed", async () => {
    // It used to be a permanent panel in the column, mostly reading "pick something
    // from the queue". Logging is an action, so it is a dialog now.
    const el = mount({ open: false, recordId: "001a" });
    await flush();
    expect(q(el, '[role="dialog"]')).toBeNull();
  });

  it("is a labelled modal dialog for assistive technology", async () => {
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    await flush();
    const dialog = q(el, '[role="dialog"]');
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe(
      q(el, ".c360-modal__title").id
    );
  });

  it("closes on Escape, because a dialog must always be escapable", async () => {
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("close", handler);
    await flush();
    q(el, ".c360-modal").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    expect(handler).toHaveBeenCalled();
  });

  it("names what it will log against", async () => {
    const el = mount({
      open: true,
      recordId: "001a",
      recordLabel: "Sölve Household"
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Sölve Household");
  });

  it("refuses to log a touchpoint with no description", async () => {
    // An empty touchpoint is worse than none: it resets the contact clock while telling
    // the next person nothing.
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("logtouchpoint", handler);
    await flush();

    qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));
    await flush();

    expect(handler).not.toHaveBeenCalled();
    expect(q(el, '[role="alert"]').textContent).toContain("Say what happened");
  });

  it("emits the touchpoint with its subject and note", async () => {
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("logtouchpoint", handler);
    await flush();

    type(el, "lightning-input", "  Called  ");
    type(el, "lightning-textarea", "Wants a review in Q1.");
    qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));

    expect(handler.mock.calls[0][0].detail).toEqual({
      recordId: "001a",
      subject: "Called",
      note: "Wants a review in Q1."
    });
  });

  it("clears the validation message once the advisor types", async () => {
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    await flush();
    qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(q(el, '[role="alert"]')).not.toBeNull();

    type(el, "lightning-input", "Called");
    await flush();
    expect(q(el, '[role="alert"]')).toBeNull();
  });

  it("emits close from Cancel", async () => {
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("close", handler);
    await flush();
    qa(el, "lightning-button")[0].dispatchEvent(new CustomEvent("click"));
    expect(handler).toHaveBeenCalled();
  });

  it("disables saving while a save is in flight", async () => {
    const el = mount({
      open: true,
      recordId: "001a",
      recordLabel: "X",
      saving: true
    });
    await flush();
    expect(qa(el, "lightning-button")[1].disabled).toBe(true);
  });

  it("clears its state only when the container says the save succeeded", async () => {
    const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
    const handler = jest.fn();
    el.addEventListener("logtouchpoint", handler);
    await flush();

    type(el, "lightning-input", "Called");
    qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));
    expect(handler).toHaveBeenCalledTimes(1);

    // After a successful save the box must be empty again, so the next item cannot
    // inherit the previous note. Asserted behaviourally: saving now fails validation.
    el.reset();
    await flush();
    qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));
    await flush();

    expect(handler).toHaveBeenCalledTimes(1);
    expect(q(el, '[role="alert"]').textContent).toContain("Say what happened");
  });

  describe("Linked to (from Household 360)", () => {
    const LINKS = [
      { id: "001H", label: "Dale Household", kind: "household" },
      { id: "001K", label: "Kari Dale", kind: "person" }
    ];
    const mountLinked = () =>
      mount({
        open: true,
        recordId: "001H",
        recordLabel: "Dale Household",
        linkOptions: LINKS
      });

    it("shows no picker for a single record", async () => {
      const el = mount({ open: true, recordId: "001a", recordLabel: "X" });
      await flush();
      expect(q(el, "c-cockpit-link-picker")).toBeNull();
    });

    it("will not save until the advisor says who it was with", async () => {
      const el = mountLinked();
      const handler = jest.fn();
      el.addEventListener("logtouchpoint", handler);
      await flush();
      type(el, "lightning-input", "Called");
      qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));
      await flush();

      expect(handler).not.toHaveBeenCalled();
      expect(q(el, '[role="alert"]').textContent).toBe(
        "Choose who this touchpoint is linked to."
      );
      expect(q(el, "c-cockpit-link-picker").invalid).toBe(true);
    });

    it("logs against the chosen member, not the household", async () => {
      const el = mountLinked();
      const handler = jest.fn();
      el.addEventListener("logtouchpoint", handler);
      await flush();
      q(el, "c-cockpit-link-picker").dispatchEvent(
        new CustomEvent("change", { detail: { value: "001K" } })
      );
      type(el, "lightning-input", "Called");
      qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));

      expect(handler.mock.calls[0][0].detail.recordId).toBe("001K");
    });
  });
});
