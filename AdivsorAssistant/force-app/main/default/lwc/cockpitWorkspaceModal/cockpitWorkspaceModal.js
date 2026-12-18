import { api } from "lwc";
import LightningModal from "lightning/modal";

/**
 * The cockpit in a full-size standard modal, opened from the button `advisorCockpit360`
 * shows in Modal mode. LightningModal brings the focus trap, Escape to close and focus
 * return to the button that opened it.
 *
 * Opening a record inside closes the modal with `{ pageReference }`; the component on the
 * page then navigates, so the record opens on the page behind rather than under the
 * dialog.
 */
export default class CockpitWorkspaceModal extends LightningModal {
  /** The heading, so screen readers announce what opened. */
  @api heading = "Advisor 360 Cockpit";

  handleLeave(event) {
    this.close({ pageReference: event.detail?.pageReference });
  }
}
