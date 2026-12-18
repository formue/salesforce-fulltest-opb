const { jestConfig } = require("@salesforce/sfdx-lwc-jest/config");

module.exports = {
  ...jestConfig,
  moduleNameMapper: {
    ...(jestConfig.moduleNameMapper || {}),
    // CSS-only shared module (no .js), which the LWC resolver cannot find on its own.
    "^c/cockpitTone$":
      "<rootDir>/force-app/main/default/lwc/cockpitTone/cockpitTone.css",
    // sfdx-lwc-jest ships no stub for LightningModal.
    "^lightning/modal$":
      "<rootDir>/force-app/test/jest-mocks/lightning/modal.js"
  },
  modulePathIgnorePatterns: ["<rootDir>/.localdevserver"]
};
