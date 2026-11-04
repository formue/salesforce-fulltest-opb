import { createElement } from "lwc";
import AmlIntelligenceTabs from "c/amlIntelligenceTabs";

// AMLPromptOrchestrator lives only in the org, not in this repo, so the Apex
// module cannot be resolved from disk. `virtual: true` is the escape hatch.
jest.mock(
  "@salesforce/apex/AMLPromptOrchestrator.generateAMLSection",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => [...el.shadowRoot.querySelectorAll(sel)];

/** The five prompt properties, in the order initializeTabs() declares them. */
const ALL_PROMPTS = {
  promptCoreSnapshot: "Prompt_Core",
  promptRecentActivity: "Prompt_Activity",
  promptFinancialProfile: "Prompt_Financials",
  promptTransactions: "Prompt_Transactions",
  promptRiskSummary: "Prompt_Risk"
};

/**
 * Mount the component. Props must be assigned before appendChild because
 * initializeTabs() runs once in connectedCallback and filters on flowApiName.
 */
async function mount(props = ALL_PROMPTS) {
  const el = createElement("c-aml-intelligence-tabs", {
    is: AmlIntelligenceTabs
  });
  Object.assign(el, props);
  document.body.appendChild(el);
  await flush();
  return el;
}

afterEach(() => {
  while (document.body.firstChild) {
    document.body.removeChild(document.body.firstChild);
  }
  jest.clearAllMocks();
});

describe("tab collection", () => {
  it("renders one tab per configured prompt", async () => {
    const el = await mount();
    expect(qa(el, '[role="tab"]')).toHaveLength(5);
  });

  it("renders only the tabs that have a prompt configured", async () => {
    const el = await mount({
      promptCoreSnapshot: "Prompt_Core",
      promptRiskSummary: "Prompt_Risk"
    });
    const tabs = qa(el, '[role="tab"]');
    expect(tabs).toHaveLength(2);
    expect(tabs.map((t) => t.dataset.id)).toEqual(["core", "risk"]);
  });

  it("renders no tabs when no prompt is configured", async () => {
    const el = await mount({});
    expect(qa(el, '[role="tab"]')).toHaveLength(0);
  });
});

describe("tab selection", () => {
  it("marks the first tab selected on mount", async () => {
    const el = await mount();
    const tabs = qa(el, '[role="tab"]');
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[1].getAttribute("aria-selected")).toBe("false");
  });

  it("moves selection when a tab is clicked", async () => {
    const el = await mount();
    qa(el, '[role="tab"]')[1].click();
    await flush();

    const tabs = qa(el, '[role="tab"]');
    expect(tabs[0].getAttribute("aria-selected")).toBe("false");
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
  });

  it("advances selection on ArrowRight", async () => {
    const el = await mount();
    q(el, '[role="tablist"]').dispatchEvent(
      new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
    );
    await flush();

    expect(qa(el, '[role="tab"]')[1].getAttribute("aria-selected")).toBe(
      "true"
    );
  });

  it("wraps from the last tab to the first on ArrowRight", async () => {
    const el = await mount();
    const tablist = q(el, '[role="tablist"]');
    for (let i = 0; i < 5; i++) {
      tablist.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })
      );
      // eslint-disable-next-line no-await-in-loop
      await flush();
    }
    expect(qa(el, '[role="tab"]')[0].getAttribute("aria-selected")).toBe(
      "true"
    );
  });
});

describe("modals", () => {
  it("renders no modal on mount", async () => {
    const el = await mount();
    expect(qa(el, ".slds-modal")).toHaveLength(0);
  });

  it("renders exactly one modal when settings is opened", async () => {
    const el = await mount();
    q(el, 'button[title="Model Settings"]').click();
    await flush();
    expect(qa(el, ".slds-modal")).toHaveLength(1);
  });

  // Slice 3a: modal footer + close buttons are base components, not raw
  // <button class="modern-btn">.
  it("uses base components for the settings modal footer and close button", async () => {
    const el = await mount();
    q(el, 'button[title="Model Settings"]').click();
    await flush();

    const modal = q(el, ".slds-modal");
    expect(modal.querySelectorAll("lightning-button")).toHaveLength(1);
    expect(modal.querySelectorAll(".modern-btn")).toHaveLength(0);

    const close = modal.querySelector(
      "lightning-button-icon.slds-modal__close"
    );
    expect(close).not.toBeNull();
    expect(close.alternativeText).toBe("Close");
  });
});

describe("saved-record hydration", () => {
  const SAVED = {
    Id: "a0X000000000001AAA",
    Core_Snapshot__c: "**Identity Check**\nSubject verified against registry.",
    Risk_Score__c: 72
  };

  it("renders saved content through lightning-formatted-rich-text", async () => {
    const el = await mount({ ...ALL_PROMPTS, analyzerRecord: SAVED });
    const values = qa(el, "lightning-formatted-rich-text").map((n) => n.value);
    expect(values.some((v) => v && v.includes("Identity Check"))).toBe(true);
  });

  // Guards the PALETTE <-> :host token duplication. formatResponse is private,
  // so this asserts on the rendered rich-text value instead of calling it.
  // Note: the sfdx-lwc-jest stub does NOT sanitize, so this cannot tell us
  // whether the real sanitizer would strip a var() reference.
  it("inlines the PALETTE hexes into the generated markup", async () => {
    const el = await mount({ ...ALL_PROMPTS, analyzerRecord: SAVED });
    const values = qa(el, "lightning-formatted-rich-text").map((n) => n.value);
    const header = values.find((v) => v && v.includes("Identity Check"));
    expect(header).toContain("#0a1628"); // PALETTE.brandDark
    expect(header).toContain("#2563eb"); // PALETTE.brandAccent
  });

  it("does not mark tabs as having content when no record is supplied", async () => {
    const el = await mount();
    const values = qa(el, "lightning-formatted-rich-text").map((n) => n.value);
    expect(values.some((v) => v && v.includes("Identity Check"))).toBe(false);
  });
});
