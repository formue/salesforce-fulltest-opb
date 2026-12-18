import { createElement } from "lwc";
import AdvisorCockpit360 from "c/advisorCockpit360";
import CockpitWorkspaceModal from "c/cockpitWorkspaceModal";
import { navigateCalls } from "lightning/navigation";
import getKpis from "@salesforce/apex/AdvisorCockpitService.getKpis";
import getWorkQueue from "@salesforce/apex/AdvisorCockpitService.getWorkQueue";

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getKpis",
  () => ({ default: jest.fn(() => Promise.resolve({})) }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getWorkQueue",
  () => ({ default: jest.fn(() => Promise.resolve({})) }),
  { virtual: true }
);

// The stock navigation stub records nothing, and the mixed-in prototype is frozen after
// the first render, so this stand-in records every Navigate call instead.
jest.mock("lightning/navigation", () => {
  const {
    createTestWireAdapter
  } = require("@salesforce/wire-service-jest-util");
  const Navigate = Symbol("Navigate");
  const GenerateUrl = Symbol("GenerateUrl");
  const calls = jest.fn();
  const NavigationMixin = (Base) =>
    class extends Base {
      [Navigate](ref) {
        calls(ref);
      }
      [GenerateUrl]() {
        return Promise.resolve("https://www.example.com");
      }
    };
  NavigationMixin.Navigate = Navigate;
  NavigationMixin.GenerateUrl = GenerateUrl;
  return {
    NavigationMixin,
    CurrentPageReference: createTestWireAdapter(jest.fn()),
    navigateCalls: calls
  };
});

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);

const mount = (props = {}) => {
  const el = createElement("c-advisor-cockpit-360", { is: AdvisorCockpit360 });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-advisor-cockpit360", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("is a modal by default: one button on the page, no cockpit yet", async () => {
    const el = mount();
    await flush();
    expect(q(el, "c-cockpit-workspace")).toBeNull();
    const button = q(el, "lightning-button");
    expect(button.label).toBe("Open cockpit");
    expect(button.variant).toBe("brand");
  });

  it("starts the first reads when Open cockpit is reached for, once", async () => {
    window.sessionStorage.setItem("advisorCockpit360.scope", "team");
    window.sessionStorage.setItem("advisorCockpit360.relation", "team");
    window.sessionStorage.setItem("advisorCockpit360.advisor", "005a");
    const el = mount();
    await flush();
    const wrap = q(el, ".slds-no-flex");
    wrap.dispatchEvent(new CustomEvent("mouseenter"));
    wrap.dispatchEvent(new CustomEvent("focusin"));
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    await new Promise((resolve) => setTimeout(resolve, 60));
    // The same book the cockpit opens on, so it finds the reads already answered.
    expect(getKpis).toHaveBeenCalledTimes(1);
    expect(getKpis).toHaveBeenCalledWith({
      scope: "teamonly",
      advisorId: "005a"
    });
    expect(getWorkQueue).toHaveBeenCalledTimes(1);
    window.sessionStorage.clear();
  });

  it("shows the cockpit on the page in Standard mode", async () => {
    const el = mount({ displayMode: "Standard" });
    await flush();
    expect(q(el, "c-cockpit-workspace")).not.toBeNull();
    expect(q(el, "lightning-button")).toBeNull();
  });

  it("treats an unknown setting as a modal", async () => {
    const el = mount({ displayMode: "Sidebar" });
    await flush();
    expect(q(el, "c-cockpit-workspace")).toBeNull();
    expect(q(el, "lightning-button")).not.toBeNull();
  });

  it("opens the cockpit in a full-size modal, one at a time", async () => {
    let resolve;
    CockpitWorkspaceModal.open.mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const el = mount();
    await flush();
    q(el, "lightning-button").click();
    await flush();
    expect(CockpitWorkspaceModal.open).toHaveBeenCalledWith(
      expect.objectContaining({ size: "full", label: "Advisor 360 Cockpit" })
    );
    // While it is open the button is disabled, so a double click opens one modal.
    expect(q(el, "lightning-button").disabled).toBe(true);
    q(el, "lightning-button").click();
    expect(CockpitWorkspaceModal.open).toHaveBeenCalledTimes(1);
    resolve(undefined);
    await flush();
    expect(q(el, "lightning-button").disabled).toBe(false);
    expect(navigateCalls).not.toHaveBeenCalled();
  });

  it("opens the record on the page once the modal closes with one", async () => {
    const pageReference = {
      type: "standard__recordPage",
      attributes: { recordId: "001P1", actionName: "view" }
    };
    CockpitWorkspaceModal.open.mockResolvedValue({ pageReference });
    const el = mount();
    await flush();
    q(el, "lightning-button").click();
    await flush();
    await flush();
    expect(navigateCalls).toHaveBeenCalledWith(pageReference);
  });
});
