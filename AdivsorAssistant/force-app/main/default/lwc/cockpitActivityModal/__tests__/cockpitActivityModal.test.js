import { createElement } from "lwc";
import CockpitActivityModal from "c/cockpitActivityModal";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const LINKS = [
  { id: "001HH", label: "Dale Household", kind: "household" },
  { id: "001P1", label: "Kari Dale", kind: "person" },
  { id: "00Q1", label: "Liv Kristensen", kind: "lead" }
];

const mount = (props = {}) => {
  const el = createElement("c-cockpit-activity-modal", {
    is: CockpitActivityModal
  });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

const field = (el, name) =>
  qa(el, "lightning-input-field").find((f) => f.fieldName === name);

const loadForm = async (el) => {
  q(el, "lightning-record-edit-form").dispatchEvent(
    new CustomEvent("load", { detail: {} })
  );
  await flush();
};

const rowNames = (el) =>
  qa(el, ".slds-section .slds-grid").map((row) =>
    Array.from(row.querySelectorAll("lightning-input-field")).map(
      (f) => f.fieldName
    )
  );

const submitWith = (el, fields) =>
  q(el, "lightning-record-edit-form").dispatchEvent(
    new CustomEvent("submit", { detail: { fields }, cancelable: true })
  );

describe("c-cockpit-activity-modal", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("opens through LightningModal with a title per object and mode", async () => {
    CockpitActivityModal.open = jest.fn(() => Promise.resolve());
    CockpitActivityModal.openActivity({ objectApiName: "Event" });
    expect(CockpitActivityModal.open.mock.calls[0][0]).toMatchObject({
      label: "New Event",
      objectApiName: "Event",
      defaults: {},
      links: []
    });
    CockpitActivityModal.openActivity({ recordId: "00T1" });
    expect(CockpitActivityModal.open.mock.calls[1][0]).toMatchObject({
      label: "Edit Task",
      objectApiName: "Task",
      recordId: "00T1"
    });
  });

  it("prefills a new task: due in a week, assigned to me, linked to the record", async () => {
    const el = mount({ objectApiName: "Task", defaults: { WhatId: "001HH" } });
    await flush();
    expect(q(el, "lightning-record-edit-form").objectApiName).toBe("Task");
    expect(field(el, "WhatId").value).toBe("001HH");
    expect(field(el, "OwnerId").value).toBeTruthy();
    expect(field(el, "ActivityDate").value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(field(el, "Subject").required).toBe(true);
  });

  it("prefills a new event an hour long, with the caller's Type", async () => {
    const el = mount({
      objectApiName: "Event",
      defaults: { WhatId: "001HH", Type: "Annual Review" }
    });
    await flush();
    const start = new Date(field(el, "StartDateTime").value);
    const end = new Date(field(el, "EndDateTime").value);
    expect(end - start).toBe(60 * 60 * 1000);
    expect(field(el, "Type").value).toBe("Annual Review");
  });

  it("leaves an edited record's own values alone", async () => {
    const el = mount({ objectApiName: "Task", recordId: "00T1" });
    await flush();
    expect(q(el, "lightning-record-edit-form").recordId).toBe("00T1");
    expect(field(el, "Subject").value).toBeUndefined();
    expect(q(el, "c-cockpit-link-picker")).toBeNull();
  });

  it("links with one tap: Related To for an account, Name for a lead", async () => {
    const el = mount({
      objectApiName: "Task",
      defaults: { WhatId: "001HH" },
      links: LINKS
    });
    await flush();
    const picker = q(el, "c-cockpit-link-picker");
    // The household is never a choice, and never prefilled as Related To.
    expect(picker.options.map((o) => o.id)).toEqual(["001P1", "00Q1"]);
    expect(picker.value).toBeUndefined();
    expect(field(el, "WhatId").value).toBeUndefined();
    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: "001P1" } })
    );
    await flush();
    expect(field(el, "WhatId").value).toBe("001P1");
    picker.dispatchEvent(
      new CustomEvent("change", { detail: { value: "00Q1" } })
    );
    await flush();
    expect(field(el, "WhoId").value).toBe("00Q1");
    expect(field(el, "WhatId").value).toBeNull();
  });

  it("picks the only member already, so a call on a one-member household takes no tap", async () => {
    const el = mount({
      mode: "log",
      objectApiName: "Task",
      defaults: { WhatId: "001HH" },
      links: [LINKS[0], LINKS[1]]
    });
    await flush();
    expect(q(el, "c-cockpit-link-picker").value).toBe("001P1");
    expect(field(el, "WhatId").value).toBe("001P1");
    // Who it was with comes first, and the dialog says why the household is not offered.
    const titles = qa(el, ".slds-section__title").map((t) =>
      t.textContent.trim()
    );
    expect(titles[0]).toBe("Who was it with?");
    expect(q(el, ".c360-am__hint").textContent).toMatch(
      /never on the household/
    );
  });

  it("refuses the household as Related To", async () => {
    const el = mount({ objectApiName: "Task", links: LINKS });
    await flush();
    const form = q(el, "lightning-record-edit-form");
    form.submit = jest.fn();
    submitWith(el, { Subject: "Call back", WhatId: "001HH" });
    await flush();
    expect(form.submit).not.toHaveBeenCalled();
    expect(q(el, '[role="alert"]').textContent).toMatch(/not the household/);
  });

  it("will not save something linked to no one", async () => {
    const el = mount({ objectApiName: "Task", links: LINKS });
    await flush();
    const form = q(el, "lightning-record-edit-form");
    form.submit = jest.fn();
    submitWith(el, { Subject: "Call back", WhatId: null, WhoId: null });
    await flush();
    expect(form.submit).not.toHaveBeenCalled();
    expect(q(el, '[role="alert"]').textContent).toMatch(/linked to/);
  });

  it("submits the form's fields and closes with what was saved", async () => {
    const el = mount({ objectApiName: "Task", defaults: { WhatId: "001HH" } });
    const closed = jest.fn();
    el.addEventListener("modalclose", closed);
    await flush();
    const form = q(el, "lightning-record-edit-form");
    form.submit = jest.fn();
    submitWith(el, { Subject: "Call back", WhatId: "001HH" });
    await flush();
    expect(form.submit).toHaveBeenCalledWith({
      Subject: "Call back",
      WhatId: "001HH"
    });
    form.dispatchEvent(
      new CustomEvent("success", {
        detail: { id: "00Tnew", fields: { Subject: { value: "Call back" } } }
      })
    );
    await flush();
    expect(closed.mock.calls[0][0].detail).toEqual({
      saved: true,
      id: "00Tnew",
      subject: "Call back",
      objectApiName: "Task"
    });
  });

  it("stays open after a server error, so nothing typed is lost", async () => {
    const el = mount({ objectApiName: "Task", defaults: { WhatId: "001HH" } });
    const closed = jest.fn();
    el.addEventListener("modalclose", closed);
    await flush();
    const form = q(el, "lightning-record-edit-form");
    form.submit = jest.fn();
    submitWith(el, { Subject: "x", WhatId: "001HH" });
    form.dispatchEvent(new CustomEvent("error", { detail: {} }));
    await flush();
    await loadForm(el);
    expect(closed).not.toHaveBeenCalled();
    const save = qa(el, "lightning-button").find((b) => b.label === "Save");
    expect(save.disabled).toBe(false);
  });

  it("keeps labels above their fields, so the two columns line up", async () => {
    const el = mount({ objectApiName: "Task" });
    await flush();
    expect(q(el, "lightning-record-edit-form").density).toBe("comfy");
  });

  it("lays a task out in sections of matched pairs", async () => {
    const el = mount({ objectApiName: "Task", links: LINKS });
    await flush();
    const titles = qa(el, ".slds-section__title").map((t) =>
      t.textContent.trim()
    );
    // With chips to pick from, who it is linked to comes first.
    expect(titles).toEqual(["Linked to", "Task information"]);
    expect(rowNames(el)).toEqual([
      ["WhoId", "WhatId"],
      ["Subject"],
      ["ActivityDate", "Status"],
      ["Priority", "OwnerId"],
      ["Description"]
    ]);
    // The chips sit in the Linked to section, beside the fields they fill.
    const linkSection = qa(el, ".slds-section")[0];
    expect(linkSection.querySelector("c-cockpit-link-picker")).not.toBeNull();
  });

  it("lays an event out with start and end side by side", async () => {
    const el = mount({ objectApiName: "Event" });
    await flush();
    expect(rowNames(el)).toEqual([
      ["Subject"],
      ["StartDateTime", "EndDateTime"],
      ["Type", "IsAllDayEvent"],
      ["Location", "OwnerId"],
      ["Description"],
      ["WhoId", "WhatId"]
    ]);
  });

  it("holds its height with a spinner until the form has loaded", async () => {
    const el = mount({ objectApiName: "Task", defaults: { WhatId: "001HH" } });
    await flush();
    const save = () =>
      qa(el, "lightning-button").find((b) => b.label === "Save");
    expect(q(el, "lightning-spinner")).not.toBeNull();
    expect(q(el, ".c360-am").classList).toContain("c360-am_loading");
    expect(save().disabled).toBe(true);
    await loadForm(el);
    expect(q(el, "lightning-spinner")).toBeNull();
    expect(q(el, ".c360-am").classList).not.toContain("c360-am_loading");
    expect(save().disabled).toBe(false);
  });

  it("does not feed typed text back into the form", async () => {
    const el = mount({ objectApiName: "Task", defaults: { Subject: "Call" } });
    await flush();
    const subject = field(el, "Subject");
    subject.dispatchEvent(
      new CustomEvent("change", { detail: { value: "Call Kari" } })
    );
    await flush();
    // The prefill stays the bound value; what was typed lives in the field itself.
    expect(field(el, "Subject").value).toBe("Call");
  });
  describe("log a touchpoint", () => {
    const kindGroup = (el) => q(el, "lightning-radio-group");
    const pickKind = async (el, value) => {
      kindGroup(el).dispatchEvent(
        new CustomEvent("change", { detail: { value } })
      );
      await flush();
    };

    it("opens the same dialog in log mode, titled for logging", async () => {
      CockpitActivityModal.open = jest.fn(() => Promise.resolve());
      CockpitActivityModal.openActivity({
        mode: "log",
        kind: "meeting",
        defaults: { WhatId: "001HH" }
      });
      expect(CockpitActivityModal.open.mock.calls[0][0]).toMatchObject({
        label: "Log a touchpoint",
        mode: "log",
        kind: "meeting",
        objectApiName: "Event",
        defaults: { WhatId: "001HH" }
      });
    });

    it("starts as a call logged today, with the org's call type", async () => {
      const el = mount({ mode: "log", defaults: { WhatId: "001HH" } });
      await flush();
      expect(kindGroup(el).value).toBe("call");
      expect(q(el, "lightning-record-edit-form").objectApiName).toBe("Task");
      expect(rowNames(el)).toEqual([
        ["Subject"],
        ["ActivityDate", "Type"],
        ["Description"],
        ["WhoId", "WhatId"]
      ]);
      expect(field(el, "Subject").value).toBe("Call");
      expect(field(el, "Type").value).toBe("Customer Call");
      const d = new Date();
      const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
      expect(field(el, "ActivityDate").value).toBe(today);
    });

    it("saves a call or an email as a completed task with its subtype", async () => {
      const el = mount({ mode: "log", defaults: { WhatId: "001HH" } });
      await flush();
      await pickKind(el, "email");
      expect(field(el, "Subject").value).toBe("Email");
      expect(field(el, "Type").value).toBe("Email");
      const form = q(el, "lightning-record-edit-form");
      form.submit = jest.fn();
      submitWith(el, { Subject: "Sent the proposal", WhatId: "001HH" });
      await flush();
      expect(form.submit).toHaveBeenCalledWith({
        Subject: "Sent the proposal",
        WhatId: "001HH",
        Status: "Completed",
        TaskSubtype: "Email"
      });
    });

    it("swaps to an event for a meeting that has just taken place", async () => {
      const el = mount({ mode: "log", defaults: { WhatId: "001HH" } });
      await flush();
      await pickKind(el, "meeting");
      const form = q(el, "lightning-record-edit-form");
      expect(form.objectApiName).toBe("Event");
      expect(field(el, "Type").value).toBe("Customer Meeting");
      const start = new Date(field(el, "StartDateTime").value);
      const end = new Date(field(el, "EndDateTime").value);
      expect(end - start).toBe(30 * 60 * 1000);
      expect(end.getTime()).toBeLessThanOrEqual(Date.now());
      // An event has no status or subtype to set.
      form.submit = jest.fn();
      submitWith(el, { Subject: "Meeting", WhatId: "001HH" });
      await flush();
      expect(form.submit).toHaveBeenCalledWith({
        Subject: "Meeting",
        WhatId: "001HH"
      });
    });

    it("keeps a subject the advisor wrote when the contact type changes", async () => {
      const el = mount({ mode: "log", defaults: { WhatId: "001HH" } });
      await flush();
      field(el, "Subject").dispatchEvent(
        new CustomEvent("change", { detail: { value: "Talked pensions" } })
      );
      await pickKind(el, "meeting");
      expect(field(el, "Subject").value).toBe("Talked pensions");
    });

    it("uses the prospect types when logging against a lead", async () => {
      const el = mount({ mode: "log", defaults: { WhoId: "00Q1" } });
      await flush();
      expect(field(el, "Type").value).toBe("Prospect Call");
      await pickKind(el, "meeting");
      expect(field(el, "Type").value).toBe("Prospect Meeting");
    });

    it("closes with the kind that was logged", async () => {
      const el = mount({ mode: "log", defaults: { WhatId: "001HH" } });
      const closed = jest.fn();
      el.addEventListener("modalclose", closed);
      await flush();
      q(el, "lightning-record-edit-form").dispatchEvent(
        new CustomEvent("success", {
          detail: { id: "00Tl", fields: { Subject: { value: "Call" } } }
        })
      );
      await flush();
      expect(closed.mock.calls[0][0].detail).toMatchObject({
        saved: true,
        mode: "log",
        kind: "call",
        objectApiName: "Task"
      });
    });

    it("shows no contact type outside log mode", async () => {
      const el = mount({ objectApiName: "Task" });
      await flush();
      expect(kindGroup(el)).toBeNull();
    });
  });
});
