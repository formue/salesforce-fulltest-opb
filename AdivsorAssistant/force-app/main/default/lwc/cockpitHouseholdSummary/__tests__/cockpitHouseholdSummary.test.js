import { createElement } from "@lwc/engine-dom";
import CockpitHouseholdSummary, {
  parseSummary,
  clearSummaryCache
} from "c/cockpitHouseholdSummary";
import generateHouseholdSummary from "@salesforce/apex/AdvisorCockpitSummaryService.generateHouseholdSummary";

jest.mock(
  "@salesforce/apex/AdvisorCockpitSummaryService.generateHouseholdSummary",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const REPLY = JSON.stringify({
  headline: "Dale family is overdue for a review.",
  health: "critical",
  healthReason: "No contact logged in the last 12 months.",
  snapshot: ["Arvid and Kari Dale, two members.", "Holds 12.4 M NOK."],
  watchouts: ["One task overdue."],
  nextSteps: ["Book an annual review."],
  talkingPoints: []
});

// The Apex promise settles over several microtasks before the template re-renders.
// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(householdId = "001A", householdName = "Dale Household") {
  const el = createElement("c-cockpit-household-summary", {
    is: CockpitHouseholdSummary
  });
  el.householdId = householdId;
  el.householdName = householdName;
  document.body.appendChild(el);
  return el;
}

const q = (el, sel) => el.shadowRoot.querySelector(sel);

describe("parseSummary", () => {
  it("reads raw JSON", () => {
    const s = parseSummary(REPLY);
    expect(s.headline).toBe("Dale family is overdue for a review.");
    expect(s.health).toBe("critical");
    expect(s.snapshot).toHaveLength(2);
    expect(s.talkingPoints).toEqual([]);
  });

  it("tolerates code fences and a leading sentence", () => {
    const s = parseSummary("Here you go:\n```json\n" + REPLY + "\n```");
    expect(s.headline).toBe("Dale family is overdue for a review.");
  });

  it("drops an unknown health value and non-string bullets", () => {
    const s = parseSummary(
      JSON.stringify({
        headline: "x",
        health: "excellent",
        snapshot: ["ok", 3, "", null]
      })
    );
    expect(s.health).toBeNull();
    expect(s.snapshot).toEqual(["ok"]);
  });

  it("falls back to plain text when the reply is not JSON", () => {
    expect(parseSummary("The family is doing well.")).toEqual({
      plain: "The family is doing well."
    });
  });

  it("reads next steps as {text, action}, and older plain strings too", () => {
    const s = parseSummary(
      JSON.stringify({
        headline: "x",
        nextSteps: [
          { text: "Call Kari about the review.", action: "call" },
          { text: "Think about it.", action: "dance" },
          "Book an annual review."
        ]
      })
    );
    expect(s.nextSteps).toEqual([
      "Call Kari about the review.",
      "Think about it.",
      "Book an annual review."
    ]);
    expect(s.stepActions).toEqual(["call", null, null]);
  });

  it("returns null for an empty reply", () => {
    expect(parseSummary("   ")).toBeNull();
    expect(parseSummary(undefined)).toBeNull();
  });
});

describe("c-cockpit-household-summary", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    clearSummaryCache();
    window.localStorage.clear();
    jest.clearAllMocks();
  });

  it("collapses to a one-line peek and remembers the choice", async () => {
    generateHouseholdSummary.mockResolvedValue(REPLY);
    const el = mount();
    q(el, '[data-id="generate"]').click();
    await flush();

    const toggle = q(el, '[data-id="toggle"]');
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    toggle.click();
    await flush();

    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(q(el, ".c360-ai__region").hidden).toBe(true);
    // Actions step aside; the headline and health stay readable in one line.
    expect(q(el, '[data-id="regenerate"]')).toBeNull();
    const peek = q(el, '[data-id="peek"]').textContent;
    expect(peek).toContain("At risk");
    expect(peek).toContain("overdue for a review");

    // A fresh mount (another visit) starts collapsed.
    document.body.removeChild(el);
    const again = mount("001B");
    await flush();
    expect(q(again, '[data-id="toggle"]').getAttribute("aria-expanded")).toBe(
      "false"
    );
    expect(q(again, '[data-id="peek"]').textContent).toContain(
      "AI briefing on this household"
    );
  });

  it("starts collapsed, yet Generate is one click away", async () => {
    generateHouseholdSummary.mockResolvedValue(REPLY);
    const el = mount();
    await flush();
    expect(q(el, '[data-id="toggle"]').getAttribute("aria-expanded")).toBe(
      "false"
    );
    q(el, '[data-id="generate"]').click();
    await flush();
    // Asking for a briefing opens the card to show it.
    expect(q(el, '[data-id="toggle"]').getAttribute("aria-expanded")).toBe(
      "true"
    );
    expect(q(el, '[data-id="headline"]')).not.toBeNull();
  });

  it("opens by default only for someone who chose to keep it open", async () => {
    window.localStorage.setItem("c360.aiBriefing.collapsed", "0");
    const el = mount();
    await flush();
    expect(q(el, '[data-id="toggle"]').getAttribute("aria-expanded")).toBe(
      "true"
    );
  });

  it("keeps generating while collapsed and shows the result on expand", async () => {
    let resolve;
    generateHouseholdSummary.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const el = mount();
    q(el, '[data-id="generate"]').click();
    q(el, '[data-id="toggle"]').click();
    await flush();
    expect(q(el, '[data-id="peek"]').textContent).toContain("Writing");

    resolve(REPLY);
    await flush();
    expect(q(el, '[data-id="peek"]').textContent).toContain(
      "overdue for a review"
    );

    q(el, '[data-id="toggle"]').click();
    await flush();
    expect(q(el, ".c360-ai__region").hidden).toBe(false);
    expect(q(el, '[data-id="headline"]')).not.toBeNull();
  });

  it("calls nothing until the advisor asks", () => {
    const el = mount();
    expect(generateHouseholdSummary).not.toHaveBeenCalled();
    expect(q(el, '[data-id="generate"]')).not.toBeNull();
  });

  it("shows progress, then renders the briefing", async () => {
    let resolve;
    generateHouseholdSummary.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const el = mount();
    q(el, '[data-id="generate"]').click();
    await flush();

    expect(generateHouseholdSummary).toHaveBeenCalledWith({
      householdId: "001A"
    });
    expect(q(el, "section").getAttribute("aria-busy")).toBe("true");
    expect(el.shadowRoot.querySelectorAll(".c360-ai-step")).toHaveLength(4);

    resolve(REPLY);
    await flush();

    expect(q(el, '[data-id="headline"]').textContent).toContain(
      "overdue for a review"
    );
    expect(q(el, '[data-id="health"]').textContent).toBe("At risk");
    const sections = [...el.shadowRoot.querySelectorAll("[data-section]")].map(
      (n) => n.dataset.section
    );
    // Empty sections are left out rather than shown blank.
    expect(sections).toEqual(["snapshot", "watchouts", "nextSteps"]);
    expect(q(el, '[data-id="regenerate"]')).not.toBeNull();
  });

  it("shows the error with a retry when nothing was generated", async () => {
    generateHouseholdSummary.mockRejectedValue({
      body: { message: "Model unavailable" }
    });
    const el = mount();
    q(el, '[data-id="generate"]').click();
    await flush();

    expect(q(el, '[role="alert"]').textContent).toContain("Model unavailable");
    expect(q(el, '[data-id="retry"]')).not.toBeNull();
  });

  it("keeps a briefing per household for the session", async () => {
    generateHouseholdSummary.mockResolvedValue(REPLY);
    const el = mount("001A");
    q(el, '[data-id="generate"]').click();
    await flush();
    expect(q(el, '[data-id="headline"]')).not.toBeNull();

    el.householdId = "001B";
    await flush();
    expect(q(el, '[data-id="headline"]')).toBeNull();
    expect(q(el, '[data-id="generate"]')).not.toBeNull();

    el.householdId = "001A";
    await flush();
    expect(q(el, '[data-id="headline"]')).not.toBeNull();
    expect(generateHouseholdSummary).toHaveBeenCalledTimes(1);
  });

  it("ignores a reply that lands after the household changed", async () => {
    let resolve;
    generateHouseholdSummary.mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const el = mount("001A");
    q(el, '[data-id="generate"]').click();
    await flush();

    el.householdId = "001B";
    await flush();
    resolve(REPLY);
    await flush();

    // Household A's briefing must never appear under household B.
    expect(q(el, '[data-id="headline"]')).toBeNull();
    expect(q(el, '[data-id="generate"]')).not.toBeNull();
  });

  it("renders a non-JSON reply as plain text", async () => {
    generateHouseholdSummary.mockResolvedValue("Line one.\nLine two.");
    const el = mount();
    q(el, '[data-id="generate"]').click();
    await flush();

    const paras = el.shadowRoot.querySelectorAll(".c360-ai__plain");
    expect([...paras].map((p) => p.textContent)).toEqual([
      "Line one.",
      "Line two."
    ]);
  });

  it("puts a button on a next step that names an action, and raises it", async () => {
    generateHouseholdSummary.mockResolvedValue(
      JSON.stringify({
        headline: "x",
        nextSteps: [
          { text: "Send the proposal to Kari.", action: "task" },
          { text: "Reflect on the relationship.", action: "none" }
        ]
      })
    );
    const el = mount("001S");
    q(el, '[data-id="generate"]').click();
    await flush();
    const buttons = el.shadowRoot.querySelectorAll(".c360-ai-item__go");
    expect(buttons).toHaveLength(1);
    expect(buttons[0].label).toBe("New task");
    const handler = jest.fn();
    el.addEventListener("stepaction", handler);
    buttons[0].click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      action: "task",
      text: "Send the proposal to Kari."
    });
  });

  it("prepare() opens the card and generates only when there is no briefing", async () => {
    generateHouseholdSummary.mockResolvedValue(REPLY);
    const el = mount("001P");
    el.prepare();
    await flush();
    expect(generateHouseholdSummary).toHaveBeenCalledTimes(1);
    expect(q(el, '[data-id="headline"]')).not.toBeNull();
    el.prepare();
    await flush();
    expect(generateHouseholdSummary).toHaveBeenCalledTimes(1);
  });
});
