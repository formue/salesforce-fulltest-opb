import { createElement } from "lwc";
import AmlIntelligenceTabs from "c/amlIntelligenceTabs";

// AMLPromptOrchestrator lives only in the org, not in this repo, so the Apex
// module cannot be resolved from disk. `virtual: true` is the escape hatch.
jest.mock(
  "@salesforce/apex/AMLPromptOrchestrator.generateAMLSection",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
import generateAMLSection from "@salesforce/apex/AMLPromptOrchestrator.generateAMLSection";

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

// ---------------------------------------------------------------------------
// Fake-timer helpers
//
// Two mechanical traps make naive fake-timer use fail here:
//
//  1. executeTabFlow opens its try with `await new Promise(r =>
//     setTimeout(r, 50))` BEFORE the Apex call. Advancing timers without also
//     draining microtasks parks the method there forever and the Apex mock is
//     never invoked.
//  2. jest.runAllTimers() throws "Aborting after running 100000 timers",
//     because the 300ms progress setInterval is never cleared while a tab is
//     loading. Always advance by a bounded amount instead.
// ---------------------------------------------------------------------------

/** Advance fake timers and drain microtasks in interleaved steps. */
async function tick(ms, steps = 10) {
  for (let i = 0; i < steps; i++) {
    jest.advanceTimersByTime(Math.ceil(ms / steps));
    // eslint-disable-next-line no-await-in-loop
    await flush();
  }
}

/**
 * An Apex mock that resolves after `ms` of fake time, standing in for a real
 * Agentforce callout. setTimeout here is test scaffolding, not component code;
 * the LWC rule that forbids it does not apply to a jest mock.
 */
function slowApex(ms, value = "RESULT") {
  return () =>
    new Promise((resolve) =>
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      setTimeout(() => resolve(value), ms)
    );
}

/** Opt a describe block into fake timers. Call at the top of the block. */
function useFakeTimers() {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());
}

/**
 * Mount and click Run All. Returns the element with every tab mid-flight;
 * the caller advances with tick() to drive tabs to completion.
 * Requires fake timers (call useFakeTimers() in the enclosing describe).
 */
async function startRun(props = ALL_PROMPTS) {
  const el = await mount(props);
  qa(el, "lightning-button")
    .find((b) => b.label === "Run All")
    .click();
  await flush();
  return el;
}

/**
 * Settings now lives behind the header overflow menu, so opening it is a
 * select event rather than a click on a gear icon. The sfdx-lwc-jest
 * buttonMenu stub emits nothing of its own, so dispatch the event directly.
 */
async function openSettings(el) {
  q(el, "lightning-button-menu").dispatchEvent(
    new CustomEvent("select", { detail: { value: "settings" } })
  );
  await flush();
}

/** Close the Settings modal the way the analyst does. */
async function closeSettings(el) {
  qa(el, "lightning-button")
    .find((b) => b.label === "Apply & Close")
    .click();
  await flush();
}

describe("fake-timer harness (slice 0)", () => {
  useFakeTimers();

  it("reaches the Apex call past the 50ms park", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    await startRun();
    expect(generateAMLSection).not.toHaveBeenCalled(); // still parked

    await tick(200);
    expect(generateAMLSection).toHaveBeenCalledTimes(5);
  });

  it("drives a run through to rendered content", async () => {
    generateAMLSection.mockResolvedValue("**Heading**\nBody text.");
    const el = await startRun();
    await tick(3000);

    const values = qa(el, "lightning-formatted-rich-text").map((n) => n.value);
    expect(values.some((v) => v && v.includes("Body text."))).toBe(true);
  });

  it("exposes the Stop button on the active tab while loading", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    const el = await startRun();
    const stop = qa(el, "lightning-button").find((b) => b.label === "Stop");
    expect(stop).toBeDefined();
    expect(stop.dataset.id).toBe("core");
  });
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
    await openSettings(el);
    expect(qa(el, ".slds-modal")).toHaveLength(1);
  });

  // Slice 3a: modal footer + close buttons are base components, not raw
  // <button class="modern-btn">.
  it("uses base components for the settings modal footer and close button", async () => {
    const el = await mount();
    await openSettings(el);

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

// ---------------------------------------------------------------------------
// A2: the two execution-mode toggles (batch "Run All" strategy + Pro
// multi-pass strategy) collapse into one "Execution Strategy" control that
// drives both. The Settings modal must now carry exactly one parallel/serial
// pair, and no separate Pro execution-style section.
// ---------------------------------------------------------------------------
describe("execution strategy (A2)", () => {
  it("renders a single execution-strategy control pair in settings", async () => {
    const el = await mount();
    await openSettings(el);
    expect(qa(el, '[data-mode="parallel"]')).toHaveLength(1);
    expect(qa(el, '[data-mode="serial"]')).toHaveLength(1);
  });

  it("no longer shows a separate Pro multi-pass execution-style section", async () => {
    const el = await mount();
    await openSettings(el);
    // Turn Pro mode on so the advanced section renders. handleModeChange
    // reads event.target.checked.
    const toggle = qa(el, "lightning-input").find(
      (i) => i.label === "Pro Mode"
    );
    toggle.checked = true;
    toggle.dispatchEvent(new CustomEvent("change"));
    await flush();
    expect(q(el, ".slds-modal__content").textContent).not.toContain(
      "Pro Mode Multi-Pass Execution Style"
    );
    // Still just the one strategy pair even with Pro on.
    expect(qa(el, '[data-mode="serial"]')).toHaveLength(1);
  });
});

describe("header and toolbar (slice 3b)", () => {
  it("uses base components for every header and toolbar action", async () => {
    const el = await mount();
    const toolbar = q(el, ".aml-toolbar");
    const header = q(el, ".wph-header");

    expect(header.querySelectorAll(".modern-btn")).toHaveLength(0);
    expect(toolbar.querySelectorAll(".modern-btn")).toHaveLength(0);
    expect(q(el, "lightning-button-group")).not.toBeNull();
  });

  it("exposes Pins/Flags/Audit as tabs inside one Review workspace (A1)", async () => {
    const el = await mount();
    const labels = qa(el, "lightning-button").map((b) => b.label);
    expect(labels).toContain("Review");
    // They are no longer three separate toolbar buttons.
    expect(labels).not.toContain("Pins");
    expect(labels).not.toContain("Flags");
    expect(labels).not.toContain("Audit Log");

    qa(el, "lightning-button")
      .find((b) => b.label === "Review")
      .click();
    await flush();
    // Counts fold into the tab labels (no suffix on a fresh mount).
    const tabLabels = qa(el, ".aml-workspace-tab").map((t) =>
      t.textContent.trim()
    );
    expect(tabLabels).toContain("Pins");
    expect(tabLabels).toContain("Flags");
    expect(tabLabels).toContain("Audit Log");
  });

  it("gives the icon-only header actions an accessible name", async () => {
    const el = await mount();
    const menu = q(el, "lightning-button-menu");
    expect(menu.alternativeText).toBe("More actions");
    const items = qa(el, "lightning-menu-item").map((i) => i.value);
    expect(items).toEqual(["settings", "new"]);
  });
});

describe("in-content actions (slice 3c)", () => {
  it("resolves data-id when an icon-bearing action is clicked", async () => {
    // Regression guard. These buttons used to be <button data-id> wrapping a
    // <lightning-icon>. Clicking the icon retargeted event.target to the icon,
    // which carries no data-id, so handlers reading event.target.dataset.id
    // got undefined. As a lightning-button the icon lives in the button's own
    // shadow root, so event.target is always the element holding data-id.
    generateAMLSection.mockResolvedValue("result text");
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });

    const generate = qa(el, "lightning-button").find(
      (b) => b.label === "Generate Insight"
    );
    expect(generate).toBeDefined();
    expect(generate.dataset.id).toBe("core");
    // The icon is now an attribute of the button, not a child element that
    // could steal event.target.
    expect(generate.iconName).toBe("utility:magicwand");

    // executeTabFlow sets the tab out of its idle state synchronously, so
    // the idle CTA disappearing proves the tab id resolved from data-id.
    generate.click();
    await flush();
    const stillIdle = qa(el, "lightning-button").some(
      (b) => b.label === "Generate Insight"
    );
    expect(stillIdle).toBe(false);
  });

  it("leaves no raw modern-btn in the rendered markup", async () => {
    const el = await mount();
    // The only two raw modern-btn buttons left in the template live in the
    // selection overlay, which is not rendered until text is selected.
    expect(qa(el, "button.modern-btn")).toHaveLength(0);
  });

  // handleAbort and toggleAuditTrail also read event.target.dataset.id, and
  // their buttons only render in transient states. Guard that both carry a
  // data-id on the element the click actually targets.
  it("puts data-id on the Stop button that handleAbort reads", async () => {
    generateAMLSection.mockReturnValue(new Promise(() => {}));
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });
    qa(el, "lightning-button")
      .find((b) => b.label === "Generate Insight")
      .click();
    await flush();

    const stop = qa(el, "lightning-button").find((b) => b.label === "Stop");
    expect(stop).toBeDefined();
    expect(stop.dataset.id).toBe("core");
  });

  it("puts data-id on the audit-trail toggle that toggleAuditTrail reads", async () => {
    const el = await mount({
      ...ALL_PROMPTS,
      analyzerRecord: {
        Id: "a0X000000000001AAA",
        Core_Snapshot__c: "**Identity Check**\nVerified."
      }
    });
    // Saved records render the content footer row.
    const footer = qa(el, "lightning-button").filter((b) =>
      ["Copy Snippet", "Rerun Insight"].includes(b.label)
    );
    expect(footer.length).toBeGreaterThan(0);
    footer.forEach((b) => expect(b.dataset.id).toBe("core"));
  });
});

// A3: a single-tab run shows an honest indeterminate loading state (the
// skeleton), NOT a fabricated per-tab percentage bar. The only progress bar in
// the component now is the batch bar, which appears during Run All.
describe("progress (A3 honest indeterminate)", () => {
  it("shows the loading skeleton and no fake per-tab progress bar", async () => {
    generateAMLSection.mockReturnValue(new Promise(() => {}));
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });

    qa(el, "lightning-button")
      .find((b) => b.label === "Generate Insight")
      .click();
    await flush();

    expect(q(el, ".ai-skeleton-body")).not.toBeNull();
    // A single-tab run has no batch bar, so there is no progress bar at all.
    expect(qa(el, "lightning-progress-bar")).toHaveLength(0);
  });
});

describe("empty states (slice 8)", () => {
  it("renders the idle state as an SLDS box with no inline styling", async () => {
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });
    const idle = q(el, ".aml-empty-state");
    expect(idle).not.toBeNull();
    expect(idle.classList.contains("slds-box")).toBe(true);
    expect(idle.getAttribute("style")).toBeNull();
    expect(qa(el, ".modern-state-box")).toHaveLength(0);
  });

  it("uses utility:success rather than an --sds-c-* icon override", async () => {
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });
    const icons = qa(el, ".aml-empty-state__item lightning-icon");
    expect(icons.length).toBeGreaterThan(0);
    icons.forEach((i) => {
      expect(i.iconName).toBe("utility:success");
      expect(i.getAttribute("style")).toBeNull();
    });
  });
});

describe("batch progress bar (slice 1)", () => {
  useFakeTimers();

  it("shows the bar during a run and hides it when the queue ends", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    const el = await startRun();
    expect(q(el, ".overall-progress-container")).not.toBeNull();

    await tick(5000);
    expect(q(el, ".overall-progress-container")).toBeNull();
  });

  // REGRESSION. An aborted tab is left hasContent:false, progress:0 forever,
  // so the old `overallProgress >= 100` hide predicate was unsatisfiable: a
  // 5-tab run caps at (4*100+0)/5 = 80% and the bar never went away.
  // Verified red before the fix, sitting at 80.0%.
  it("hides the bar after a tab is aborted", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    const el = await startRun();

    qa(el, "lightning-button")
      .find((b) => b.label === "Stop")
      .click();
    await flush();
    await tick(8000);

    expect(q(el, ".overall-progress-container")).toBeNull();
  });

  it("shows a whole-number percentage, not false precision", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    const el = await startRun();
    await tick(1000);

    const pct = q(el, ".progress-percent");
    expect(pct).not.toBeNull();
    expect(pct.textContent.trim()).toMatch(/^\d+%$/);
  });

  it("names what is running and how many are done", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    const el = await startRun();
    await tick(1000);

    const title = q(el, ".progress-title").textContent;
    expect(title).toContain("of 5");
    expect(title).not.toContain("Agentforce Batch Processing");
  });

  // The live region deliberately carries only the section count, not the
  // elapsed seconds: a polite region holding a per-second counter would
  // re-announce the whole bar every second for the length of the run.
  it("announces section progress without re-announcing every second", async () => {
    generateAMLSection.mockResolvedValue("RESULT");
    const el = await startRun();

    const live = q(el, '[aria-live="polite"].slds-assistive-text');
    expect(live).not.toBeNull();
    expect(live.textContent).toContain("of 5 sections complete");
    expect(live.textContent).not.toMatch(/\d+s/);
  });
});

describe("cancel (slice 2)", () => {
  useFakeTimers();

  const cancelBtn = (el) =>
    qa(el, "lightning-button").find((b) => b.label === "Cancel All");
  const runBtn = (el) =>
    qa(el, "lightning-button").find((b) => b.label === "Run All");

  it("offers no Cancel All until a batch is running", async () => {
    const el = await mount();
    expect(cancelBtn(el)).toBeUndefined();
  });

  it("offers Cancel All while a batch is running", async () => {
    generateAMLSection.mockImplementation(slowApex(20000));
    const el = await startRun();
    expect(cancelBtn(el)).toBeDefined();
  });

  it("disables Run All while a batch is running, re-enables after", async () => {
    generateAMLSection.mockImplementation(slowApex(20000));
    const el = await startRun();
    expect(runBtn(el).disabled).toBe(true);

    // Phase 1 (4 tabs in parallel, 20s) then phase 2 (risk, 20s), plus the
    // 1.5s retire delay.
    await tick(60000, 60);
    expect(runBtn(el).disabled).toBe(false);
  });

  it("keeps the bar up but retitled while cancelling, then retires it", async () => {
    generateAMLSection.mockImplementation(slowApex(20000));
    const el = await startRun();
    await tick(1000);

    cancelBtn(el).click();
    await flush();

    // The callout is still in flight: the bar must stay reachable, not vanish
    // and leave a dead toolbar.
    expect(q(el, ".overall-progress-container")).not.toBeNull();
    expect(q(el, ".progress-title").textContent).toContain("Cancelling");
    expect(cancelBtn(el).disabled).toBe(true);

    await tick(30000, 40);
    expect(q(el, ".overall-progress-container")).toBeNull();
  });

  // In serial mode the queue iterates an id list captured up front, and
  // executeTabFlow resets isAborted at its top -- so without the
  // _cancelRequested flag a cancelled queue would keep dispatching.
  it("stops dispatching further tabs in serial mode", async () => {
    generateAMLSection.mockImplementation(slowApex(5000));
    const el = await mount();
    // The execution-strategy toggle lives in the Settings modal. After the
    // A2 merge there is a single parallel/serial control (it drives both Run
    // All ordering and Pro multi-pass), so [0] is that one control.
    await openSettings(el);
    qa(el, '[data-mode="serial"]')[0].click();
    await flush();
    // The old gesture re-clicked the gear here, which never closed anything --
    // handleOpenSettings sets true rather than toggling. Close it properly.
    await closeSettings(el);

    runBtn(el).click();
    await flush();
    await tick(6000);

    const callsBeforeCancel = generateAMLSection.mock.calls.length;
    cancelBtn(el).click();
    await flush();
    await tick(40000, 50);

    // At most the one already in flight may complete after the cancel.
    expect(generateAMLSection.mock.calls.length).toBeLessThanOrEqual(
      callsBeforeCancel + 1
    );
    expect(generateAMLSection.mock.calls.length).toBeLessThan(5);
  });
});

describe("failed sections (slice 4)", () => {
  useFakeTimers();

  const ONE = { promptCoreSnapshot: "Prompt_Core" };
  const runOne = async (el) => {
    qa(el, "lightning-button")
      .find((b) => b.label === "Generate Insight" || b.label === "Try Again")
      .click();
    await tick(3000);
  };

  it("shows a real error state, not a hand-rolled alert", async () => {
    generateAMLSection.mockRejectedValue({ body: { message: "Row lock" } });
    const el = await mount(ONE);
    await runOne(el);

    const pane = q(el, ".aml-empty-state_error");
    expect(pane).not.toBeNull();
    expect(pane.textContent).toContain("Row lock");
    expect(qa(el, ".slds-notify")).toHaveLength(0);
  });

  it("marks the tab as failed, not complete", async () => {
    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    const el = await mount(ONE);
    await runOne(el);

    const tab = q(el, '[role="tab"]');
    expect(tab.className).toContain("tab-error");
    expect(tab.className).not.toContain("tab-complete");
  });

  it("keeps Save and Draft Case locked when a section failed", async () => {
    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    const el = await startRun();
    await tick(5000);

    const labels = qa(el, "lightning-button").map((b) => b.label);
    expect(labels).not.toContain("Save");
    expect(labels).not.toContain("Draft Case");
  });

  // REGRESSION. The catch wrote `result` but never `rawResult`, and the reset
  // block at the top of executeTabFlow never cleared it either. gatherContextData
  // -> _gatherSavePayload reads rawResult, so a tab that succeeded, was rerun and
  // failed would silently save the PREVIOUS run's text under a fresh timestamp.
  // On HEAD all five tabs end up hasContent:true (errors counted as successes),
  // so Save unlocks and the payload carries the stale text -- this fails there.
  it("never saves a previous run's text for a failed section", async () => {
    generateAMLSection.mockResolvedValue("GOOD CORE TEXT");
    const el = await mount({
      ...ALL_PROMPTS,
      flowApiNameSaveProfile: "Save_Flow"
    });

    // 1. every section succeeds
    qa(el, "lightning-button")
      .find((b) => b.label === "Run All")
      .click();
    await tick(6000);

    // 2. core is rerun and fails
    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    qa(el, "lightning-button")
      .find((b) => b.label === "Rerun Insight")
      .click();
    await tick(3000);

    // 3. Save is now locked, so the stale text cannot reach Salesforce at all.
    expect(
      qa(el, "lightning-button").find((b) => b.label === "Save")
    ).toBeUndefined();

    // 4. After a successful retry the payload carries the NEW text, proving
    //    rawResult was cleared rather than left holding the old run.
    generateAMLSection.mockResolvedValue("RECOVERED CORE TEXT");
    qa(el, "lightning-button")
      .find((b) => b.label === "Try Again")
      .click();
    await tick(3000);

    generateAMLSection.mockClear();
    qa(el, "lightning-button")
      .find((b) => b.label === "Save")
      .click();
    await flush();
    qa(el, "lightning-button")
      .find((b) => b.label === "Confirm Save")
      .click();
    await tick(2000);

    const call = generateAMLSection.mock.calls.find(
      (c) => c[0]?.additionalInputs?.inputSaveMode
    );
    expect(call).toBeDefined();
    expect(call[0].additionalInputs.inputCoreSnapshot).toBe(
      "RECOVERED CORE TEXT"
    );
  });

  // REGRESSION. totalContentTabs filters on hasContent, but reviewedTabCount
  // is Object.keys(_reviewedTabs).length and _startReviewTimer had already
  // written the key. Without deleting it on failure the tab leaves the
  // denominator while staying in the numerator -> "2/1 reviewed".
  it("keeps the review counter within its denominator", async () => {
    generateAMLSection.mockResolvedValue("GOOD");
    const el = await mount({
      promptCoreSnapshot: "Prompt_Core",
      promptRecentActivity: "Prompt_Activity"
    });

    qa(el, "lightning-button")
      .find((b) => b.label === "Run All")
      .click();
    await tick(10000, 30);

    // Visit both tabs so both get marked reviewed, then return to the first.
    qa(el, '[role="tab"]')[1].click();
    await tick(6000);
    qa(el, '[role="tab"]')[0].click();
    await tick(6000);

    const before = q(el, ".aml-review-progress");
    expect(before.textContent).toContain("2/2");

    // Fail the active (already-reviewed) tab. Without the _reviewedTabs
    // delete this reads "2/1".
    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    qa(el, "lightning-button")
      .find((b) => b.label === "Rerun Insight")
      .click();
    await tick(3000);

    const after = q(el, ".aml-review-progress");
    expect(after.textContent).toContain("1/1");
  });

  it("clears the error when the section is retried successfully", async () => {
    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    const el = await mount(ONE);
    await runOne(el);
    expect(q(el, ".aml-empty-state_error")).not.toBeNull();

    generateAMLSection.mockResolvedValue("RECOVERED");
    await runOne(el);

    expect(q(el, ".aml-empty-state_error")).toBeNull();
    const values = qa(el, "lightning-formatted-rich-text").map((n) => n.value);
    expect(values.some((v) => v && v.includes("RECOVERED"))).toBe(true);
  });
});

describe("wait feedback and a11y (slices 3 and 5)", () => {
  useFakeTimers();

  // Elapsed seconds live on the batch bar, which survives tab switches. The
  // per-tab line carries only the escalation, so the two do not duplicate.
  it("shows elapsed seconds on the batch bar once worth measuring", async () => {
    generateAMLSection.mockImplementation(slowApex(120000));
    const el = await startRun();

    await tick(1000);
    expect(q(el, ".progress-title").textContent).not.toMatch(/\d+s/);
    expect(q(el, ".ai-processing-wait")).toBeNull();

    await tick(9000);
    expect(q(el, ".progress-title").textContent).toMatch(/\d+s/);
    expect(q(el, ".ai-processing-wait")).toBeNull(); // no duplicate counter
  });

  it("warns when the call outlives the progress simulator", async () => {
    generateAMLSection.mockImplementation(slowApex(120000));
    const el = await startRun();
    await tick(50000, 60);

    expect(q(el, ".ai-processing-wait").textContent).toContain(
      "longer than usual"
    );
  });

  // A3: the batch bar reports settled sections, not a simulated ramp, so it
  // honestly reads 0% while every section is still in flight.
  it("reports 0% while nothing has settled, not a fabricated ramp", async () => {
    generateAMLSection.mockImplementation(slowApex(120000));
    const el = await startRun();
    await tick(60000, 60);

    const pct = Number(q(el, ".progress-percent").textContent.replace("%", ""));
    expect(pct).toBe(0);
  });

  it("gives the status line a style rule instead of inline font sizes", async () => {
    generateAMLSection.mockImplementation(slowApex(120000));
    const el = await startRun();

    const texts = qa(el, ".ai-processing-text");
    expect(texts.length).toBeGreaterThan(0);
    texts.forEach((n) => {
      expect(n.getAttribute("style") || "").not.toContain("font-size");
    });
  });
});

describe("review findings", () => {
  useFakeTimers();

  // BLOCKER. _cancelRequested was reset only in handleRunAll/handleRefreshAll,
  // but the guard at the top of executeTabFlow is unconditional. After a
  // Cancel All, every single-tab run (Generate Insight, Rerun, Try Again) hit
  // the guard, set isIdle and returned -- so the tab silently reverted to its
  // empty state and the click looked like it had worked.
  it("still runs a single tab after a batch was cancelled", async () => {
    generateAMLSection.mockImplementation(slowApex(60000));
    const el = await startRun();
    await tick(1000);

    qa(el, "lightning-button")
      .find((b) => b.label === "Cancel All")
      .click();
    await tick(80000, 60);

    generateAMLSection.mockClear();
    generateAMLSection.mockResolvedValue("RECOVERED");
    const run = qa(el, "lightning-button").find(
      (b) => b.label === "Generate Insight" || b.label === "Try Again"
    );
    expect(run).toBeDefined();
    run.click();
    await tick(3000);

    expect(generateAMLSection).toHaveBeenCalled();
  });

  // BLOCKER. The finally logged "<label> analysis complete" on the error path
  // too, and _gatherSavePayload serialises _auditLog into
  // inputSessionAuditLog -- so a failure was persisted to Salesforce as a
  // success. Same defect class rawResult had.
  it("does not log a failed section as complete", async () => {
    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });
    qa(el, "lightning-button")
      .find((b) => b.label === "Generate Insight")
      .click();
    await tick(3000);

    // Open the Review workspace, then switch to its Audit tab.
    qa(el, "lightning-button")
      .find((b) => b.label === "Review")
      .click();
    await flush();
    q(el, '.aml-workspace-tab[data-tab="audit"]').click();
    await flush();

    const entries = qa(el, ".aml-audit-entry").map((e) => e.textContent);
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.join(" ")).not.toContain("analysis complete");
    expect(entries.join(" ")).toContain("analysis failed");
  });

  // A failed rerun must clear the section's prior text so no dependent flow
  // (Risk / Draft Case / Save) can pick up a stale result. Chat used to be the
  // unguarded path that exposed this; with chat gone, assert the cleared state
  // directly in the rendered section.
  it("clears a section's old text when a rerun fails", async () => {
    generateAMLSection.mockResolvedValue("GOOD CORE TEXT");
    const el = await mount({ promptCoreSnapshot: "Prompt_Core" });
    qa(el, "lightning-button")
      .find((b) => b.label === "Generate Insight")
      .click();
    await tick(3000);

    const hasGoodText = () =>
      qa(el, "lightning-formatted-rich-text").some(
        (n) => n.value && n.value.includes("GOOD CORE TEXT")
      );
    expect(hasGoodText()).toBe(true);

    generateAMLSection.mockRejectedValue({ body: { message: "boom" } });
    qa(el, "lightning-button")
      .find((b) => b.label === "Rerun Insight")
      .click();
    await tick(3000);

    expect(hasGoodText()).toBe(false);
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

// ---------------------------------------------------------------------------
// A1: Pins / Flags / Audit are consolidated into one in-flow "Review"
// workspace with internal tabs, so at most one review surface is ever on
// screen and only one toolbar button opens it.
// ---------------------------------------------------------------------------
describe("review workspace", () => {
  const openReview = async (el) => {
    qa(el, "lightning-button")
      .find((b) => b.label === "Review")
      .click();
    await flush();
  };
  const selectTab = async (el, tab) => {
    q(el, `.aml-workspace-tab[data-tab="${tab}"]`).click();
    await flush();
  };

  it("opens and closes the workspace from the single Review button", async () => {
    const el = await mount();
    expect(q(el, ".aml-workspace")).toBeNull();
    await openReview(el);
    expect(q(el, ".aml-workspace")).not.toBeNull();
    await openReview(el);
    expect(q(el, ".aml-workspace")).toBeNull();
  });

  it("shows the Pins tab first", async () => {
    const el = await mount();
    await openReview(el);
    // Pin empty-state prompt proves the Pins tabpanel is the default.
    expect(q(el, ".aml-pin-empty")).not.toBeNull();
    expect(q(el, ".aml-audit-scroll")).toBeNull();
  });

  it.each([
    ["flags", ".aml-panel-empty"],
    ["audit", ".aml-audit-scroll"],
    ["pins", ".aml-pin-empty"]
  ])("renders only the %s tabpanel when selected", async (tab, selector) => {
    const el = await mount();
    await openReview(el);
    await selectTab(el, tab);
    expect(q(el, selector)).not.toBeNull();
    // Exactly one tabpanel is ever in the DOM.
    expect(qa(el, ".aml-workspace-body")).toHaveLength(1);
  });

  it("marks the active tab with aria-selected", async () => {
    const el = await mount();
    await openReview(el);
    await selectTab(el, "audit");
    const auditTab = q(el, '.aml-workspace-tab[data-tab="audit"]');
    const pinsTab = q(el, '.aml-workspace-tab[data-tab="pins"]');
    expect(auditTab.getAttribute("aria-selected")).toBe("true");
    expect(pinsTab.getAttribute("aria-selected")).toBe("false");
  });
});

// ---------------------------------------------------------------------------
// Slice 2: the section-header meta row. Engine, timestamp and review state
// used to be four independently hand-styled pills (three of them carrying
// their own linear-gradient); they are now one projection + one stylesheet.
// ---------------------------------------------------------------------------
describe("section meta row", () => {
  const pillLabels = (el) =>
    qa(el, ".aml-meta-pill").map((n) => n.textContent.trim());

  describe("after a run", () => {
    useFakeTimers();

    it("shows the engine and timestamp pills for a standard run", async () => {
      generateAMLSection.mockResolvedValue("RESULT");
      const el = await startRun();
      await tick(5000);

      const labels = pillLabels(el);
      expect(labels).toContain("STANDARD MODEL");
      expect(labels.some((l) => l.startsWith("Generated:"))).toBe(true);
    });

    it("styles the pills from the stylesheet, not inline gradients", async () => {
      generateAMLSection.mockResolvedValue("RESULT");
      const el = await startRun();
      await tick(5000);

      const pills = qa(el, ".aml-meta-pill");
      expect(pills.length).toBeGreaterThan(0);
      pills.forEach((pill) => {
        expect(pill.getAttribute("style")).toBeNull();
      });
      // No descendant of the meta row carries an inline style at all, which
      // is the stronger form of "no hand-rolled gradients in here".
      const styled = [...q(el, ".aml-meta-row").querySelectorAll("[style]")];
      expect(styled).toHaveLength(0);
    });
  });

  describe("hydrated from a saved record", () => {
    const SAVED_META = {
      Id: "a0X000000000002AAA",
      Core_Snapshot__c: "**Identity Check**\nSubject verified.",
      Risk_Score__c: 72
    };

    it("renders the SAVED pill in the meta row", async () => {
      const el = await mount({ ...ALL_PROMPTS, analyzerRecord: SAVED_META });
      expect(pillLabels(el)).toContain("LOADED FROM SAVED");
    });

    // The SAVED pill moved up out of the footer, so it must not appear twice.
    it("does not also render a SAVED badge in the footer", async () => {
      const el = await mount({ ...ALL_PROMPTS, analyzerRecord: SAVED_META });
      const footer = q(el, ".modern-footer-actions");
      expect(footer).not.toBeNull();
      expect(footer.textContent).not.toContain("LOADED FROM SAVED");
    });

    // Guards the hydrate-reset trap: executedMode is cleared on hydrate but
    // executedRuns is not, so a run count on this pill would be last run's.
    it("never puts a run count on the SAVED pill", async () => {
      const el = await mount({ ...ALL_PROMPTS, analyzerRecord: SAVED_META });
      const saved = pillLabels(el).find((l) => l.includes("LOADED FROM SAVED"));
      expect(saved).toBe("LOADED FROM SAVED");
    });
  });

  it("renders no meta row before anything has run", async () => {
    const el = await mount();
    expect(qa(el, ".aml-meta-pill")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Slice 3: Expand All + Collapse All collapse into one toggle whose label is
// derived from _collapsedSections, never from a stored per-tab field.
// ---------------------------------------------------------------------------
describe("section expand/collapse toggle", () => {
  useFakeTimers();

  // _parseIntoSections splits on a /(?=\*\*[^*]+\*\*)/ lookahead, which also
  // fires on a header's own CLOSING "**" when the body between two headers is
  // asterisk-free -- that collapses the split and yields zero usable headers.
  // Real Agentforce output carries markdown bullets, which breaks the run and
  // lets the headers survive, so the fixture mirrors that shape.
  const THREE_SECTIONS =
    "**Header One**\n* alpha\n* beta\n" +
    "**Header Two**\n* gamma\n" +
    "**Header Three**\n* delta";

  const toggle = (el) =>
    qa(el, "lightning-button").find(
      (b) => b.label === "Collapse all" || b.label === "Expand all"
    );

  /** Run every tab to completion with multi-section output. */
  async function runWithSections() {
    generateAMLSection.mockResolvedValue(THREE_SECTIONS);
    const el = await startRun();
    await tick(5000);
    return el;
  }

  it("offers one toggle, not an Expand All / Collapse All pair", async () => {
    const el = await runWithSections();
    const labels = qa(el, "lightning-button").map((b) => b.label);
    expect(labels).not.toContain("Expand All");
    expect(labels).not.toContain("Collapse All");
    expect(toggle(el)).toBeDefined();
  });

  it("collapses every section and flips the label back", async () => {
    const el = await runWithSections();
    expect(qa(el, ".aml-section-body").length).toBeGreaterThan(0);
    expect(toggle(el).label).toBe("Collapse all");

    toggle(el).click();
    await flush();

    expect(qa(el, ".aml-section-body")).toHaveLength(0);
    expect(toggle(el).label).toBe("Expand all");
  });

  it("expands every section again on the second click", async () => {
    const el = await runWithSections();
    const before = qa(el, ".aml-section-body").length;

    toggle(el).click();
    await flush();
    toggle(el).click();
    await flush();

    expect(qa(el, ".aml-section-body")).toHaveLength(before);
    expect(toggle(el).label).toBe("Collapse all");
  });

  // The label must follow the real collapse state, so collapsing a single
  // accordion by hand cannot leave the toggle claiming "Collapse all" for a
  // tab that is already fully collapsed.
  it("still offers Collapse all while only one section is collapsed", async () => {
    const el = await runWithSections();
    const headers = qa(el, ".aml-section-header");
    const total = headers.length;
    expect(total).toBeGreaterThan(1);

    headers[0].click();
    await flush();

    expect(qa(el, ".aml-section-body")).toHaveLength(total - 1);
    expect(toggle(el).label).toBe("Collapse all");

    toggle(el).click();
    await flush();
    expect(qa(el, ".aml-section-body")).toHaveLength(0);
  });

  it("flips to Expand all once every accordion is closed by hand", async () => {
    const el = await runWithSections();
    qa(el, ".aml-section-header").forEach((h) => h.click());
    await flush();

    expect(qa(el, ".aml-section-body")).toHaveLength(0);
    expect(toggle(el).label).toBe("Expand all");
  });
});

// ---------------------------------------------------------------------------
// Slice 4: the risk gauge was a centred three-stack (dial / label / caption /
// Override) eating ~160px before any content. It is now one horizontal row,
// and the scale caption is gone -- the explanation modal the dial opens
// already states the thresholds.
// ---------------------------------------------------------------------------
describe("risk gauge block", () => {
  useFakeTimers();

  /** Drive a run whose risk section carries a score, then select Risk. */
  async function runWithScore(score = 72) {
    // Only the risk tab parses [RISK_SCORE:n]; key off the flow name the
    // component actually passes rather than inventing a parameter.
    generateAMLSection.mockImplementation(({ flowApiName }) =>
      Promise.resolve(
        flowApiName === ALL_PROMPTS.promptRiskSummary
          ? `[RISK_SCORE: ${score}]\n**Risk Drivers**\n* finding\n**Notes**\n* b`
          : "**Out**\n* a"
      )
    );
    const el = await mount();
    qa(el, "lightning-button")
      .find((b) => b.label === "Run All")
      .click();
    await flush();
    await tick(6000);
    qa(el, '[role="tab"]')
      .find((t) => t.dataset.id === "risk")
      .click();
    await flush();
    return el;
  }

  it("lays the gauge out as a single row", async () => {
    const el = await runWithScore();
    expect(q(el, ".aml-gauge-row")).not.toBeNull();
  });

  it("keeps the dial clickable and opens exactly one dialog", async () => {
    const el = await runWithScore();
    q(el, ".aml-gauge-trigger").click();
    await flush();

    expect(qa(el, 'section[role="dialog"]')).toHaveLength(1);
    expect(q(el, ".slds-modal__content").textContent).toContain(
      "Score Thresholds"
    );
  });

  it("keeps data-id on the Override button", async () => {
    const el = await runWithScore();
    const override = qa(el, "lightning-button").find(
      (b) => b.label === "Override AI Score"
    );
    expect(override).toBeDefined();
    expect(override.dataset.id).toBe("risk");
  });

  // The caption duplicated the modal. It may only live in the modal now.
  it("states the scale only inside the explanation modal", async () => {
    const el = await runWithScore();
    expect(q(el, ".aml-gauge-row").textContent).not.toContain("Scale:");

    q(el, ".aml-gauge-trigger").click();
    await flush();
    expect(q(el, ".slds-modal__content").textContent).toContain(
      "Standard Validation"
    );
  });

  it("renders the score and its label in the row", async () => {
    const el = await runWithScore(72);
    const row = q(el, ".aml-gauge-row");
    expect(row.textContent).toContain("72");
    expect(q(el, ".aml-gauge-label")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Slice 5: the inline User Guide (~700 lines of template, incl. dated release
// notes) is gone. Its content lives in AdivsorAssistant/AML_INTELLIGENCE_GUIDE.md.
// ---------------------------------------------------------------------------
describe("user guide removal", () => {
  it("renders no guide strip", async () => {
    const el = await mount();
    expect(q(el, ".aml-guide")).toBeNull();
    expect(q(el, ".aml-guide-header")).toBeNull();
    expect(qa(el, ".aml-guide-tab")).toHaveLength(0);
  });

  it("renders no guide sub-tab buttons", async () => {
    const el = await mount();
    const text = el.shadowRoot.textContent;
    expect(text).not.toContain("User Guide");
    expect(text).not.toContain("Quick Reference");
    expect(text).not.toContain("Release Notes");
  });

  it("keeps the toolbar and tab bar intact without it", async () => {
    const el = await mount();
    expect(qa(el, '[role="tab"]')).toHaveLength(5);
    expect(q(el, ".aml-toolbar")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Slice 6: the header keeps Run All and Refresh; New and Model Settings move
// behind one overflow menu.
// ---------------------------------------------------------------------------
describe("header overflow menu", () => {
  it("leaves only Run All, Refresh and the menu in the header", async () => {
    const el = await mount();
    const header = q(el, ".wph-header-right");
    const labels = [...header.querySelectorAll("lightning-button")].map(
      (b) => b.label
    );
    expect(labels).toEqual(["Run All"]);
    expect(header.querySelectorAll("lightning-button-icon")).toHaveLength(1);
    expect(header.querySelectorAll("lightning-button-menu")).toHaveLength(1);
  });

  it("drops the decorative subtitle", async () => {
    const el = await mount();
    expect(q(el, ".wph-subtitle")).toBeNull();
    expect(q(el, ".wph-title").textContent).toContain(
      "Agentforce AML Intelligence"
    );
  });

  it("opens the settings modal from the menu", async () => {
    const el = await mount();
    expect(qa(el, ".slds-modal")).toHaveLength(0);
    await openSettings(el);
    expect(qa(el, ".slds-modal")).toHaveLength(1);
  });

  // Must run something FIRST: at default mount every tab is already idle, so
  // asserting on .aml-empty-state alone passes whether or not the menu ever
  // reaches handleNewAnalysis.
  describe("new analysis", () => {
    useFakeTimers();

    it("clears generated content from the menu", async () => {
      generateAMLSection.mockResolvedValue("**A**\n* x\n**B**\n* y");
      const el = await startRun();
      await tick(5000);
      const content = () =>
        qa(el, "lightning-formatted-rich-text").filter(
          (n) => n.value && n.value.includes("x")
        );
      expect(content().length).toBeGreaterThan(0);

      q(el, "lightning-button-menu").dispatchEvent(
        new CustomEvent("select", { detail: { value: "new" } })
      );
      await flush();

      expect(content()).toHaveLength(0);
      expect(qa(el, ".aml-empty-state").length).toBeGreaterThan(0);
    });
  });

  it("ignores an unknown menu value", async () => {
    const el = await mount();
    q(el, "lightning-button-menu").dispatchEvent(
      new CustomEvent("select", { detail: { value: "nope" } })
    );
    await flush();
    expect(qa(el, ".slds-modal")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Verdict summary: a post-run banner synthesizing reviewed count, flag count
// and overall risk. Hidden until a run produces content.
// ---------------------------------------------------------------------------
describe("verdict summary", () => {
  useFakeTimers();

  it("is hidden before any run produces content", async () => {
    const el = await mount();
    expect(q(el, ".aml-verdict")).toBeNull();
  });

  it("summarizes the run once results are in", async () => {
    generateAMLSection.mockResolvedValue("**A**\n* x");
    const el = await startRun();
    await tick(8000, 30);

    const verdict = q(el, ".aml-verdict");
    expect(verdict).not.toBeNull();
    expect(verdict.textContent).toContain("sections reviewed");
    expect(verdict.textContent).toMatch(/0 flags/);
  });
});
