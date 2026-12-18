import { LightningElement, api } from "lwc";
import { trapTab } from "c/cockpitFormat";

const LABELS = {
  title: "Leave the cockpit?",
  bodyPrefix: "Opening",
  bodySuffix:
    "takes you out of this view. Opening it in a new tab keeps the cockpit where it is.",
  newTab: "Open in new tab",
  here: "Open here",
  cancel: "Cancel",
  close: "Close",
  remember: "Remember my choice",
  rememberHelp: "You can change it later under Settings in the control bar."
};

/**
 * Confirms before navigation takes the advisor out of the cockpit — once. "Remember my
 * choice" (checked by default) stores the answer, and the container stops asking.
 *
 * Deliberately not a LightningModal: this is a small, always-asked confirmation, and an
 * inline dialog keeps it fully testable and keeps focus handling in one place.
 */
export default class CockpitNavConfirm extends LightningElement {
  /** The thing being opened, named so the prompt is about a record, not an abstraction. */
  @api recordLabel;
  /** Whether the "Open in new tab / Open here" dialog is showing. */
  @api open = false;
  /** Checked by default: most advisors want to answer this once. */
  remember = true;

  get labels() {
    return LABELS;
  }

  get bodyText() {
    const name = this.recordLabel || "this record";
    return `${LABELS.bodyPrefix} ${name} ${LABELS.bodySuffix}`;
  }

  renderedCallback() {
    if (!this.open || this._focused) {
      this._focused = this.open ? this._focused : false;
      return;
    }
    // A dialog that appears without focus is invisible to a keyboard user.
    const first = this.template.querySelector(".c360-modal__primary");
    if (first) {
      first.focus();
      this._focused = true;
    }
  }

  emit(choice) {
    this.dispatchEvent(
      new CustomEvent("choose", {
        detail: { choice, remember: choice !== "cancel" && this.remember }
      })
    );
  }

  handleRemember(event) {
    this.remember = event.target.checked;
  }

  handleNewTab() {
    this.emit("newtab");
  }

  handleHere() {
    this.emit("here");
  }

  handleCancel() {
    this.emit("cancel");
  }

  /** Escape must always get you out of a confirmation; Tab must stay inside it. */
  handleKeydown(event) {
    if (event.key === "Escape") {
      event.stopPropagation();
      this.emit("cancel");
      return;
    }
    if (event.key === "Tab") {
      trapTab(this.template, event);
    }
  }
}
