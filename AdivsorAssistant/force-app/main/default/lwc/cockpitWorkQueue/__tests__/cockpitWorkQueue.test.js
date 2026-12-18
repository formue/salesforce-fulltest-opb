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
      title: "Opportunities",
      subtitle: "Opportunities past their close date",
      recordType: "mandate",
      count: 1,
      items: [item()]
    },
    {
      title: "Customers you have never spoken to",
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
    window.localStorage.clear();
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
      "Opportunities",
      "Customers you have never spoken to"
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

  it("narrows to one group from the dropdown", async () => {
    const el = mount({ queue: queue() });
    const handler = jest.fn();
    el.addEventListener("groupfilter", handler);
    await flush();
    const box = q(el, ".c360-queue__group");
    expect(box.options.map((o) => o.value)).toEqual([
      "",
      "Opportunities",
      "Customers you have never spoken to"
    ]);
    box.dispatchEvent(
      new CustomEvent("change", { detail: { value: "Opportunities" } })
    );
    expect(handler.mock.calls[0][0].detail.group).toBe("Opportunities");
  });

  it("shows each item with its object icon, and owner or team in My team", async () => {
    const data = queue();
    data.groups[0].items[0].relation = "team";
    data.groups[0].items[0].relationLabel = "Team · Advisor";
    const el = mount({ queue: data });
    await flush();
    expect(q(el, ".c360-qitem lightning-icon").iconName).toMatch(/^standard:/);
    expect(q(el, "c-cockpit-relation-badge").label).toBe("Team · Advisor");
    expect(q(el, ".c360-queue__split").textContent).toBe("1 on a team");
  });

  it("renders only the active group when one is chosen", async () => {
    const el = mount({ queue: queue(), activeGroup: "Opportunities" });
    await flush();
    expect(qa(el, ".c360-qgroup")).toHaveLength(1);
  });

  it("colours each group by its record type, not by its position", async () => {
    // Opportunities are green and households blue here, as in every other tab. The
    // second group has no recordType of its own, so it falls back to its items' type.
    const el = mount({ queue: queue() });
    await flush();
    expect(qa(el, ".c360-qgroup").map((g) => g.className)).toEqual([
      "c360-qgroup c360-tone_mandate",
      "c360-qgroup c360-tone_household"
    ]);

    el.activeGroup = "Customers you have never spoken to";
    await flush();
    expect(q(el, ".c360-qgroup").className).toContain("c360-tone_household");
  });

  it("shows each item's Salesforce object name as a type badge", async () => {
    const el = mount({ queue: queue() });
    await flush();
    expect(qa(el, "c-cockpit-type-badge").map((b) => b.type)).toEqual([
      "mandate",
      "household"
    ]);
    // The type moved into the badge, so the grey line carries only the detail.
    expect(q(el, ".c360-qitem__detail").textContent).toBe(
      "Stuck in First Meeting/Whiteboard for 368 days"
    );
  });

  it("offers Log call and New task on records, but not on tasks", async () => {
    const tasks = {
      title: "Tasks past their due date",
      subtitle: "Open tasks whose due date has passed",
      recordType: "task",
      count: 1,
      items: [item({ id: "00Ta", recordType: "task", title: "Call back" })]
    };
    const base = queue();
    const el = mount({ queue: { ...base, groups: [...base.groups, tasks] } });
    await flush();
    const actions = qa(el, "c-cockpit-row-actions");
    expect(actions.map((a) => a.recordId)).toEqual(["006a", "001a"]);
    expect(actions[0].recordType).toBe("mandate");
    expect(actions[0].label).toBe("Peter Eric Benson");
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
      reason: "Customers you have never spoken to — Never contacted"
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
    const done = q(el, "c-cockpit-empty-state");
    expect(done.heading).toBe("Nothing needs you this week");
    expect(done.illustration).toBe("done");
  });

  it("shows the error state instead of groups", async () => {
    const el = mount({ error: "Boom" });
    await flush();
    expect(q(el, '[role="alert"]').textContent).toContain("Boom");
    expect(q(el, ".c360-qgroup")).toBeNull();
  });
  describe("birthdays", () => {
    const birthdays = (over = {}) => ({
      days: 28,
      placeholderCount: 0,
      rows: [
        {
          id: "001P1",
          name: "Kari Dale",
          inDays: 5,
          turningAge: 60,
          roundAge: true,
          nextBirthday: "2026-12-19",
          householdName: "Dale Household",
          relation: "team",
          relationLabel: "Team · Advisor"
        },
        {
          id: "001P2",
          name: "Ola Berg",
          inDays: 12,
          turningAge: 47,
          roundAge: false,
          nextBirthday: "2026-12-26",
          relation: "owner",
          relationLabel: "Owner"
        }
      ],
      ...over
    });

    it("lists the next four weeks' birthdays, soonest first, marked owned or team", async () => {
      const el = mount({ queue: queue(), birthdays: birthdays() });
      await flush();
      const card = q(el, ".c360-bdays");
      expect(card).not.toBeNull();
      const items = Array.from(card.querySelectorAll(".c360-qitem"));
      expect(items).toHaveLength(2);
      expect(items[0].textContent).toContain("Kari Dale");
      expect(items[0].textContent).toContain("Turns 60");
      expect(items[0].textContent).toContain("in 5 days");
      expect(items[0].textContent).toContain("Dale Household");
      expect(items[0].querySelector("c-cockpit-relation-badge").label).toBe(
        "Team · Advisor"
      );
      // A round birthday stands out.
      expect(items[0].querySelector(".c360-bday_round")).not.toBeNull();
      expect(items[1].querySelector(".c360-bday_round")).toBeNull();
    });

    it("selects a birthday into the panel with the reason", async () => {
      const el = mount({ queue: queue(), birthdays: birthdays() });
      const handler = jest.fn();
      el.addEventListener("recordselect", handler);
      await flush();
      q(el, '.c360-bdays button[data-id="001P1"]').click();
      expect(handler.mock.calls[0][0].detail).toMatchObject({
        id: "001P1",
        type: "person"
      });
      expect(handler.mock.calls[0][0].detail.reason).toContain("Birthday");
    });

    it("says how many 1 January placeholders were left out", async () => {
      const el = mount({
        queue: queue(),
        birthdays: birthdays({ rows: [], placeholderCount: 187 })
      });
      await flush();
      expect(q(el, ".c360-bdays__none")).not.toBeNull();
      expect(q(el, ".c360-bdays__note").textContent).toContain("187");
    });

    it("is one of the dropdown's choices, and shows on its own when picked", async () => {
      const el = mount({ queue: queue(), birthdays: birthdays() });
      await flush();
      const box = q(el, "lightning-combobox.c360-queue__group");
      const option = box.options.find((o) => o.value === "__birthdays");
      expect(option.label).toBe("Birthdays — next 4 weeks (2)");
      el.activeGroup = "__birthdays";
      await flush();
      expect(qa(el, ".c360-qgroup:not(.c360-bdays)")).toHaveLength(0);
      expect(q(el, ".c360-bdays")).not.toBeNull();
      // Another group on its own hides the birthday card.
      el.activeGroup = "Opportunities";
      await flush();
      expect(q(el, ".c360-bdays")).toBeNull();
    });

    it("opens a folded birthday card when it is picked in the dropdown", async () => {
      window.localStorage.setItem(
        "c360.queue.collapsed",
        JSON.stringify({ birthdays: true })
      );
      const el = mount({ queue: queue(), birthdays: birthdays() });
      const handler = jest.fn();
      el.addEventListener("groupfilter", handler);
      await flush();
      q(el, "lightning-combobox.c360-queue__group").dispatchEvent(
        new CustomEvent("change", { detail: { value: "__birthdays" } })
      );
      await flush();
      expect(handler.mock.calls[0][0].detail.group).toBe("__birthdays");
      expect(
        q(el, '.c360-bdays button[data-key="birthdays"]').getAttribute(
          "aria-expanded"
        )
      ).toBe("true");
    });

    it("shows no birthday card before birthdays have loaded", async () => {
      const el = mount({ queue: queue() });
      await flush();
      expect(q(el, ".c360-bdays")).toBeNull();
    });
    it("sits inside the panel's inset, like the group cards above it", async () => {
      const el = mount({ queue: queue(), birthdays: birthdays() });
      await flush();
      const card = q(el, ".c360-bdays");
      expect(card.parentElement.classList).toContain("c360-queue__extra");
      // Built like a group card: same header classes, rows as c360-qrow > c360-qitem.
      expect(card.classList).toContain("c360-qgroup");
      expect(card.querySelector(".c360-qgroup__title")).not.toBeNull();
      const row = card.querySelector("li.c360-qrow");
      expect(row.firstElementChild.classList).toContain("c360-qitem");
    });

    it("folds away and stays folded next time", async () => {
      const el = mount({ queue: queue(), birthdays: birthdays() });
      await flush();
      const toggle = () => q(el, '.c360-bdays button[data-key="birthdays"]');
      expect(toggle().getAttribute("aria-expanded")).toBe("true");
      toggle().click();
      await flush();
      expect(toggle().getAttribute("aria-expanded")).toBe("false");
      expect(q(el, ".c360-bdays .c360-qrow")).toBeNull();
      document.body.removeChild(el);
      const again = mount({ queue: queue(), birthdays: birthdays() });
      await flush();
      expect(q(again, ".c360-bdays .c360-qrow")).toBeNull();
    });
  });

  it("calls the opportunities group Opportunities", async () => {
    const el = mount({ queue: queue() });
    await flush();
    const titles = qa(el, ".c360-qgroup__title").map((t) =>
      t.textContent.trim()
    );
    expect(titles[0]).toBe("Opportunities");
  });

  it("folds a group to its header, keeping its count, and remembers it", async () => {
    const el = mount({ queue: queue() });
    await flush();
    const toggle = q(el, 'button.c360-fold[data-key="Opportunities"]');
    toggle.click();
    await flush();
    const group = q(el, ".c360-qgroup");
    expect(group.classList).toContain("c360-qgroup_closed");
    expect(group.querySelector(".c360-qrow")).toBeNull();
    expect(group.querySelector(".slds-badge_inverse").textContent).toBe("1");
    // The other group stays open.
    expect(qa(el, ".c360-qrow")).toHaveLength(1);
    expect(
      JSON.parse(window.localStorage.getItem("c360.queue.collapsed"))
    ).toEqual({ Opportunities: true });
    q(el, 'button.c360-fold[data-key="Opportunities"]').click();
    await flush();
    expect(qa(el, ".c360-qrow")).toHaveLength(2);
  });
  describe("columns layout", () => {
    const bdays = {
      days: 28,
      placeholderCount: 0,
      rows: [
        {
          id: "001P1",
          name: "Kari Dale",
          inDays: 5,
          turningAge: 60,
          roundAge: true,
          nextBirthday: "2026-12-19",
          relation: "owner",
          relationLabel: "Owner"
        }
      ]
    };
    const titles = (el) =>
      qa(el, ".c360-qcol__title").map((t) => t.textContent.trim());
    const buttons = (el) => qa(el, "button.c360-qcols__btn");

    it("draws one column per kind of work, then Birthdays", async () => {
      const el = mount({ queue: queue(), birthdays: bdays, layout: "columns" });
      await flush();
      expect(titles(el)).toEqual([
        "Opportunities",
        "Customers you have never spoken to",
        "Birthdays — next 4 weeks"
      ]);
      // No stacked cards and no dropdown in this layout.
      expect(q(el, ".c360-qgroup")).toBeNull();
      expect(q(el, "lightning-combobox.c360-queue__group")).toBeNull();
      expect(q(el, ".c360-qcols").style.gridTemplateColumns).toContain(
        "repeat(3"
      );
      // Each column in its record type's colour.
      expect(qa(el, ".c360-qcol").map((c) => c.className)).toEqual([
        expect.stringContaining("c360-tone_mandate"),
        expect.stringContaining("c360-tone_household"),
        expect.stringContaining("c360-tone_person")
      ]);
    });

    it("hides and shows a column with its button, and remembers it", async () => {
      const el = mount({ queue: queue(), birthdays: bdays, layout: "columns" });
      await flush();
      const opps = buttons(el)[0];
      expect(opps.textContent).toContain("Opportunities (1)");
      expect(opps.getAttribute("aria-pressed")).toBe("true");
      opps.click();
      await flush();
      expect(titles(el)).not.toContain("Opportunities");
      expect(buttons(el)[0].getAttribute("aria-pressed")).toBe("false");
      expect(
        JSON.parse(window.localStorage.getItem("advisorCockpit360.queueHidden"))
      ).toEqual(["Opportunities"]);
      document.body.removeChild(el);
      const again = mount({
        queue: queue(),
        birthdays: bdays,
        layout: "columns"
      });
      await flush();
      expect(titles(again)).not.toContain("Opportunities");
    });

    it("greys out an empty column's button and drops the column", async () => {
      const el = mount({
        queue: queue(),
        birthdays: { ...bdays, rows: [] },
        layout: "columns"
      });
      await flush();
      const birthdays = buttons(el)[2];
      expect(birthdays.textContent).toContain("Birthdays (0)");
      expect(birthdays.disabled).toBe(true);
      expect(titles(el)).not.toContain("Birthdays — next 4 weeks");
    });

    it("never lets the last column showing be switched off", async () => {
      const el = mount({
        queue: { ...queue(), groups: [queue().groups[0]] },
        layout: "columns"
      });
      await flush();
      expect(buttons(el)[0].disabled).toBe(true);
      expect(titles(el)).toEqual(["Opportunities"]);
    });

    it("asks the container to switch layout", async () => {
      const el = mount({ queue: queue(), layout: "columns" });
      const handler = jest.fn();
      el.addEventListener("layoutchange", handler);
      await flush();
      const [columns, list] = qa(el, "button.c360-qlayout__btn");
      expect(columns.getAttribute("aria-pressed")).toBe("true");
      list.click();
      expect(handler.mock.calls[0][0].detail.layout).toBe("list");
      // The list is today's stacked layout.
      el.layout = "list";
      await flush();
      expect(qa(el, ".c360-qgroup")).toHaveLength(2);
      expect(q(el, ".c360-qcol")).toBeNull();
    });

    it("selects from a column, and opens the record beside that column alone", async () => {
      const el = mount({ queue: queue(), layout: "columns" });
      const select = jest.fn();
      const back = jest.fn();
      el.addEventListener("recordselect", select);
      el.addEventListener("back", back);
      await flush();
      qa(el, ".c360-qcol .c360-qitem__select")[1].click();
      expect(select.mock.calls[0][0].detail.id).toBe("001a");

      el.selectedId = "001a";
      await flush();
      expect(q(el, ".c360-qcols_focus")).not.toBeNull();
      expect(titles(el)).toEqual(["Customers you have never spoken to"]);
      expect(q(el, '.c360-qcols__detail slot[name="detail"]')).not.toBeNull();
      q(el, ".c360-qcols__back lightning-button").click();
      expect(back).toHaveBeenCalled();
    });

    it("lets the columns reach the bottom of the visible area", async () => {
      const el = mount({ queue: queue(), layout: "columns" });
      await flush();
      await flush();
      const expected = Math.max(window.innerHeight - 24, 352);
      qa(el, ".c360-qcol").forEach((col) => {
        expect(col.style.maxHeight).toBe(`${expected}px`);
        expect(col.classList).toContain("c360-qcol_fit");
      });
    });
  });
});
