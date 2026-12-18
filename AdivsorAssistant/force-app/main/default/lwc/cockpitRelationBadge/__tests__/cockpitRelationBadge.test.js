import { createElement } from "lwc";
import CockpitRelationBadge from "c/cockpitRelationBadge";

const flush = () => Promise.resolve().then(() => Promise.resolve());

const mount = (props = {}) => {
  const el = createElement("c-cockpit-relation-badge", {
    is: CockpitRelationBadge
  });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-relation-badge", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("renders nothing without a relation", async () => {
    const el = mount({});
    await flush();
    expect(el.shadowRoot.querySelector(".c360-rel")).toBeNull();
  });

  it("draws Owner on every owned row, quieter in a list", async () => {
    // Every record says how the advisor relates to it, owned included.
    const el = mount({ relation: "owner", label: "Owner", compact: true });
    await flush();
    const badge = el.shadowRoot.querySelector(".c360-rel");
    expect(badge.textContent).toContain("Owner");
    expect(badge.className).toContain("c360-rel_compact");
  });

  it("says whose relation it is in a header", async () => {
    const el = mount({
      relation: "team",
      label: "Team via Kari Dale · Advisor",
      prefix: "Annika"
    });
    await flush();
    const badge = el.shadowRoot.querySelector(".c360-rel");
    expect(badge.textContent).toContain("Annika: Team via Kari Dale · Advisor");
    expect(badge.title).toBe("Annika: Team via Kari Dale · Advisor");
  });

  it("marks an owned record with the owner style and a person icon in a header", async () => {
    const el = mount({ relation: "owner", label: "Owner", showOwner: true });
    await flush();
    const badge = el.shadowRoot.querySelector(".c360-rel");
    expect(badge.className).toContain("c360-rel_owner");
    expect(badge.textContent).toContain("Owner");
    expect(badge.querySelector("lightning-icon").iconName).toBe("utility:user");
  });

  it("marks a team record with its role, a different colour and a group icon", async () => {
    // Shape and words differ as well as colour, so the difference never rests on colour.
    const el = mount({ relation: "team", label: "Team · Advisor" });
    await flush();
    const badge = el.shadowRoot.querySelector(".c360-rel");
    expect(badge.className).toContain("c360-rel_team");
    expect(badge.textContent).toContain("Team · Advisor");
    expect(badge.querySelector("lightning-icon").iconName).toBe(
      "utility:groups"
    );
  });
});
