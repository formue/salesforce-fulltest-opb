import { LightningElement, api } from "lwc";

const LABELS = {
  label: "Viewing",
  placeholder: "Search advisors…",
  me: "My own book",
  none: "No advisor matches “{0}”",
  count: "{0} of {1} advisors in your department",
  noDepartment: "No advisors in your department",
  clear: "Clear search",
  loading: "Loading advisors…"
};

/** Lower-case and strip accents, so "osterberg" finds "Österberg" and "ase" finds "Åse". */
const fold = (text) =>
  String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

const collator = new Intl.Collator(undefined, { sensitivity: "base" });

/**
 * "View as": a type-to-filter list of advisors, sorted A–Z, with "My own book" always
 * first. Built on the SLDS combobox blueprint because no base component filters a fixed
 * list (lightning-combobox cannot filter; lightning-record-picker cannot sort or keep
 * "My own book"). Keyboard and screen-reader behaviour follow the ARIA combobox pattern:
 * arrows move, Enter picks, Escape closes.
 */
export default class CockpitAdvisorPicker extends LightningElement {
  /** [{ value, label, detail }] from getAdvisors. */
  @api advisors = [];
  /** The selected advisor's user Id; blank for my own book. */
  @api value = "";
  /** The field label, read by screen readers and shown above the box. */
  @api label = LABELS.label;
  /** True while the roster is on its way: the list says so instead of "nobody". */
  @api loading = false;

  labels = LABELS;
  query = "";
  open = false;
  activeIndex = 0;

  /** Every choice, A–Z by name, with my own book on top. */
  get allOptions() {
    const advisors = [...(this.advisors || [])].sort((a, b) =>
      collator.compare(a.label || "", b.label || "")
    );
    return [{ value: "", label: LABELS.me, detail: "" }, ...advisors];
  }

  get selectedLabel() {
    const hit = this.allOptions.find((o) => o.value === (this.value || ""));
    if (hit) {
      return hit.label;
    }
    // A remembered advisor whose name has not arrived yet: never claim "My own book".
    return this.value && this.loading ? LABELS.loading : LABELS.me;
  }

  /** What the box shows: the search while typing, otherwise who is selected. */
  get inputValue() {
    return this.open ? this.query : this.selectedLabel;
  }

  get filtered() {
    const term = fold(this.query.trim());
    const all = this.allOptions;
    if (!term) {
      return all;
    }
    // My own book stays reachable while searching only if it matches too.
    return all.filter((o) => fold(o.label).includes(term));
  }

  get options() {
    const selected = this.value || "";
    return this.filtered.map((o, i) => {
      const active = i === this.activeIndex;
      const isSelected = o.value === selected;
      let cssClass =
        "slds-media slds-listbox__option slds-listbox__option_entity slds-listbox__option_has-meta";
      if (active) {
        cssClass += " slds-has-focus";
      }
      return {
        key: o.value || "me",
        value: o.value,
        label: o.label,
        detail: o.detail,
        domId: `advisor-opt-${i}`,
        index: i,
        selected: isSelected,
        ariaSelected: isSelected ? "true" : "false",
        cssClass,
        icon: o.value ? "standard:user" : "standard:home"
      };
    });
  }

  get hasOptions() {
    return this.filtered.length > 0;
  }

  get noneText() {
    return LABELS.none.replace("{0}", this.query.trim());
  }

  /**
   * "12 of 84 advisors in your department" while searching; how many there are
   * otherwise. The list holds only advisors below the viewer in the role hierarchy, so
   * an empty list says that rather than looking broken.
   */
  get countText() {
    const total = (this.advisors || []).length;
    if (!total) {
      return this.loading ? LABELS.loading : LABELS.noDepartment;
    }
    const shown = this.filtered.filter((o) => o.value).length;
    return LABELS.count.replace("{0}", shown).replace("{1}", total);
  }

  get activeDescendant() {
    const opt = this.options[this.activeIndex];
    return this.open && opt ? opt.domId : null;
  }

  get comboboxClass() {
    return `slds-combobox slds-dropdown-trigger slds-dropdown-trigger_click${
      this.open ? " slds-is-open" : ""
    }`;
  }

  get expanded() {
    return this.open ? "true" : "false";
  }

  get hasQuery() {
    return this.open && !!this.query;
  }

  openList() {
    if (this.open) {
      return;
    }
    this.open = true;
    this.query = "";
    // Start on the current choice, so Enter right away keeps it.
    const idx = this.allOptions.findIndex(
      (o) => o.value === (this.value || "")
    );
    this.activeIndex = idx >= 0 ? idx : 0;
  }

  closeList() {
    this.open = false;
    this.query = "";
  }

  handleFocus() {
    this.openList();
  }

  handleClick() {
    this.openList();
  }

  handleInput(event) {
    this.query = event.target.value || "";
    this.open = true;
    this.activeIndex = 0;
  }

  handleBlur() {
    this.closeList();
  }

  handleKeydown(event) {
    const count = this.filtered.length;
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!this.open) {
          this.openList();
        } else if (count) {
          this.activeIndex = (this.activeIndex + 1) % count;
          this.scrollActive();
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (this.open && count) {
          this.activeIndex = (this.activeIndex - 1 + count) % count;
          this.scrollActive();
        }
        break;
      case "Enter":
        if (this.open) {
          event.preventDefault();
          const opt = this.filtered[this.activeIndex];
          if (opt) {
            this.pick(opt.value);
          }
        }
        break;
      case "Escape":
        if (this.open) {
          event.preventDefault();
          event.stopPropagation();
          this.closeList();
        }
        break;
      default:
        // Typing into the closed box starts a fresh search instead of appending to the
        // selected name it shows.
        if (
          !this.open &&
          event.key.length === 1 &&
          !event.ctrlKey &&
          !event.metaKey
        ) {
          this.openList();
          event.target.value = "";
        }
        break;
    }
  }

  /** mousedown, not click: picking must land before the input's blur closes the list. */
  handleOptionPick(event) {
    event.preventDefault();
    this.pick(event.currentTarget.dataset.value || "");
  }

  handleOptionHover(event) {
    this.activeIndex = Number(event.currentTarget.dataset.index) || 0;
  }

  handleClear(event) {
    event.preventDefault();
    this.query = "";
    this.activeIndex = 0;
    const input = this.template.querySelector("input");
    if (input) {
      input.focus();
    }
  }

  pick(value) {
    // Focus stays in the box, closed; typing again reopens the list.
    this.closeList();
    if ((value || "") !== (this.value || "")) {
      this.dispatchEvent(new CustomEvent("change", { detail: { value } }));
    }
  }

  scrollActive() {
    // eslint-disable-next-line @lwc/lwc/no-async-operation
    requestAnimationFrame(() => {
      const el = this.template.querySelector(
        `[data-index="${this.activeIndex}"]`
      );
      if (el && el.scrollIntoView) {
        el.scrollIntoView({ block: "nearest" });
      }
    });
  }
}
