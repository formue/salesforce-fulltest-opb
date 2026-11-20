import { createElement } from "lwc";
import CockpitLinkPicker from "c/cockpitLinkPicker";

const flush = () => Promise.resolve().then(() => Promise.resolve());
const qa = (el, sel) => Array.from(el.shadowRoot.querySelectorAll(sel));

const OPTIONS = [
  { id: "001H", label: "Dale Household", kind: "household" },
  { id: "001K", label: "Kari Dale", kind: "person" },
  { id: "001C", label: "Dale Holding AS", kind: "company" }
];

const mount = (props = {}) => {
  const el = createElement("c-cockpit-link-picker", { is: CockpitLinkPicker });
  Object.assign(el, { options: OPTIONS }, props);
  document.body.appendChild(el);
  return el;
};

describe("c-cockpit-link-picker", () => {
  afterEach(() => {
    while (document.body.firstChild) {
      document.body.removeChild(document.body.firstChild);
    }
  });

  it("is a labelled radio group with one choice per record", async () => {
    const el = mount({ label: "Linked to" });
    await flush();
    expect(el.shadowRoot.querySelector("legend").textContent).toContain(
      "Linked to"
    );
    const radios = qa(el, 'input[type="radio"]');
    expect(radios).toHaveLength(3);
    // One group, so arrow keys move between the choices.
    expect(new Set(radios.map((r) => r.name)).size).toBe(1);
    expect(qa(el, "lightning-icon").map((i) => i.iconName)).toEqual([
      "utility:groups",
      "utility:user",
      "utility:company"
    ]);
  });

  it("marks the chosen record", async () => {
    const el = mount({ value: "001K" });
    await flush();
    const chips = qa(el, ".c360-link");
    expect(chips[1].className).toContain("c360-link_on");
    expect(qa(el, 'input[type="radio"]')[1].checked).toBe(true);
  });

  it("raises change with the chosen id", async () => {
    const el = mount();
    const handler = jest.fn();
    el.addEventListener("change", handler);
    await flush();
    const radio = qa(el, 'input[type="radio"]')[2];
    radio.checked = true;
    radio.dispatchEvent(new CustomEvent("change"));
    expect(handler.mock.calls[0][0].detail).toEqual({ value: "001C" });
  });

  it("flags itself when a choice is still missing", async () => {
    const el = mount({ invalid: true });
    await flush();
    expect(el.shadowRoot.querySelector("fieldset").className).toContain(
      "c360-links_invalid"
    );
  });
});
