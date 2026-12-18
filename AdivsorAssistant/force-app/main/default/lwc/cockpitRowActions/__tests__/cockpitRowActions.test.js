import { createElement } from "lwc";
import CockpitRowActions from "c/cockpitRowActions";

const flush = () => Promise.resolve().then(() => Promise.resolve());

const mount = () => {
  const el = createElement("c-cockpit-row-actions", { is: CockpitRowActions });
  Object.assign(el, {
    recordId: "006A",
    recordType: "mandate",
    label: "Dale - Proposal"
  });
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-row-actions", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("names each button with the record, for screen readers", async () => {
    const el = mount();
    await flush();
    const [log, task] = el.shadowRoot.querySelectorAll("lightning-button-icon");
    expect(log.alternativeText).toBe("Log call: Dale - Proposal");
    expect(task.alternativeText).toBe("New task: Dale - Proposal");
  });

  it.each(["log", "task"])(
    "raises a composed rowaction for %s carrying the row's record",
    async (action) => {
      const el = mount();
      await flush();
      const handler = jest.fn();
      // Listening on body proves the event leaves the shadow tree it was raised in.
      document.body.addEventListener("rowaction", handler);
      el.shadowRoot
        .querySelector(`lightning-button-icon[data-action="${action}"]`)
        .click();
      document.body.removeEventListener("rowaction", handler);
      expect(handler).toHaveBeenCalledTimes(1);
      expect(handler.mock.calls[0][0].detail).toEqual({
        action,
        id: "006A",
        type: "mandate",
        label: "Dale - Proposal"
      });
    }
  );
});
