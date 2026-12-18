import { LightningElement, api } from "lwc";
import { recordKind, toneClass } from "c/cockpitFormat";

/**
 * The record's Salesforce object name ("Opportunity", "Person Account") as a soft badge in
 * that type's colour — the same colour the type has in every other tab. The words always
 * travel with the colour, so the type never rests on colour alone.
 */
export default class CockpitTypeBadge extends LightningElement {
  /** A cockpit record type: household, person, business, prospect, mandate, task, event. */
  @api type;

  get show() {
    return !!this.type;
  }

  get label() {
    return recordKind(this.type).label;
  }

  get badgeClass() {
    return `slds-badge c360-tone-badge c360-type ${toneClass(this.type)}`;
  }
}
