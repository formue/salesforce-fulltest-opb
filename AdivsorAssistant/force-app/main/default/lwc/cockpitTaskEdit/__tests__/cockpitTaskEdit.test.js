import { createElement } from "lwc";
import CockpitTaskEdit from "c/cockpitTaskEdit";
import getTaskStatuses from "@salesforce/apex/AdvisorCockpitService.getTaskStatuses";

jest.mock(
  "@salesforce/apex/AdvisorCockpitService.getTaskStatuses",
  () => {
    const { createApexTestWireAdapter } = require("@salesforce/sfdx-lwc-jest");
    return { default: createApexTestWireAdapter(jest.fn()) };
  },
  { virtual: true }
);

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const task = (over = {}) => ({
  id: "00Ta",
  name: "Ring",
  status: "Open",
  dueDate: "2023-04-19",
  notes: "Called, no answer.",
  ...over
});

const STATUSES = [
  { label: "Open", value: "Open" },
  { label: "Completed", value: "Completed" }
];

const mount = (props = {}) => {
  const el = createElement("c-cockpit-task-edit", { is: CockpitTaskEdit });
  Object.assign(el, { open: true, task: task(), ...props });
  document.body.appendChild(el);
  getTaskStatuses.emit(STATUSES);
  return el;
};

describe("c-cockpit-task-edit", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("renders nothing while closed", async () => {
    const el = mount({ open: false });
    await flush();
    expect(q(el, '[role="dialog"]')).toBeNull();
  });

  it("seeds the form from the task", async () => {
    const el = mount();
    await flush();
    expect(q(el, "lightning-input").value).toBe("Ring");
    expect(q(el, "lightning-textarea").value).toBe("Called, no answer.");
  });

  it("offers the org's own status values rather than a hard-coded list", async () => {
    const el = mount();
    await flush();
    expect(q(el, "lightning-combobox").options).toEqual(STATUSES);
  });

  it("refuses to save a task with no subject", async () => {
    const el = mount({ task: task({ name: "" }) });
    const handler = jest.fn();
    el.addEventListener("savetask", handler);
    await flush();
    qa(el, "lightning-button")[2].dispatchEvent(new CustomEvent("click"));
    await flush();
    expect(handler).not.toHaveBeenCalled();
    expect(q(el, '[role="alert"]').textContent).toContain("needs a subject");
  });

  it("saves the edited fields", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("savetask", handler);
    await flush();

    const subject = q(el, "lightning-input");
    subject.value = "Ring igen";
    subject.dispatchEvent(new CustomEvent("change"));
    qa(el, "lightning-button")[2].dispatchEvent(new CustomEvent("click"));

    expect(handler.mock.calls[0][0].detail).toEqual({
      taskId: "00Ta",
      subject: "Ring igen",
      status: "Open",
      dueDate: "2023-04-19",
      description: "Called, no answer.",
      ownerId: ""
    });
  });

  it("completes in one click, which is what an overdue task usually needs", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("savetask", handler);
    await flush();
    qa(el, "lightning-button")[1].dispatchEvent(new CustomEvent("click"));
    expect(handler.mock.calls[0][0].detail.status).toBe("Completed");
  });

  it("reschedules through the due date field", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("savetask", handler);
    await flush();

    const due = qa(el, "lightning-input")[1];
    due.value = "2026-12-01";
    due.dispatchEvent(new CustomEvent("change"));
    qa(el, "lightning-button")[2].dispatchEvent(new CustomEvent("click"));

    expect(handler.mock.calls[0][0].detail.dueDate).toBe("2026-12-01");
  });

  it("reassigns through the user picker", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("savetask", handler);
    await flush();

    q(el, "lightning-record-picker").dispatchEvent(
      new CustomEvent("change", { detail: { value: "005b" } })
    );
    qa(el, "lightning-button")[2].dispatchEvent(new CustomEvent("click"));

    expect(handler.mock.calls[0][0].detail.ownerId).toBe("005b");
  });

  it("closes on cancel and on Escape", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("close", handler);
    await flush();

    qa(el, "lightning-button")[0].dispatchEvent(new CustomEvent("click"));
    q(el, ".c360-modal").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
    );
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it("is a labelled modal dialog", async () => {
    const el = mount();
    await flush();
    const dialog = q(el, '[role="dialog"]');
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.getAttribute("aria-labelledby")).toBe(
      q(el, ".c360-modal__title").id
    );
  });
});
