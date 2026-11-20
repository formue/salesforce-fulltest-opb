import { createElement } from "lwc";
import CockpitTaskCreate from "c/cockpitTaskCreate";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);

const LINKS = [
  { id: "001H", label: "Dale Household", kind: "household" },
  { id: "001K", label: "Kari Dale", kind: "person" }
];

const mount = (props = {}) => {
  const el = createElement("c-cockpit-task-create", { is: CockpitTaskCreate });
  Object.assign(
    el,
    { open: true, householdName: "Dale Household", linkOptions: LINKS },
    props
  );
  document.body.appendChild(el);
  return el;
};

const pickLink = (el, value) =>
  q(el, "c-cockpit-link-picker").dispatchEvent(
    new CustomEvent("change", { detail: { value } })
  );

const typeSubject = (el, value) => {
  const input = q(el, "lightning-input");
  input.value = value;
  input.dispatchEvent(new CustomEvent("change"));
};

const save = (el) =>
  q(el, 'lightning-button[data-id="create"]').dispatchEvent(
    new CustomEvent("click")
  );

describe("c-cockpit-task-create", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders nothing while closed", async () => {
    const el = mount({ open: false });
    await flush();
    expect(q(el, '[role="dialog"]')).toBeNull();
  });

  it("is a labelled modal that offers the household and every member", async () => {
    const el = mount();
    await flush();
    const dialog = q(el, '[role="dialog"]');
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(q(el, "c-cockpit-link-picker").options).toEqual(LINKS);
    expect(q(el, ".c360-modal__target").textContent).toBe("Dale Household");
  });

  it("defaults the due date to a week from today", async () => {
    const el = mount();
    await flush();
    const due = el.shadowRoot.querySelectorAll("lightning-input")[1];
    const week = new Date();
    week.setDate(week.getDate() + 7);
    const pad = (n) => String(n).padStart(2, "0");
    expect(due.value).toBe(
      `${week.getFullYear()}-${pad(week.getMonth() + 1)}-${pad(week.getDate())}`
    );
  });

  it("will not create a task until it is linked to someone", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("createtask", handler);
    await flush();
    typeSubject(el, "Send the proposal");
    save(el);
    await flush();

    expect(handler).not.toHaveBeenCalled();
    expect(q(el, '[role="alert"]').textContent).toBe(
      "Choose who this task is linked to."
    );
    expect(q(el, "c-cockpit-link-picker").invalid).toBe(true);
  });

  it("will not create a task without a subject", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("createtask", handler);
    await flush();
    pickLink(el, "001K");
    save(el);
    await flush();

    expect(handler).not.toHaveBeenCalled();
    expect(q(el, '[role="alert"]').textContent).toBe("A task needs a subject.");
  });

  it("emits the task linked to the chosen member", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("createtask", handler);
    await flush();
    pickLink(el, "001K");
    typeSubject(el, "  Send the proposal  ");
    save(el);

    const detail = handler.mock.calls[0][0].detail;
    expect(detail).toMatchObject({
      linkedId: "001K",
      subject: "Send the proposal",
      description: ""
    });
    expect(detail.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("shows a failed save inside the dialog", async () => {
    const el = mount({ error: "Insufficient access" });
    await flush();
    expect(q(el, '[role="alert"]').textContent).toBe("Insufficient access");
  });

  it("closes on Escape", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("close", handler);
    await flush();
    q(el, ".c360-modal").dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape" })
    );
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("starts empty again each time it opens", async () => {
    const el = mount();
    await flush();
    pickLink(el, "001K");
    typeSubject(el, "Old subject");
    el.open = false;
    await flush();
    el.open = true;
    await flush();
    await flush();
    expect(q(el, "lightning-input").value).toBe("");
    expect(q(el, "c-cockpit-link-picker").value).toBeUndefined();
  });
});
