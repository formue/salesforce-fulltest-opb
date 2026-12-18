import { LightningElement, api } from "lwc";

/**
 * One empty state for every list and section in the cockpit: a small SLDS illustration,
 * a short title, an optional line, and an optional action ("+ New", "Log call").
 *
 * Three drawings, picked by meaning rather than by place: `nodata` (nothing here yet),
 * `done` (nothing left to do — a good state, not a gap) and `search` (filters hid
 * everything). The strokes and fills use the SLDS illustration classes, so they follow
 * the theme and dark mode.
 *
 * Raises `emptyaction` when the action is pressed; the host decides what it does.
 */
export default class CockpitEmptyState extends LightningElement {
  /** `nodata` (default), `done` or `search`. */
  @api illustration = "nodata";
  /** The one short line that says what is empty. */
  @api heading;
  /** Optional second line: why it is empty, or what to do. */
  @api body;
  /** Optional button text; with it set, pressing it raises `emptyaction`. */
  @api actionLabel;
  /** Optional icon for the button, e.g. `utility:add`. */
  @api actionIcon;
  /** `inline` lays the drawing beside the text, for short cards. */
  @api layout = "stacked";

  get isDone() {
    return this.illustration === "done";
  }

  get isSearch() {
    return this.illustration === "search";
  }

  get rootClass() {
    return `slds-illustration slds-illustration_small c360-empty c360-empty_${
      this.layout === "inline" ? "inline" : "stacked"
    }`;
  }

  handleAction() {
    this.dispatchEvent(new CustomEvent("emptyaction"));
  }
}
