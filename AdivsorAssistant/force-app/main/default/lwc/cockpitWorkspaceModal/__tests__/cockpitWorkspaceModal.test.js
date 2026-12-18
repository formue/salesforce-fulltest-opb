import { createElement } from "lwc";
import CockpitWorkspaceModal from "c/cockpitWorkspaceModal";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);

describe("c-cockpit-workspace-modal", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("holds the cockpit, told it is in a modal", async () => {
    const el = createElement("c-cockpit-workspace-modal", {
      is: CockpitWorkspaceModal
    });
    document.body.appendChild(el);
    await flush();
    expect(q(el, "lightning-modal-header").label).toBe("Advisor 360 Cockpit");
    expect(q(el, "c-cockpit-workspace").inModal).toBe(true);
  });

  it("closes with the record's page when the cockpit leaves", async () => {
    const el = createElement("c-cockpit-workspace-modal", {
      is: CockpitWorkspaceModal
    });
    const closed = jest.fn();
    el.addEventListener("modalclose", closed);
    document.body.appendChild(el);
    await flush();
    const pageReference = { type: "standard__recordPage" };
    q(el, "c-cockpit-workspace").dispatchEvent(
      new CustomEvent("leave", { detail: { pageReference } })
    );
    expect(closed.mock.calls[0][0].detail).toEqual({ pageReference });
  });
});
