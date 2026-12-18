/**
 * The cockpit's door to the Household AI Summary.
 *
 * Deliberately thin. A Lightning component cannot start an autolaunched flow on its own,
 * so this class does that and nothing more: it checks the household is visible to the
 * running user, starts Household_AI_Summary_Generate, and hands back what the flow
 * returns. The flow runs the prompt template; the template grounds itself through the
 * Household_AI_Summary_Data prompt flow. No prompt is built or called from Apex, so the
 * prompt, its data and its model stay editable in Prompt Builder and Flow Builder.
 *
 * Not cacheable: every press of the button is an explicit request for a fresh summary.
 */
public with sharing class AdvisorCockpitSummaryService {
  @TestVisible
  private static final String FLOW_NAME = 'Household_AI_Summary_Generate';

  /** Lets tests stand in for the flow, which would otherwise call the model. */
  @TestVisible
  private static Map<String, Object> stubbedFlowOutputs;

  /**
   * Generates the AI briefing for one household and returns the template's JSON
   * (headline, health, sections, next steps). Throws a readable AuraHandledException when
   * the household is missing or not visible, or when the flow or the model fails.
   */
  @AuraEnabled
  public static String generateHouseholdSummary(String householdId) {
    Id hhId = toAccountId(householdId);
    if (hhId == null) {
      throw failure('Choose a household first.');
    }
    // The flow runs with sharing but without field-level checks, so confirm in user mode
    // that this user may see the household before anything is read on their behalf.
    Integer visible = [
      SELECT COUNT()
      FROM Account
      WHERE Id = :hhId
      WITH USER_MODE
    ];
    if (visible == 0) {
      throw failure('This household is no longer available.');
    }

    Map<String, Object> out;
    try {
      out = runFlow(hhId);
    } catch (Exception e) {
      throw failure('The summary could not be generated: ' + e.getMessage());
    }

    String error = (String) out.get('errorMessage');
    if (String.isNotBlank(error)) {
      throw failure('The summary could not be generated: ' + error);
    }
    String summary = (String) out.get('summary');
    if (String.isBlank(summary)) {
      throw failure('The AI returned an empty summary. Try again in a moment.');
    }
    return summary;
  }

  private static Map<String, Object> runFlow(Id hhId) {
    if (Test.isRunningTest() && stubbedFlowOutputs != null) {
      return stubbedFlowOutputs;
    }
    Flow.Interview interview = Flow.Interview.createInterview(
      FLOW_NAME,
      new Map<String, Object>{ 'householdId' => String.valueOf(hhId) }
    );
    interview.start();
    return new Map<String, Object>{
      'summary' => interview.getVariableValue('summary'),
      'errorMessage' => interview.getVariableValue('errorMessage')
    };
  }

  @TestVisible
  private static Id toAccountId(String raw) {
    if (String.isBlank(raw)) {
      return null;
    }
    try {
      Id candidate = (Id) raw.trim();
      return candidate.getSobjectType() == Account.SObjectType
        ? candidate
        : null;
    } catch (Exception e) {
      return null;
    }
  }

  /** An AuraHandledException whose message survives to the component and to tests. */
  private static AuraHandledException failure(String message) {
    AuraHandledException e = new AuraHandledException(message);
    e.setMessage(message);
    return e;
  }
}
