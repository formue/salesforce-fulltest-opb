import { LightningElement, api } from "lwc";

/**
 * Jest stand-in for lightning/modal, which sfdx-lwc-jest does not stub. `open` is a mock
 * so tests can assert what a dialog was opened with and resolve it with a result;
 * `close` raises `modalclose` with the result, for tests of the modal itself.
 */
export default class LightningModal extends LightningElement {
  static open = jest.fn(() => Promise.resolve());

  @api label;
  @api size;
  @api description;
  @api disableClose = false;

  @api
  close(result) {
    this.dispatchEvent(new CustomEvent("modalclose", { detail: result }));
  }
}
