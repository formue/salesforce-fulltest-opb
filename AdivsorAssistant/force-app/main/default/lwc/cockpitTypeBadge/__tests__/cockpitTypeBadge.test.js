import { createElement } from "lwc";
import CockpitTypeBadge from "c/cockpitTypeBadge";

const flush = () => Promise.resolve().then(() => Promise.resolve());

const mount = (props = {}) => {
  const el = createElement("c-cockpit-type-badge", { is: CockpitTypeBadge });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-type-badge", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders nothing without a type", async () => {
    const el = mount({});
    await flush();
    expect(el.shadowRoot.querySelector(".c360-type")).toBeNull();
  });

  it.each([
    ["household", "Household", "c360-tone_household"],
    ["person", "Person Account", "c360-tone_person"],
    ["business", "Business Account", "c360-tone_business"],
    ["prospect", "Lead", "c360-tone_prospect"],
    ["mandate", "Opportunity", "c360-tone_mandate"],
    ["task", "Task", "c360-tone_task"],
    ["event", "Event", "c360-tone_event"]
  ])(
    "shows %s as its Salesforce name in its own colour",
    async (type, label, tone) => {
      const el = mount({ type });
      await flush();
      const badge = el.shadowRoot.querySelector(".c360-type");
      expect(badge.textContent).toBe(label);
      expect(badge.className).toContain(tone);
    }
  );
});
