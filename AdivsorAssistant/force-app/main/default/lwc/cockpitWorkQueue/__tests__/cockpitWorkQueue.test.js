import { createElement } from "lwc";
import CockpitWorkQueue from "c/cockpitWorkQueue";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const item = (over = {}) => ({
  id: "006a",
  recordType: "mandate",
  typeLabel: "Opportunity",
  title: "Peter Eric Benson",
  detail: "Stuck in First Meeting/Whiteboard for 368 days",
  ageLabel: "234 d past close",
  ageDays: 234,
  value: 100000000,
  ...over
});

const queue = (over = {}) => ({
  total: 2,
  doneThisWeek: 3,
  groups: [
    {
      title: "Biggest money at risk",
      subtitle: "Open mandates past their close date",
      count: 1,
      items: [item()]
    },
    {
      title: "Clients you have never spoken to",
      subtitle: "No call, meeting or email",
      count: 1,
      items: [
        item({
          id: "001a",
          recordType: "household",
          typeLabel: "Household",
          title: "Sölve Household",
          detail: "Prospect",
          ageLabel: "Never contacted",
          value: 102016000
        })
      ]
    }
  ],
  ...over
});

const mount = (props = {}) => {
  const el = createElement("c-cockpit-work-queue", { is: CockpitWorkQueue });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-work-queue", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("leads with a finite count, which is the point of the view", async () => {
    const el = mount({ queue: queue() });
    await flush();
    expect(q(el, ".c360-queue__title").textContent).toBe(
      "2 things need you this week"
    );
  });

  it("groups by why each item is here", async () => {
    const el = mount({ queue: queue() });
    await flush();
    const titles = qa(el, ".c360-qgroup__title").map((t) => t.textContent);
    expect(titles).toEqual([
      "Biggest money at risk",
      "Clients you have never spoken to"
    ]);
  });

  it("shows the stuck-in-stage detail and the money at risk", async () => {
    const el = mount({ queue: queue() });
    await flush();
    const text = el.shadowRoot.textContent;
    expect(text).toContain("Stuck in First Meeting/Whiteboard for 368 days");
    expect(text).toContain("months ago");
    expect(q(el, ".c360-qitem__age").title).toBe("234 d past close");
    expect(q(el, ".c360-qitem__value").textContent).not.toContain("100000000");
  });

  it("shows progress against what the queue asked for, not a raw count", async () => {
    // Capping the queue is what makes it finishable; progress is what makes that visible.
    const el = mount({ queue: queue() });
    await flush();
    expect(el.shadowRoot.textContent).toContain("3 of 5 dealt with");
    expect(q(el, ".c360-bar__fill").style.width).toBe("60%");
  });

  it("greets the advisor by name when it knows it", async () => {
    const el = mount({ queue: queue(), advisorName: "Rina Topallaj" });
    await flush();
    const title = q(el, ".c360-queue__title").textContent;
    expect(title).toContain("Rina");
    expect(title).toContain("2 things need you this week");
  });

  it("falls back to the plain count without a name", async () => {
    const el = mount({ queue: queue() });
    await flush();
    expect(q(el, ".c360-queue__title").textContent).toBe(
      "2 things need you this week"
    );
  });

  it("narrows to one group from the chips", async () => {
    const el = mount({ queue: queue() });
    const handler = jest.fn();
    el.addEventListener("groupfilter", handler);
    await flush();
    qa(el, ".c360-chipbtn")[1].click();
    expect(handler.mock.calls[0][0].detail.group).toBe("Biggest money at risk");
  });

  it("renders only the active group when one is chosen", async () => {
    const el = mount({ queue: queue(), activeGroup: "Biggest money at risk" });
    await flush();
    expect(qa(el, ".c360-qgroup")).toHaveLength(1);
  });

  it("gives each group card its own header tint, kept when filtered alone", async () => {
    const el = mount({ queue: queue() });
    await flush();
    expect(qa(el, ".c360-qgroup").map((g) => g.className)).toEqual([
      "c360-qgroup c360-qgroup_blue",
      "c360-qgroup c360-qgroup_green"
    ]);

    el.activeGroup = "Clients you have never spoken to";
    await flush();
    expect(q(el, ".c360-qgroup").className).toContain("c360-qgroup_green");
  });

  it("selects an item for the panel beside it", async () => {
    const el = mount({ queue: queue() });
    const handler = jest.fn();
    el.addEventListener("recordselect", handler);
    await flush();
    qa(el, ".c360-qitem__select")[1].click();
    expect(handler.mock.calls[0][0].detail).toEqual({
      id: "001a",
      type: "household",
      reason: "Clients you have never spoken to — Never contacted"
    });
  });

  it("asks to navigate from Open, rather than navigating itself", async () => {
    const el = mount({ queue: queue() });
    const nav = jest.fn();
    const select = jest.fn();
    el.addEventListener("navrequest", nav);
    el.addEventListener("recordselect", select);
    await flush();

    q(el, ".c360-qitem__open").click();
    expect(nav.mock.calls[0][0].detail.recordId).toBe("006a");
    // Opening must not also select, or the panel flickers to a record you are leaving.
    expect(select).not.toHaveBeenCalled();
  });

  it("marks the selected item", async () => {
    const el = mount({ queue: queue(), selectedId: "001a" });
    await flush();
    expect(qa(el, ".c360-qitem")[1].className).toContain("c360-qitem_selected");
  });

  it("celebrates an empty queue rather than showing a blank panel", async () => {
    const el = mount({ queue: { total: 0, doneThisWeek: 0, groups: [] } });
    await flush();
    expect(el.shadowRoot.textContent).toContain("Nothing needs you this week");
  });

  it("shows the error state instead of groups", async () => {
    const el = mount({ error: "Boom" });
    await flush();
    expect(q(el, '[role="alert"]').textContent).toContain("Boom");
    expect(q(el, ".c360-qgroup")).toBeNull();
  });
});
