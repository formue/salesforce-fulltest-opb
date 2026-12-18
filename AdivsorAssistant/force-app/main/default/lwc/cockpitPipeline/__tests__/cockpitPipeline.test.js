import { createElement } from "lwc";
import CockpitPipeline from "c/cockpitPipeline";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const card = (over = {}) => ({
  id: "006A",
  url: "/lightning/r/Opportunity/006A/view",
  name: "Dale - Proposal",
  accountName: "Arvid Dale",
  accountUrl: "/lightning/r/Account/001A/view",
  stage: "Present Proposal",
  amount: 8000000,
  daysToClose: -42,
  probability: 60,
  daysInStage: 120,
  ...over
});

// Apex sends the columns already in the org's stage order; the component must keep it.
const pipeline = (over = {}) => ({
  total: 3,
  shown: 3,
  totalAmount: 11000000,
  limitSize: 500,
  stages: [
    {
      key: "First Meeting/Whiteboard",
      label: "First Meeting/Whiteboard",
      sortOrder: 1,
      count: 2,
      amount: 3000000,
      cards: [
        card({
          id: "006B",
          name: "Berg - Intro",
          stage: "First Meeting/Whiteboard",
          amount: 2000000,
          daysToClose: 12
        }),
        card({
          id: "006C",
          name: "Lund - Intro",
          stage: "First Meeting/Whiteboard",
          amount: 1000000,
          probability: null,
          daysInStage: 0
        })
      ]
    },
    {
      key: "Present Proposal",
      label: "Present Proposal",
      sortOrder: 3,
      count: 1,
      amount: 8000000,
      cards: [card({ relation: "team", relationLabel: "Team · Advisor" })]
    }
  ],
  ...over
});

const mount = (props = {}) => {
  const el = createElement("c-cockpit-pipeline", { is: CockpitPipeline });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-pipeline", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders one column per stage, in the order Apex sends", async () => {
    const el = mount({ pipeline: pipeline() });
    await flush();
    expect(
      qa(el, ".c360-pl-col__title").map((t) => t.textContent.trim())
    ).toEqual(["First Meeting/Whiteboard", "Present Proposal"]);
  });

  it("gives each column its count and total amount", async () => {
    const el = mount({ pipeline: pipeline() });
    await flush();
    expect(qa(el, ".c360-pl-col__count").map((c) => c.textContent)).toEqual([
      "2",
      "1"
    ]);
    const amounts = qa(el, ".c360-pl-col__amount").map((a) => a.textContent);
    expect(amounts[0]).toMatch(/3/);
    expect(amounts[1]).toMatch(/8/);
    expect(q(el, ".c360-pl__count").textContent).toBe("3");
    expect(q(el, ".c360-pl__sub").textContent).toContain("2 stages");
  });

  it("is in the opportunity colour, like opportunities in every tab", async () => {
    const el = mount({ pipeline: pipeline() });
    await flush();
    expect(q(el, ".c360-pl").className).toContain("c360-tone_mandate");
  });

  it("shows close status, probability and days in stage on each card", async () => {
    const el = mount({ pipeline: pipeline() });
    await flush();
    const cards = qa(el, ".c360-pl-card");
    expect(cards[0].textContent).toContain("Closes in 12 days");
    expect(cards[2].textContent).toContain("42 days overdue");
    expect(cards[2].textContent).toContain("60%");
    expect(cards[2].textContent).toContain("120 d in stage");
    expect(qa(el, "c-cockpit-relation-badge")[2].label).toBe("Team · Advisor");
  });

  it("leaves a missing probability out rather than drawing an empty bar", async () => {
    const el = mount({ pipeline: pipeline() });
    await flush();
    const second = qa(el, ".c360-pl-card")[1];
    expect(second.querySelector(".c360-stage__meter")).toBeNull();
    expect(second.textContent).toContain("Entered today");
  });

  it("says when the board is capped", async () => {
    const el = mount({ pipeline: pipeline({ total: 812, shown: 500 }) });
    await flush();
    expect(q(el, ".c360-pl__capped").textContent).toBe(
      "Showing the 500 largest of 812 open opportunities"
    );
  });

  it("does not show a cap note when everything is loaded", async () => {
    const el = mount({ pipeline: pipeline() });
    await flush();
    expect(q(el, ".c360-pl__capped")).toBeNull();
  });

  it("selects a card into the side panel on a plain click", async () => {
    const el = mount({ pipeline: pipeline() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();
    qa(el, ".c360-pl-card")[2].click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      type: "mandate",
      id: "006A",
      reason: "Present Proposal"
    });
  });

  it("leaves a modified click to the browser, for a new tab", async () => {
    const el = mount({ pipeline: pipeline() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();
    qa(el, ".c360-pl-card")[0].dispatchEvent(
      new MouseEvent("click", { bubbles: true, ctrlKey: true })
    );
    expect(handler).not.toHaveBeenCalled();
  });

  it("marks the selected card and offers row actions on every card", async () => {
    const el = mount({ pipeline: pipeline(), selectedId: "006A" });
    await flush();
    const rows = qa(el, ".c360-pl-row");
    expect(rows[2].className).toContain("c360-pl-row_selected");
    expect(rows[2].querySelector("a").getAttribute("aria-current")).toBe(
      "true"
    );
    expect(qa(el, "c-cockpit-row-actions").map((a) => a.recordId)).toEqual([
      "006B",
      "006C",
      "006A"
    ]);
  });

  it("shows an empty state with no open opportunities", async () => {
    const el = mount({
      pipeline: pipeline({ total: 0, shown: 0, stages: [] })
    });
    await flush();
    expect(q(el, ".c360-pl__empty").heading).toBe(
      "No open opportunities in this scope"
    );
  });

  it("keeps the old columns during a refresh rather than a spinner", async () => {
    const el = mount({ pipeline: pipeline(), loading: true });
    await flush();
    expect(q(el, "c-cockpit-skeleton")).toBeNull();
    expect(qa(el, ".c360-pl-col")).toHaveLength(2);
  });

  it("shows the error state", async () => {
    const el = mount({ error: "Failed to load the pipeline" });
    await flush();
    expect(q(el, "[role=alert]").textContent).toBe(
      "Failed to load the pipeline"
    );
  });

  it("shows the weighted amount beside each stage total and in the summary", async () => {
    const p = pipeline({ weightedAmount: 5300000 });
    p.stages[0].weightedAmount = 500000;
    p.stages[1].weightedAmount = 4800000;
    const el = mount({ pipeline: p });
    await flush();
    const weighted = qa(el, ".c360-pl-col__weighted").map((w) =>
      w.textContent.trim()
    );
    expect(weighted).toHaveLength(2);
    weighted.forEach((w) => expect(w).toMatch(/^· weighted /));
    expect(q(el, ".c360-pl__sub").textContent).toMatch(/weighted/);
  });
});
