import { LightningElement, api } from "lwc";

const ICON = {
  household: "utility:groups",
  person: "utility:user",
  company: "utility:company",
  lead: "utility:lead",
  opportunity: "utility:opportunity"
};

let uid = 0;

/**
 * "Linked to": a required one-tap choice of the household or one of its members, for the
 * cockpit's write dialogs. Native radios under the chips, so arrow keys, Tab and screen
 * readers behave as they would on any radio group — nothing to re-implement.
 */
export default class CockpitLinkPicker extends LightningElement {
  // Lets a dialog focus the picker itself and land on its first radio.
  static delegatesFocus = true;

  /** The group label, read by screen readers. */
  @api label = "Linked to";
  /** The choices: [{ value, label, kind, detail }], kind picking the icon. */
  @api options = [];
  /** The chosen record Id. */
  @api value;
  /** Locks the choice, e.g. while the dialog saves. */
  @api disabled = false;
  /** Marks the group as missing a required choice. */
  @api invalid = false;

  // One radio-group name per instance, so two dialogs never share a group.
  groupName = `c360-link-${++uid}`;

  get items() {
    return (this.options || []).map((o) => {
      const checked = o.id === this.value;
      return {
        key: o.id,
        id: o.id,
        label: o.label,
        icon: ICON[o.kind] || ICON.person,
        checked,
        cssClass: checked ? "c360-link c360-link_on" : "c360-link"
      };
    });
  }

  get fieldsetClass() {
    return this.invalid ? "c360-links c360-links_invalid" : "c360-links";
  }

  handleChange(event) {
    this.dispatchEvent(
      new CustomEvent("change", { detail: { value: event.target.value } })
    );
  }
}
