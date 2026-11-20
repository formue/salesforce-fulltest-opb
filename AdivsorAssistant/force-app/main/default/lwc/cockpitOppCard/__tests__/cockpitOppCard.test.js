import { createElement } from "lwc";
import CockpitOppCard from "c/cockpitOppCard";
import { getPicklistValues } from "lightning/uiObjectInfoApi";
import { updateRecord } from "lightning/uiRecordApi";

// A macrotask, so an updateRecord().then().finally() chain has fully settled.
// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const STAGES = {
  values: [
    {
      label: "First Meeting Booked",
      value: "First Meeting Booked",
      attributes: { closed: false }
    },
    {
      label: "First Meeting/Whiteboard",
      value: "First Meeting/Whiteboard",
      attributes: { closed: false }
    },
    {
      label: "Present Proposal",
      value: "Present Proposal",
      attributes: { closed: false }
    },
    { label: "Sent", value: "Sent", attributes: { closed: false } },
    {
      label: "Closed Won",
      value: "Closed Won",
      attributes: { closed: true, won: true }
    },
    {
      label: "Closed Lost",
      value: "Closed Lost",
      attributes: { closed: true, won: false }
    }
  ]
};

const OPP = {
  id: "006A",
  name: "Arvid Dale - Opportunity",
  stage: "First Meeting/Whiteboard",
  recordTypeId: "012070000004KPYAA2",
  amount: 8000000,
  closeDate: "2025-01-01",
  daysPastClose: 686,
  accountName: "Arvid Dale",
  daysInStage: 368
};

const mount = (opp = OPP) => {
  const el = createElement("c-cockpit-opp-card", { is: CockpitOppCard });
  el.opp = opp;
  document.body.appendChild(el);
  return el;
};

const q = (el, sel) => el.shadowRoot.querySelector(sel);
const btn = (el, action) => q(el, `lightning-button[data-action="${action}"]`);

describe("c-cockpit-opp-card", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("asks for the stages of this opportunity's own sales process", async () => {
    mount();
    await flush();
    expect(getPicklistValues.getLastConfig().recordTypeId).toBe(
      "012070000004KPYAA2"
    );
  });

  it("draws the standard path over the open stages only", async () => {
    const el = mount();
    getPicklistValues.emit(STAGES);
    await flush();
    const path = q(el, "lightning-progress-indicator");
    expect(path.type).toBe("path");
    expect(path.currentStep).toBe("First Meeting/Whiteboard");
    // Four open stages; Closed Won / Lost are destinations, not progress.
    const steps = el.shadowRoot.querySelectorAll("lightning-progress-step");
    expect(Array.from(steps).map((s) => s.value)).toEqual([
      "First Meeting Booked",
      "First Meeting/Whiteboard",
      "Present Proposal",
      "Sent"
    ]);
  });

  it("shows the stage as text when it is not among the open stages", async () => {
    const el = mount({ ...OPP, stage: "Retired stage" });
    getPicklistValues.emit(STAGES);
    await flush();
    expect(q(el, "lightning-progress-indicator")).toBeNull();
    expect(q(el, ".c360-oc__path").textContent).toContain("Retired stage");
  });

  it("flags a passed close date", async () => {
    const el = mount();
    await flush();
    expect(q(el, ".c360-oc-chip__text").textContent).toBe("686 d past close");
    expect(q(el, ".c360-oc-chip lightning-icon").variant).toBe("error");
  });

  it("opens the stage editor when asked from outside", async () => {
    const el = mount();
    getPicklistValues.emit(STAGES);
    await flush();
    el.editStage();
    await flush();
    const combo = q(el, "lightning-combobox");
    expect(combo).not.toBeNull();
    expect(combo.value).toBe("First Meeting/Whiteboard");
  });

  it("moves the stage through LDS and reports the save upward", async () => {
    updateRecord.mockResolvedValue({});
    const el = mount();
    getPicklistValues.emit(STAGES);
    await flush();
    const saved = jest.fn();
    el.addEventListener("oppsaved", saved);

    btn(el, "stage").click();
    await flush();
    const combo = q(el, "lightning-combobox");
    expect(combo).not.toBeNull();
    combo.dispatchEvent(
      new CustomEvent("change", { detail: { value: "Present Proposal" } })
    );
    await flush();
    el.shadowRoot.querySelectorAll("lightning-button")[1].click();
    await flush();

    expect(updateRecord).toHaveBeenCalledWith({
      fields: { Id: "006A", StageName: "Present Proposal" }
    });
    expect(saved).toHaveBeenCalledTimes(1);
    expect(saved.mock.calls[0][0].detail.message).toContain("Present Proposal");
    // The editor closes after a successful save.
    expect(q(el, "lightning-combobox")).toBeNull();
  });

  it("shows a validation rule's message inline and keeps the editor open", async () => {
    updateRecord.mockRejectedValue({
      body: {
        output: {
          errors: [{ message: "Close date cannot be in the past." }],
          fieldErrors: {}
        }
      }
    });
    const el = mount();
    getPicklistValues.emit(STAGES);
    await flush();

    btn(el, "close").click();
    await flush();
    const input = q(el, "lightning-input");
    input.value = "2027-03-01";
    input.dispatchEvent(new CustomEvent("change"));
    await flush();
    el.shadowRoot.querySelectorAll("lightning-button")[1].click();
    await flush();

    expect(updateRecord).toHaveBeenCalledWith({
      fields: { Id: "006A", CloseDate: "2027-03-01" }
    });
    expect(q(el, ".c360-oc-editor__error").textContent).toBe(
      "Close date cannot be in the past."
    );
    expect(q(el, "lightning-input")).not.toBeNull();
  });

  it("will not save an unchanged value", async () => {
    const el = mount();
    getPicklistValues.emit(STAGES);
    await flush();
    btn(el, "stage").click();
    await flush();
    const save = el.shadowRoot.querySelectorAll("lightning-button")[1];
    expect(save.disabled).toBe(true);
  });

  it("opens the opportunity through the navigation guard", async () => {
    const el = mount();
    const nav = jest.fn();
    el.addEventListener("navrequest", nav);
    await flush();
    q(el, ".c360-oc__name").click();
    expect(nav.mock.calls[0][0].detail).toEqual({
      intent: "record",
      recordId: "006A",
      label: "Arvid Dale - Opportunity"
    });
  });
});
