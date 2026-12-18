/**
 * The flow itself calls the model, which Apex tests cannot do, so these tests stub the
 * flow's outputs and prove the parts this class owns: input checks, the visibility gate,
 * and how a flow-reported failure or an empty answer reaches the component.
 */
@IsTest
private class AdvisorCockpitSummaryServiceTest {
  private static final String HOUSEHOLD_RT = 'IndustriesHousehold';

  @TestSetup
  static void bypassOrgTriggers() {
    AdvisorCockpitTestFactory.bypassTriggersForRunningUser();
  }

  private static Id insertHousehold() {
    Account hh = new Account(
      Name = 'Summary Test Household',
      RecordTypeId = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName()
        .get(HOUSEHOLD_RT)
        .getRecordTypeId()
    );
    insert hh;
    return hh.Id;
  }

  private static String messageOf(String householdId) {
    try {
      AdvisorCockpitSummaryService.generateHouseholdSummary(householdId);
    } catch (AuraHandledException e) {
      return e.getMessage();
    }
    return null;
  }

  @IsTest
  static void blankOrForeignIdsAreRejectedBeforeAnyRead() {
    Assert.areEqual('Choose a household first.', messageOf(null));
    Assert.areEqual('Choose a household first.', messageOf('  '));
    Assert.areEqual('Choose a household first.', messageOf('not-an-id'));
    // A User Id is a valid Id, but not a household.
    Assert.areEqual(
      'Choose a household first.',
      messageOf(UserInfo.getUserId())
    );
  }

  @IsTest
  static void returnsTheFlowsSummary() {
    Id hhId = insertHousehold();
    AdvisorCockpitSummaryService.stubbedFlowOutputs = new Map<String, Object>{
      'summary' => '{"headline":"All good"}'
    };
    Test.startTest();
    String summary = AdvisorCockpitSummaryService.generateHouseholdSummary(
      hhId
    );
    Test.stopTest();
    Assert.areEqual('{"headline":"All good"}', summary);
  }

  @IsTest
  static void aFlowReportedFailureReachesTheComponent() {
    Id hhId = insertHousehold();
    AdvisorCockpitSummaryService.stubbedFlowOutputs = new Map<String, Object>{
      'errorMessage' => 'Model unavailable'
    };
    String message = messageOf(hhId);
    Assert.isTrue(
      message.endsWith('Model unavailable'),
      'The flow fault message should be passed on, got: ' + message
    );
  }

  @IsTest
  static void anEmptyAnswerIsAFailureNotABlankCard() {
    Id hhId = insertHousehold();
    AdvisorCockpitSummaryService.stubbedFlowOutputs = new Map<String, Object>{
      'summary' => ''
    };
    Assert.areEqual(
      'The AI returned an empty summary. Try again in a moment.',
      messageOf(hhId)
    );
  }

  @IsTest
  static void aDeletedHouseholdIsReportedAsGone() {
    Id hhId = insertHousehold();
    delete new Account(Id = hhId);
    Assert.areEqual('This household is no longer available.', messageOf(hhId));
  }
}
