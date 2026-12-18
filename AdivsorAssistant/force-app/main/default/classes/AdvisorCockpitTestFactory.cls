/**
 * Test data for the Advisor 360 Cockpit tests: advisors with the cockpit permission set,
 * households, members, opportunities and team rows.
 *
 * Records are returned unsaved unless the method name says `insert`, so a test can set
 * extra fields and insert in bulk.
 */
@IsTest
public class AdvisorCockpitTestFactory {
  public static final String HOUSEHOLD_RT = 'IndustriesHousehold';
  public static final String TEAM_ROLE = 'Advisor';

  /**
   * Active Standard User advisors, one per alias, with Advisor_Cockpit_User assigned.
   * The service reads WITH USER_MODE, so granting the real permission set also proves it
   * is complete.
   */
  public static List<User> insertAdvisors(List<String> aliases) {
    Profile p = [SELECT Id FROM Profile WHERE Name = 'Standard User' LIMIT 1];
    List<User> users = new List<User>();
    for (String alias : aliases) {
      users.add(
        new User(
          Alias = alias,
          Email = alias + '@cockpit.test',
          EmailEncodingKey = 'UTF-8',
          LastName = 'Cockpit ' + alias,
          LanguageLocaleKey = 'en_US',
          LocaleSidKey = 'en_US',
          ProfileId = p.Id,
          TimeZoneSidKey = 'Europe/Oslo',
          // Tests may insert inside System.runAs(advisor); the bypass is per running user.
          Bypass_Triggers__c = TRIGGER_BYPASS,
          Username = alias + DateTime.now().getTime() + '@cockpit.test.invalid'
        )
      );
    }
    insert users;

    PermissionSet ps = [
      SELECT Id
      FROM PermissionSet
      WHERE Name = 'Advisor_Cockpit_User'
      LIMIT 1
    ];
    List<PermissionSetAssignment> psas = new List<PermissionSetAssignment>();
    for (User u : users) {
      psas.add(
        new PermissionSetAssignment(AssigneeId = u.Id, PermissionSetId = ps.Id)
      );
    }
    insert psas;
    return users;
  }

  /** A test user made in setup, found again by alias (setup Ids do not survive). */
  public static User advisorByAlias(String alias) {
    return [SELECT Id FROM User WHERE Alias = :alias LIMIT 1];
  }

  public static final String LOADER_ALIAS = 'cpLoad';

  /**
   * The org's own triggers skip themselves for a user listed in Bypass_Triggers__c
   * (GlobalUtility.canTriggerApexTrigger re-reads it in tests). Account inserts never
   * finish in tests otherwise, so test data is inserted as this user.
   */
  public static final String TRIGGER_BYPASS = 'AccountTrigger;ContactTrigger;AccountTeamMemberShadowTrigger;BlockRoleHistoryTampering';

  /**
   * Sets the trigger bypass on the user running the tests, for tests that insert data
   * outside System.runAs. Call from @TestSetup: the change is rolled back with the test
   * data, and a User update there cannot collide with Account DML (MIXED_DML_OPERATION).
   */
  public static void bypassTriggersForRunningUser() {
    update new User(
      Id = UserInfo.getUserId(),
      Bypass_Triggers__c = TRIGGER_BYPASS
    );
  }

  /** The user that inserts test data, with the org's trigger bypass set. */
  public static User insertDataLoader() {
    Profile p = [
      SELECT Id
      FROM Profile
      WHERE Name = 'System Administrator'
      LIMIT 1
    ];
    User u = new User(
      Alias = LOADER_ALIAS,
      Email = LOADER_ALIAS + '@cockpit.test',
      EmailEncodingKey = 'UTF-8',
      LastName = 'Cockpit loader',
      LanguageLocaleKey = 'en_US',
      LocaleSidKey = 'en_US',
      ProfileId = p.Id,
      TimeZoneSidKey = 'Europe/Oslo',
      Bypass_Triggers__c = TRIGGER_BYPASS,
      Username = LOADER_ALIAS +
        DateTime.now().getTime() +
        '@cockpit.test.invalid'
    );
    insert u;
    return u;
  }

  /** The user that inserts test data, with the org's Account trigger bypass set. */
  public static User dataLoader() {
    return advisorByAlias(LOADER_ALIAS);
  }

  /** An unsaved household account (IndustriesHousehold record type). */
  public static Account household(String name, Id ownerId) {
    return new Account(
      Name = name,
      RecordTypeId = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName()
        .get(HOUSEHOLD_RT)
        .getRecordTypeId(),
      OwnerId = ownerId
    );
  }

  /** `count` unsaved households named `prefix 0`, `prefix 1` and so on. */
  public static List<Account> households(
    String prefix,
    Integer count,
    Id ownerId
  ) {
    List<Account> out = new List<Account>();
    for (Integer i = 0; i < count; i++) {
      out.add(household(prefix + ' ' + i, ownerId));
    }
    return out;
  }

  /** A member linked to its household by the RelatedHouseholdAccount__c edge. */
  public static Account member(String name, Id householdId, Id ownerId) {
    return new Account(
      Name = name,
      RelatedHouseholdAccount__c = householdId,
      OwnerId = ownerId
    );
  }

  /** An account team row giving read access, as the org's own team rows do. */
  public static AccountTeamMember accountTeamRow(
    Id accountId,
    Id userId,
    String role
  ) {
    return new AccountTeamMember(
      AccountId = accountId,
      UserId = userId,
      TeamMemberRole = role,
      AccountAccessLevel = 'Read',
      OpportunityAccessLevel = 'None',
      CaseAccessLevel = 'None'
    );
  }

  /** First open stage, read once per transaction so bulk builders stay at one query. */
  private static String firstOpenStage;

  /** Every test deal's amount unless a test sets its own: the org requires one on create. */
  public static final Decimal DEFAULT_AMOUNT = 100000;

  /**
   * An open opportunity; the stage is read from the org rather than hard-coded. It
   * carries DEFAULT_AMOUNT, because the org's automation rejects a new opportunity
   * without an Amount ("The Amount field is required when creating an Opportunity").
   */
  public static Opportunity openOpportunity(
    String name,
    Id accountId,
    Id ownerId
  ) {
    if (firstOpenStage == null) {
      firstOpenStage = [
        SELECT ApiName
        FROM OpportunityStage
        WHERE IsActive = TRUE AND IsClosed = FALSE
        ORDER BY SortOrder
        LIMIT 1
      ]
      .ApiName;
    }
    return new Opportunity(
      Name = name,
      AccountId = accountId,
      OwnerId = ownerId,
      StageName = firstOpenStage,
      CloseDate = Date.today().addDays(30),
      Amount = DEFAULT_AMOUNT
    );
  }

  /** An unsaved opportunity team row: `userId` on the deal in `role`. */
  public static OpportunityTeamMember opportunityTeamRow(
    Id opportunityId,
    Id userId,
    String role
  ) {
    return new OpportunityTeamMember(
      OpportunityId = opportunityId,
      UserId = userId,
      TeamMemberRole = role,
      OpportunityAccessLevel = 'Read'
    );
  }
}
