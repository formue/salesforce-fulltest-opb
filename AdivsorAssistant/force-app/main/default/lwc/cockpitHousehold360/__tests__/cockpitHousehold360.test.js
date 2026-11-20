import { createElement } from "lwc";
import CockpitHousehold360 from "c/cockpitHousehold360";
import getHouseholdOverview from "@salesforce/apex/AdvisorCockpitService.getHouseholdOverview";
import { updateRecord } from "lightning/uiRecordApi";
import createTask from "@salesforce/apex/AdvisorCockpitService.createTask";
import rescheduleEvent from "@salesforce/apex/AdvisorCockpitService.rescheduleEvent";

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.createTask",
  () => ({ default: jest.fn() }),
  { virtual: true }
);
jest.mock(
  "@salesforce/apex/AdvisorCockpitService.rescheduleEvent",
  () => ({ default: jest.fn() }),
  { virtual: true }
);

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getHouseholdOverview",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

// A macrotask, so an updateRecord().then().finally() chain has fully settled.
// eslint-disable-next-line @lwc/lwc/no-async-operation
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => el.shadowRoot.querySelectorAll(sel);

const OVERVIEW = {
  id: "001A",
  name: "Arvid Dale Household",
  ownerName: "Rina Topallaj",
  location: "Bergen",
  memberNames: ["Arvid Dale", "Kari Dale"],
  aum: 12000000,
  lastContactDate: "2025-01-01",
  lastContactSubject: "Intro call with Arvid",
  daysSinceContact: 686,
  contactStatus: "critical",
  openOppCount: 1,
  openPipeline: 8000000,
  accountTotal: 2,
  accounts: {
    rows: [
      {
        id: "001P1",
        title: "Arvid Dale",
        subtitle: "Custody",
        chipLabel: "Open",
        chipVariant: "ok",
        cells: [{ label: "Balance", kind: "money", value: 1000 }]
      },
      {
        id: "001P2",
        title: "Kari Dale",
        subtitle: "IPS",
        chipLabel: "Approved",
        chipVariant: "ok",
        cells: [{ label: "Balance", kind: "money", value: 2000 }]
      }
    ]
  },
  opportunities: [
    {
      id: "006A",
      name: "Arvid Dale - Opportunity",
      stage: "Sent",
      recordTypeId: "012A",
      daysPastClose: 686
    }
  ],
  tasks: [
    {
      id: "00T1",
      subject: "Follow up on proposal draft",
      daysOverdue: 3,
      dueDate: "2026-11-15"
    },
    { id: "00T2", subject: "Annual review", daysOverdue: null }
  ],
  taskTotal: 2,
  events: [],
  timeline: [
    {
      id: "00TH",
      kind: "call",
      title: "Intro call with Arvid",
      activityDate: "2025-01-01",
      durationMinutes: 20,
      ownerName: "Rina Topallaj",
      onName: "Arvid Dale"
    },
    {
      id: "006A",
      kind: "opportunity",
      title: "Opportunity opened: Arvid Dale - Opportunity",
      activityDate: "2025-01-01"
    }
  ],
  completedStatus: "Completed",
  links: [
    { id: "001A", label: "Arvid Dale Household", kind: "household" },
    { id: "001P1", label: "Arvid Dale", kind: "person" },
    { id: "001P2", label: "Kari Dale", kind: "person" }
  ]
};

const mount = (householdId = "001A") => {
  const el = createElement("c-cockpit-household360", {
    is: CockpitHousehold360
  });
  el.householdId = householdId;
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-household360", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("reads the household it is given", async () => {
    mount("001A");
    await flush();
    expect(getHouseholdOverview.getLastConfig()).toEqual({
      householdId: "001A"
    });
  });

  it("asks the advisor to pick a household when none is given", async () => {
    const el = mount(null);
    await flush();
    expect(q(el, ".c360-h3-state__title").textContent).toBe(
      "Select a household"
    );
  });

  it("renders the record header, the four figures and the four sections", async () => {
    const el = mount();
    getHouseholdOverview.emit(OVERVIEW);
    await flush();

    expect(q(el, ".c360-h3-head__name").textContent.trim()).toBe(
      "Arvid Dale Household"
    );
    expect(q(el, ".c360-h3-head__sub").textContent.trim()).toBe(
      "Arvid Dale · Kari Dale · Owner: Rina Topallaj · Bergen"
    );
    const labels = Array.from(qa(el, ".c360-h3-stat__label")).map((n) =>
      n.textContent.trim()
    );
    expect(labels).toEqual([
      "Last contact",
      "Assets under management",
      "Open pipeline",
      "Next meeting"
    ]);
    // Long overdue contact reads red — read off the same rows as the timeline.
    expect(q(el, ".c360-h3-stat__value_critical")).not.toBeNull();
    expect(q(el, ".c360-h3-stats").textContent).toContain("None booked");

    const sections = Array.from(qa(el, ".c360-sec__title")).map((h) =>
      h.textContent.trim()
    );
    expect(sections).toEqual([
      "Members & accounts",
      "Open opportunities",
      "Tasks & meetings",
      "Activity timeline"
    ]);
    // Each section carries its own soft tint.
    expect(q(el, ".c360-sec_accounts")).not.toBeNull();
    expect(q(el, ".c360-sec_tasks")).not.toBeNull();
    expect(qa(el, ".c360-h3-account")).toHaveLength(2);
    // Every open deal is a card with its path, as in the mockup.
    expect(qa(el, "c-cockpit-opp-card")).toHaveLength(1);
    expect(qa(el, ".c360-h3-timeline__item")).toHaveLength(2);
    expect(qa(el, ".c360-h3-check")).toHaveLength(2);
  });

  describe("Sections", () => {
    const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
    const BIG = {
      ...OVERVIEW,
      accountTotal: 6,
      accounts: {
        rows: many(6, (i) => ({
          id: `001M${i}`,
          title: `Member ${i}`,
          subtitle: "Custody",
          cells: [{ value: i }]
        }))
      },
      openOppCount: 3,
      opportunities: many(3, (i) => ({
        id: `006${i}`,
        name: `Deal ${i}`,
        stage: "Sent",
        daysPastClose: i === 2 ? 5 : -5
      })),
      taskTotal: 2
    };

    it("shows the first rows of each section and the rest on View all", async () => {
      const el = mount();
      getHouseholdOverview.emit(BIG);
      await flush();
      expect(qa(el, ".c360-h3-account")).toHaveLength(4);
      expect(qa(el, "c-cockpit-opp-card")).toHaveLength(2);

      const more = q(el, '.c360-sec__more[data-section="accounts"]');
      expect(more.label).toBe("View all (6)");
      more.click();
      await flush();
      expect(qa(el, ".c360-h3-account")).toHaveLength(6);
      expect(more.label).toBe("Show fewer");
      // Sections that fit show no footer.
      expect(q(el, '.c360-sec__more[data-section="activity"]')).toBeNull();
    });

    it("counts tasks and overdue work on the tasks header", async () => {
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      const badge = q(el, ".c360-sec__badge");
      expect(badge.textContent.trim()).toBe("2 open · 1 overdue");
      expect(badge.dataset.tone).toBe("overdue");
    });

    it("opens a capped section when What to do next points past it", async () => {
      const el = mount();
      getHouseholdOverview.emit({ ...BIG, contactStatus: "ok" });
      await flush();
      // Deal 2 is late but sits past the first two cards.
      expect(q(el, 'c-cockpit-opp-card[data-id="0062"]')).toBeNull();
      q(el, ".c360-h3-next__go").click();
      await flush();
      // The card renders once the section opens; the editor opens on the next frame.
      // eslint-disable-next-line @lwc/lwc/no-async-operation
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await flush();
      const card = q(el, 'c-cockpit-opp-card[data-id="0062"]');
      expect(card).not.toBeNull();
      expect(card.shadowRoot.querySelector("lightning-input")).not.toBeNull();
    });

    it("starts each household with its sections closed again", async () => {
      const el = mount();
      getHouseholdOverview.emit(BIG);
      await flush();
      q(el, '.c360-sec__more[data-section="accounts"]').click();
      await flush();
      el.householdId = "001B";
      getHouseholdOverview.emit({ ...BIG, id: "001B" });
      await flush();
      expect(qa(el, ".c360-h3-account")).toHaveLength(4);
    });
  });

  describe("Opportunities", () => {
    it("opens the stage editor and the record from each deal's card", async () => {
      const el = mount();
      const nav = jest.fn();
      el.addEventListener("navrequest", nav);
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      const card = q(el, 'c-cockpit-opp-card[data-id="006A"]');
      card.dispatchEvent(
        new CustomEvent("navrequest", {
          detail: { intent: "record", recordId: "006A", label: "Deal" }
        })
      );
      expect(nav.mock.calls[0][0].detail).toEqual({
        intent: "record",
        recordId: "006A",
        label: "Deal"
      });
    });

    it("creates a new opportunity from the section header", async () => {
      const el = mount();
      const nav = jest.fn();
      el.addEventListener("navrequest", nav);
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      q(el, '.c360-h3-new[data-action="newopp"]').click();
      expect(nav.mock.calls[0][0].detail.intent).toBe("newRecord");
    });
  });

  it("announces the household by name, not the whole panel", async () => {
    const el = mount();
    getHouseholdOverview.emit(OVERVIEW);
    await flush();
    const live = q(el, '[aria-live="polite"]');
    expect(live.textContent).toBe("Loaded Arvid Dale Household");
  });

  it("ticks a task off with the org's closed status and tells the container", async () => {
    updateRecord.mockResolvedValue({});
    const el = mount();
    const changed = jest.fn();
    el.addEventListener("datachange", changed);
    getHouseholdOverview.emit(OVERVIEW);
    await flush();

    const box = qa(el, ".c360-h3-check")[0];
    box.checked = true;
    box.dispatchEvent(new CustomEvent("change"));
    await flush();

    expect(updateRecord).toHaveBeenCalledWith({
      fields: { Id: "00T1", Status: "Completed" }
    });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("unticks and explains when completing a task fails", async () => {
    updateRecord.mockRejectedValue({
      body: { message: "Insufficient access" }
    });
    const el = mount();
    getHouseholdOverview.emit(OVERVIEW);
    await flush();

    const box = qa(el, ".c360-h3-check")[0];
    box.checked = true;
    box.dispatchEvent(new CustomEvent("change"));
    await flush();

    expect(box.checked).toBe(false);
    expect(q(el, ".c360-h3-error").textContent).toBe("Insufficient access");
  });

  it("raises Log call against the household, for the container's dialog", async () => {
    const el = mount();
    const log = jest.fn();
    el.addEventListener("logrequest", log);
    getHouseholdOverview.emit(OVERVIEW);
    await flush();
    q(el, "lightning-button").click();
    // The household and its members go with it, so the dialog can ask who it was with.
    expect(log.mock.calls[0][0].detail).toEqual({
      recordId: "001A",
      label: "Arvid Dale Household",
      links: OVERVIEW.links
    });
  });

  it("falls back to the household alone when no members are linked", async () => {
    const el = mount();
    const log = jest.fn();
    el.addEventListener("logrequest", log);
    getHouseholdOverview.emit({ ...OVERVIEW, links: [] });
    await flush();
    q(el, "lightning-button").click();
    expect(log.mock.calls[0][0].detail.links).toEqual([
      { id: "001A", label: "Arvid Dale Household", kind: "household" }
    ]);
  });

  describe("New task", () => {
    const openDialog = async (el) => {
      q(el, 'lightning-button[data-action="newtask"]').click();
      await flush();
      return q(el, "c-cockpit-task-create");
    };

    it("opens the dialog with the household and its members to link to", async () => {
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      const dialog = await openDialog(el);
      expect(dialog.open).toBe(true);
      expect(dialog.linkOptions).toEqual(OVERVIEW.links);
      expect(dialog.householdName).toBe("Arvid Dale Household");
    });

    it("creates the task on the chosen member, then refreshes", async () => {
      createTask.mockResolvedValue("00TNEW");
      const el = mount();
      const changed = jest.fn();
      el.addEventListener("datachange", changed);
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      const dialog = await openDialog(el);

      const detail = {
        linkedId: "001P2",
        subject: "Send the proposal",
        dueDate: "2026-11-25",
        description: "",
        ownerId: "005X"
      };
      dialog.dispatchEvent(new CustomEvent("createtask", { detail }));
      await flush();

      expect(createTask).toHaveBeenCalledWith(detail);
      expect(changed).toHaveBeenCalledTimes(1);
      expect(dialog.open).toBe(false);
    });

    it("keeps the dialog open and explains a failed save inside it", async () => {
      createTask.mockRejectedValue({
        body: { message: "Insufficient access" }
      });
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      const dialog = await openDialog(el);

      dialog.dispatchEvent(
        new CustomEvent("createtask", {
          detail: { linkedId: "001A", subject: "X" }
        })
      );
      await flush();

      expect(dialog.open).toBe(true);
      expect(dialog.error).toBe("Insufficient access");
    });
  });

  describe("Changing dates", () => {
    const WITH_EVENT = {
      ...OVERVIEW,
      events: [
        {
          id: "00UA",
          subject: "Annual review meeting",
          startDateTime: "2026-12-01T09:00:00.000Z"
        }
      ]
    };

    it("moves a task's due date through LDS and refreshes", async () => {
      updateRecord.mockResolvedValue({});
      const el = mount();
      const changed = jest.fn();
      el.addEventListener("datachange", changed);
      getHouseholdOverview.emit(OVERVIEW);
      await flush();

      q(el, 'button[data-date-edit="00T1"]').click();
      await flush();
      const input = q(el, 'lightning-input[data-edit="00T1"]');
      // Seeded with the current due date, so a small move is a small edit.
      expect(input.value).toBe("2026-11-15");
      input.value = "2026-11-30";
      input.dispatchEvent(new CustomEvent("change"));
      q(el, 'lightning-button[data-id="date-save"]').click();
      await flush();

      expect(updateRecord).toHaveBeenCalledWith({
        fields: { Id: "00T1", ActivityDate: "2026-11-30" }
      });
      expect(changed).toHaveBeenCalledTimes(1);
      expect(q(el, 'lightning-input[data-edit="00T1"]')).toBeNull();
    });

    it("lets a task with no due date get one", async () => {
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      q(el, 'button[data-date-edit="00T2"]').click();
      await flush();
      q(el, 'lightning-button[data-id="date-save"]').click();
      await flush();
      // Saving an empty date is caught before any write.
      expect(updateRecord).not.toHaveBeenCalled();
      expect(q(el, ".c360-h3-dateedit .c360-h3-error").textContent).toBe(
        "Choose a date first."
      );
    });

    it("reschedules a meeting through Apex so its length is kept", async () => {
      rescheduleEvent.mockResolvedValue("00UA");
      const el = mount();
      getHouseholdOverview.emit(WITH_EVENT);
      await flush();

      q(el, 'button[data-date-edit="00UA"]').click();
      await flush();
      const input = q(el, 'lightning-input[data-edit="00UA"]');
      expect(input.type).toBe("datetime");
      input.value = "2026-12-03T10:00:00.000Z";
      input.dispatchEvent(new CustomEvent("change"));
      q(el, 'lightning-button[data-id="date-save"]').click();
      await flush();

      expect(rescheduleEvent).toHaveBeenCalledWith({
        eventId: "00UA",
        startDateTime: "2026-12-03T10:00:00.000Z"
      });
      expect(updateRecord).not.toHaveBeenCalled();
    });

    it("keeps the editor open with the reason when the save fails", async () => {
      updateRecord.mockRejectedValue({
        body: { message: "Due date cannot be in the past" }
      });
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      q(el, 'button[data-date-edit="00T1"]').click();
      await flush();
      q(el, 'lightning-button[data-id="date-save"]').click();
      await flush();
      expect(q(el, 'lightning-input[data-edit="00T1"]')).not.toBeNull();
      expect(q(el, ".c360-h3-dateedit .c360-h3-error").textContent).toBe(
        "Due date cannot be in the past"
      );
    });

    it("cancels with Escape", async () => {
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      q(el, 'button[data-date-edit="00T1"]').click();
      await flush();
      q(el, ".c360-h3-dateedit").dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape" })
      );
      await flush();
      expect(q(el, 'lightning-input[data-edit="00T1"]')).toBeNull();
      expect(updateRecord).not.toHaveBeenCalled();
    });
  });

  it("books a meeting and creates opportunities through the navigation guard", async () => {
    const el = mount();
    const nav = jest.fn();
    el.addEventListener("navrequest", nav);
    getHouseholdOverview.emit(OVERVIEW);
    await flush();

    // Book meeting lives in the header's "More actions" menu.
    q(el, "lightning-button-menu").dispatchEvent(
      new CustomEvent("select", { detail: { value: "meeting" } })
    );
    expect(nav.mock.calls[0][0].detail).toMatchObject({
      intent: "newActivity",
      objectApiName: "Event",
      recordId: "001A"
    });

    q(el, ".c360-h3-new").click();
    expect(nav.mock.calls[1][0].detail).toMatchObject({
      intent: "newRecord",
      objectApiName: "Opportunity",
      defaults: { FinServ__Household__c: "001A" }
    });
  });

  it("says a household is gone rather than showing an error", async () => {
    const el = mount();
    getHouseholdOverview.emit(null);
    await flush();
    expect(q(el, ".c360-h3-state__title").textContent).toBe(
      "This household is no longer available"
    );
  });

  it("surfaces a load error", async () => {
    const el = mount();
    getHouseholdOverview.error({ message: "Failed to load the household" });
    await flush();
    expect(q(el, ".c360-h3-error")).not.toBeNull();
  });

  describe("What to do next", () => {
    const banner = (el) => q(el, ".c360-h3-next");

    it("points at the deal past its close date and opens its editor", async () => {
      const el = mount();
      getHouseholdOverview.emit(OVERVIEW);
      await flush();
      expect(banner(el).className).toContain("c360-h3-next_warning");
      expect(q(el, ".c360-h3-next__title").textContent).toBe(
        "“Arvid Dale - Opportunity” is 686 days past its close date"
      );

      q(el, ".c360-h3-next__go").click();
      await flush();
      // The banner's button lands the advisor in the deal's close-date editor.
      const card = q(el, 'c-cockpit-opp-card[data-id="006A"]');
      expect(card.shadowRoot.querySelector("lightning-input")).not.toBeNull();
    });

    it("asks for a first call when nobody has ever been contacted", async () => {
      const el = mount();
      const log = jest.fn();
      el.addEventListener("logrequest", log);
      getHouseholdOverview.emit({
        ...OVERVIEW,
        contactStatus: "never",
        daysSinceContact: null
      });
      await flush();
      expect(banner(el).className).toContain("c360-h3-next_critical");
      q(el, ".c360-h3-next__go").click();
      expect(log).toHaveBeenCalledTimes(1);
    });

    it("sends the advisor to the oldest overdue task when no deal is late", async () => {
      const el = mount();
      getHouseholdOverview.emit({
        ...OVERVIEW,
        opportunities: [{ ...OVERVIEW.opportunities[0], daysPastClose: -10 }]
      });
      await flush();
      expect(q(el, ".c360-h3-next__title").textContent).toBe("1 task overdue");
      expect(q(el, ".c360-h3-next__body").textContent).toContain(
        "Follow up on proposal draft"
      );
    });

    it("says so when the family is all caught up, with nothing to press", async () => {
      const el = mount();
      getHouseholdOverview.emit({
        ...OVERVIEW,
        contactStatus: "ok",
        daysSinceContact: 5,
        opportunities: [],
        tasks: []
      });
      await flush();
      expect(banner(el).className).toContain("c360-h3-next_success");
      expect(q(el, ".c360-h3-next__go")).toBeNull();
    });
  });

  it("shows contact health as a standard badge with icon and words", async () => {
    const el = mount();
    getHouseholdOverview.emit(OVERVIEW);
    await flush();
    const badge = q(el, ".c360-h3-health");
    expect(badge.dataset.status).toBe("critical");
    expect(badge.textContent.trim()).toBe("Long overdue");
    expect(badge.querySelector("lightning-icon").variant).toBe("error");
  });

  it("lists accounts largest balance first, blanks last", async () => {
    const el = mount();
    getHouseholdOverview.emit({
      ...OVERVIEW,
      accounts: {
        rows: [
          ...OVERVIEW.accounts.rows,
          { id: "001P3", title: "Ola Dale", subtitle: "Savings", cells: [] }
        ]
      }
    });
    await flush();
    const members = Array.from(qa(el, ".c360-h3-account th")).map((th) =>
      th.textContent.trim()
    );
    expect(members).toEqual(["Kari Dale", "Arvid Dale", "Ola Dale"]);
  });

  it("groups the sections into three titled buckets", async () => {
    const el = mount();
    getHouseholdOverview.emit(OVERVIEW);
    await flush();
    const buckets = Array.from(qa(el, ".c360-bucket"));
    expect(
      buckets.map((b) => b.querySelector("h2").textContent.trim())
    ).toEqual(["Focus", "Clients & pipeline", "Follow-up & activity"]);
    // Focus holds the next step and the briefing; the other two hold two cards each.
    expect(buckets[0].querySelector(".c360-h3-next")).not.toBeNull();
    expect(
      buckets[0].querySelector("c-cockpit-household-summary")
    ).not.toBeNull();
    expect(
      Array.from(buckets[1].querySelectorAll(".c360-sec")).map(
        (c) => c.dataset.section
      )
    ).toEqual(["accounts", "opps"]);
    expect(
      Array.from(buckets[2].querySelectorAll(".c360-sec")).map(
        (c) => c.dataset.section
      )
    ).toEqual(["tasks", "activity"]);
    expect(
      buckets[1].querySelector(".c360-bucket__summary").textContent.trim()
    ).toBe("2 members · 2 accounts · 1 open opp");
    expect(
      buckets[2].querySelector(".c360-bucket__summary").textContent
    ).toContain("last activity");
  });

  it("counts members without accounts and keeps their role out of Status", async () => {
    const el = mount();
    getHouseholdOverview.emit({
      ...OVERVIEW,
      accountTotal: 0,
      openOppCount: 0,
      opportunities: [],
      timeline: [],
      accounts: {
        rows: [
          {
            id: "001S1",
            title: "Sam Foroozesh",
            subtitle: "No financial account",
            chipLabel: "Main Member",
            chipVariant: "stage",
            cells: [{ label: "Balance", kind: "money", value: null }]
          }
        ]
      }
    });
    await flush();
    const buckets = Array.from(qa(el, ".c360-bucket"));
    expect(
      buckets[1].querySelector(".c360-bucket__summary").textContent.trim()
    ).toBe("1 member · no accounts · no open opps");
    expect(
      buckets[2].querySelector(".c360-bucket__summary").textContent
    ).toContain("no activity logged");
    const row = el.shadowRoot.querySelector("tr.c360-h3-account");
    expect(row.querySelector(".c360-h3-role").textContent.trim()).toBe(
      "Main Member"
    );
    expect(row.querySelector(".c360-h3-status")).toBeNull();
  });

  it("puts who a task is linked to under its subject", async () => {
    const el = mount();
    getHouseholdOverview.emit({
      ...OVERVIEW,
      tasks: [
        {
          ...OVERVIEW.tasks[0],
          onName: "Kari Dale",
          ownerName: "Rina Topallaj"
        }
      ]
    });
    await flush();
    expect(q(el, ".c360-h3-task__meta").textContent.trim()).toBe(
      "Kari Dale · Rina Topallaj"
    );
  });

  it("counts overdue tasks in the tasks heading", async () => {
    const el = mount();
    getHouseholdOverview.emit(OVERVIEW);
    await flush();
    const headings = Array.from(qa(el, ".c360-h3-subhead")).map((h) =>
      h.textContent.trim()
    );
    expect(headings).toContain("Open tasks (2, 1 overdue)");
  });
});
