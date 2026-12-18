import { createElement } from "lwc";
import CockpitRecordDetail from "c/cockpitRecordDetail";
import getSectionRows from "@salesforce/apex/AdvisorCockpitService.getSectionRows";

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getSectionRows",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const section = (over = {}) => ({
  key: "members",
  title: "Members",
  kind: "list",
  emptyText: "No members linked to this household",
  footnote: null,
  total: 1,
  columns: ["Member", "Role"],
  rows: [
    {
      id: "003a",
      url: "/001b",
      title: "Kari Hansen",
      subtitle: "kari@example.com",
      chipLabel: "Main Member",
      chipVariant: "stage",
      cells: [{ label: "Age", kind: "number", value: 54 }]
    }
  ],
  ...over
});

const detail = (over = {}) => ({
  recordType: "household",
  id: "001a",
  url: "/001a",
  name: "Hansen Household",
  subtitle: "Jonas Abraham",
  statusVariant: "overdue",
  stats: [
    {
      label: "Total assets",
      kind: "money",
      value: 102016000,
      help: "FF rollup"
    },
    { label: "Open opportunities", kind: "number", value: 2, help: null },
    {
      label: "Days since contact",
      kind: "number",
      value: 342,
      help: "Email: Inbetalningsuppgifter"
    }
  ],
  chips: [{ label: "Customer", variant: "stage" }],
  sections: [section()],
  nudge: null,
  stages: null,
  ...over
});

const mount = (props = {}) => {
  const el = createElement("c-cockpit-record-detail", {
    is: CockpitRecordDetail
  });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-record-detail", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("offers a household's own workspace, and only for a household", async () => {
    const el = mount({ detail: detail(), requested: true });
    const open = jest.fn();
    el.addEventListener("householdopen", open);
    await flush();
    const btn = Array.from(
      el.shadowRoot.querySelectorAll("lightning-button")
    ).find((b) => b.label === "Open household");
    expect(btn).toBeDefined();
    btn.click();
    expect(open.mock.calls[0][0].detail).toEqual({ id: "001a" });

    el.detail = detail({ recordType: "person", id: "001p" });
    await flush();
    expect(
      Array.from(el.shadowRoot.querySelectorAll("lightning-button")).some(
        (b) => b.label === "Open household"
      )
    ).toBe(false);
  });

  it("shows a spinner and no header while loading", async () => {
    const el = mount({ loading: true });
    await flush();
    expect(q(el, "c-cockpit-skeleton")).not.toBeNull();
    expect(q(el, ".c360-detail__name")).toBeNull();
  });

  it("does not show one record's deep-dived rows under the next", async () => {
    const assets = (over = {}) => ({
      key: "assets",
      title: "Assets",
      kind: "list",
      emptyText: "No assets",
      footnote: null,
      total: 6,
      columns: [],
      rows: [{ id: "r1", title: "Summary row", cells: [] }],
      ...over
    });
    const sixRows = Array.from({ length: 6 }, (_, i) => ({
      id: `a${i}`,
      title: `Alpha asset ${i}`,
      cells: []
    }));
    getSectionRows.mockImplementation(() =>
      Promise.resolve({ key: "assets", rows: sixRows })
    );

    const el = mount({ detail: detail({ id: "A", sections: [assets()] }) });
    await flush();
    // Deep dive on record A pulls the full set behind the "assets" panel.
    expect(q(el, ".c360-panel__more").dataset.key).toBe("assets");
    q(el, ".c360-panel__more").click();
    expect(getSectionRows).toHaveBeenCalled();
    await flush();
    await flush();
    expect(el.shadowRoot.textContent).toContain("Alpha asset 0");

    // Switch to record B, which has its own small assets section.
    el.detail = detail({
      id: "B",
      sections: [
        assets({
          total: 1,
          rows: [{ id: "b1", title: "Beta only", cells: [] }]
        })
      ]
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Beta only");
    expect(el.shadowRoot.textContent).not.toContain("Alpha asset");
  });

  it("invites a selection before anything has been requested", async () => {
    const el = mount({ requested: false });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Select a record");
  });

  it("says a requested record is gone rather than showing an empty shell", async () => {
    // A remembered record can be deleted between sessions; that is a UI state, not an error.
    const el = mount({ requested: true, detail: undefined });
    await flush();
    expect(el.shadowRoot.textContent).toContain("no longer available");
  });

  it("renders the header, status and chips", async () => {
    const el = mount({ detail: detail() });
    await flush();
    expect(q(el, ".c360-detail__name").textContent).toBe("Hansen Household");
    expect(el.shadowRoot.textContent).toContain("Jonas Abraham");
    expect(el.shadowRoot.textContent).toContain("Customer");
  });

  it("takes the selected record's type colour and names it by its icon alone", async () => {
    const el = mount({ detail: detail({ recordType: "mandate" }) });
    await flush();
    expect(q(el, ".c360-detail").className).toContain("c360-tone_mandate");
    // The header icon names the type, so no badge repeats it.
    expect(q(el, ".c360-detail__icon").alternativeText).toBe("Opportunity");
    expect(q(el, "c-cockpit-type-badge")).toBeNull();
    // A single record's header says whose relation it is.
    el.relationPrefix = "Annika";
    await flush();
    expect(q(el, "c-cockpit-relation-badge").prefix).toBe("Annika");

    el.detail = detail({ recordType: "person" });
    await flush();
    expect(q(el, ".c360-detail").className).toContain("c360-tone_person");
  });

  it("formats money and numbers client-side from the raw values", async () => {
    const el = mount({ detail: detail() });
    await flush();
    const values = qa(el, ".c360-stat__value").map((v) => v.textContent);
    expect(values[0]).not.toContain("102016000");
    expect(values[0]).toMatch(/102/);
    expect(values[1]).toBe("2");
  });

  it("renders an em dash for a missing stat rather than a blank", async () => {
    const el = mount({
      detail: detail({
        stats: [{ label: "Amount", kind: "money", value: null, help: null }]
      })
    });
    await flush();
    expect(q(el, ".c360-stat__value").textContent).toBe("—");
  });

  it("renders section rows with their chip and cells", async () => {
    const el = mount({ detail: detail() });
    await flush();
    expect(qa(el, ".c360-row")).toHaveLength(1);
    expect(el.shadowRoot.textContent).toContain("Kari Hansen");
    expect(el.shadowRoot.textContent).toContain("Main Member");
    expect(el.shadowRoot.textContent).toContain("54");
  });

  it("collapses empty sections into one line instead of a panel each", async () => {
    // Three of five sections are empty on a typical household; rendering each as a full
    // panel means most of the screen is taken up by absence.
    const el = mount({
      detail: detail({ sections: [section({ rows: [], total: 0 })] })
    });
    await flush();
    expect(el.shadowRoot.querySelector(".c360-panel")).toBeNull();
    expect(el.shadowRoot.textContent).toContain("Nothing recorded: members");
  });

  it("still renders the sections that do have content", async () => {
    const el = mount({
      detail: detail({
        sections: [
          section(),
          section({
            title: "Open opportunities",
            key: "mandates",
            rows: [],
            total: 0
          })
        ]
      })
    });
    await flush();
    expect(el.shadowRoot.querySelectorAll(".c360-panel")).toHaveLength(1);
    expect(el.shadowRoot.textContent).toContain(
      "Nothing recorded: open opportunities"
    );
  });

  it("carries the reason it came up, so the context survives the click", async () => {
    const el = mount({
      detail: detail(),
      reason: "Opportunities — 234 d past close"
    });
    await flush();
    expect(el.shadowRoot.querySelector(".c360-reason").textContent).toContain(
      "234 d past close"
    );
  });

  it("summarises the record in one line above the numbers", async () => {
    const el = mount({ detail: detail() });
    await flush();
    const line = el.shadowRoot.querySelector(".c360-summary").textContent;
    expect(line).toContain("Last contact");
    expect(line).toContain("no open opportunities");
  });

  it("shows a section footnote when one is supplied", async () => {
    const el = mount({
      detail: detail({
        sections: [section({ footnote: "Includes archived activity." })]
      })
    });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Includes archived activity");
  });

  it("renders the stage funnel and marks the current step", async () => {
    const el = mount({
      detail: detail({
        recordType: "mandate",
        stages: [
          { label: "First Meeting Booked", done: true, current: false },
          { label: "Present Proposal", done: false, current: true }
        ]
      })
    });
    await flush();
    const steps = qa(el, ".c360-step");
    expect(steps).toHaveLength(2);
    expect(steps[0].className).toContain("c360-step_done");
    expect(steps[1].className).toContain("c360-step_current");
    expect(steps[1].getAttribute("aria-current")).toBe("true");
  });

  it("shows the AI nudge only when the org actually supplied one", async () => {
    const without = mount({ detail: detail({ recordType: "prospect" }) });
    await flush();
    expect(q(without, ".c360-nudge")).toBeNull();
    document.body.removeChild(without);

    const withNudge = mount({
      detail: detail({
        recordType: "prospect",
        nudge: { rating: "Good", body: "Liquidity event in 30 days." }
      })
    });
    await flush();
    expect(q(withNudge, ".c360-nudge").textContent).toContain(
      "Liquidity event"
    );
  });

  it("shows a readable status label, never the raw style token", async () => {
    const el = mount({ detail: detail({ statusVariant: "never" }) });
    await flush();
    const chips = qa(el, ".c360-detail__chips .c360-chip").map((c) =>
      c.textContent.trim()
    );
    expect(chips).toContain("Never contacted");
    expect(chips).not.toContain("never");
  });

  it("renders the status chip as an SLDS badge in its own colour", async () => {
    const el = mount({ detail: detail({ statusVariant: "never" }) });
    await flush();
    const chip = q(el, ".c360-detail__chips .c360-chip");
    expect(chip.classList).toContain("slds-badge");
    expect(chip.classList).toContain("c360-chip_never");
  });

  it("shows the record's standard object icon, named for assistive technology", async () => {
    const el = mount({ detail: detail() });
    await flush();
    const icon = q(el, ".c360-detail__icon");
    expect(icon.iconName).toBe("standard:household");
    expect(icon.alternativeText).toBe("Household");
  });

  it("shows owner or team beside the record when My team is on", async () => {
    const el = mount({
      detail: detail(),
      relation: "team",
      relationLabel: "Team · Advisor"
    });
    await flush();
    const badge = q(el, "c-cockpit-relation-badge");
    expect(badge.relation).toBe("team");
    expect(badge.label).toBe("Team · Advisor");
  });

  it("renders the error state instead of the record", async () => {
    const el = mount({ error: "Boom" });
    await flush();
    expect(q(el, '[role="alert"]').textContent).toContain("Boom");
    expect(q(el, ".c360-detail__name")).toBeNull();
  });
});
