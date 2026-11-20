import { createElement } from "lwc";
import CockpitKpiStrip from "c/cockpitKpiStrip";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const q = (el, sel) => el.shadowRoot.querySelector(sel);
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const kpis = (over = {}) => ({
  householdCount: 242,
  overdueCount: 241,
  neverContacted: 18,
  contactedCount: 224,
  contactedThisQuarter: 1,
  prospectCount: 26,
  mandateCount: 65,
  openPipeline: 482100000,
  bookValue: 6647915056,
  overdueTasks: 114,
  mandatesPastClose: 65,
  overdueDays: 60,
  criticalDays: 90,
  asOf: "2026-11-18",
  viewingOwnBook: true,
  ...over
});

const mount = (props = {}) => {
  const el = createElement("c-cockpit-kpi-strip", { is: CockpitKpiStrip });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-kpi-strip", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
    jest.clearAllMocks();
  });

  it("shows a spinner and no cards while loading", async () => {
    const el = mount({ loading: true });
    await flush();
    expect(q(el, "lightning-spinner")).not.toBeNull();
    expect(q(el, ".c360-kpi")).toBeNull();
  });

  it("renders five figures that actually vary", async () => {
    const el = mount({ kpis: kpis() });
    await flush();
    const labels = qa(el, ".c360-kpi__label").map((l) => l.textContent);
    expect(labels).toEqual([
      "Book value",
      "Open pipeline",
      "Tasks overdue",
      "Mandates past close",
      "Contacted this quarter"
    ]);
  });

  it("drops the overdue-contacts card, which read 241 of 242 every day", async () => {
    const el = mount({ kpis: kpis() });
    await flush();
    expect(el.shadowRoot.textContent).not.toContain("Overdue contacts");
  });

  it("shows contacted-this-quarter as a fraction, because 1 alone reads like a win", async () => {
    const el = mount({ kpis: kpis() });
    await flush();
    const values = qa(el, ".c360-kpi__value").map((v) => v.textContent);
    expect(values[4]).toBe("1 / 242");
  });

  it("formats money compactly rather than as raw digits", async () => {
    const el = mount({ kpis: kpis() });
    await flush();
    const values = qa(el, ".c360-kpi__value").map((v) => v.textContent);
    expect(values[0]).not.toContain("6647915056");
    expect(values[0]).toMatch(/6/);
  });

  it("renders the dated commitments as plain counts", async () => {
    const el = mount({ kpis: kpis() });
    await flush();
    const values = qa(el, ".c360-kpi__value").map((v) => v.textContent);
    expect(values[2]).toBe("114");
    expect(values[3]).toBe("65");
  });

  it("is read-only: filtering now lives in one place, the list", async () => {
    const el = mount({ kpis: kpis() });
    await flush();
    expect(q(el, "button")).toBeNull();
  });

  it("renders zeros rather than blanks for an empty book", async () => {
    const el = mount({
      kpis: kpis({
        bookValue: 0,
        openPipeline: 0,
        overdueTasks: 0,
        mandatesPastClose: 0,
        contactedThisQuarter: 0,
        householdCount: 0
      })
    });
    await flush();
    const values = qa(el, ".c360-kpi__value").map((v) => v.textContent);
    expect(values[2]).toBe("0");
    expect(values[4]).toBe("0 / 0");
  });
});
