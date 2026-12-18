import { createElement } from "lwc";
import CockpitSkeleton from "c/cockpitSkeleton";

const mount = (props = {}) => {
  const el = createElement("c-cockpit-skeleton", { is: CockpitSkeleton });
  Object.assign(el, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-skeleton", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("draws rows shaped like real ones and hides them from screen readers", () => {
    const el = mount({ rows: 3 });
    const root = el.shadowRoot.querySelector(".c360-skel");
    expect(root.getAttribute("aria-hidden")).toBe("true");
    const items = el.shadowRoot.querySelectorAll(".c360-skel__item");
    expect(items).toHaveLength(3);
    expect(items[0].querySelector(".c360-skel__icon")).not.toBeNull();
    expect(items[0].querySelector(".c360-skel__line_value")).not.toBeNull();
  });

  it("keeps the row count sane and only knows its own variants", () => {
    const el = mount({ rows: 500, variant: "bogus" });
    expect(el.shadowRoot.querySelectorAll(".c360-skel__item")).toHaveLength(12);
    expect(el.shadowRoot.querySelector(".c360-skel").className).toBe(
      "c360-skel c360-skel_rows"
    );
  });
});
