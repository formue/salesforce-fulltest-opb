/**
 * Shared setup and helpers for the AdvisorCockpitService test classes.
 *
 * makeAdvisors() creates two advisors in sibling roles under one branch role, with
 * Advisor_Cockpit_User assigned and the org's trigger bypass set. Each test class
 * calls it from its own @TestSetup. The rest builds households, members and activity.
 */
@IsTest
public class AdvisorCockpitServiceTestKit {
  public static final String HOUSEHOLD_RT = 'IndustriesHousehold';
  public static final String ALIAS_PRIMARY = 'cpkA';
  public static final String ALIAS_SECOND = 'cpkB';
  public static final String ROLE_TOP = 'Cockpit_Test_Branch';
  public static final String ROLE_A = 'Cockpit_Test_Advisor_A';
  public static final String ROLE_B = 'Cockpit_Test_Advisor_B';
  /** Appended to the role DeveloperNames, which are unique org-wide. */
  private static final String ROLE_SUFFIX =
    '_' + String.valueOf(Math.abs(Crypto.getRandomInteger()));

  public static final String BUSINESS_RT = 'IndustriesBusiness';
  public static final String PERSON_RT = 'PersonAccount';
  /** The FSC licence real advisors hold. Without it every FinServ__ object is hidden. */
  private static final String FSC_LICENCE = 'FinServ_FinancialServicesCloudStandardPsl';

  public static Id householdRecordTypeId() {
    return accountRecordTypeId(HOUSEHOLD_RT);
  }

  /**
   * Account record type by developer name. Tests always set one: the advisor's default
   * Account record type in this org is Household, so an account inserted without one
   * becomes a household and trips the household-only validation rules.
   */
  public static Id accountRecordTypeId(String developerName) {
    return Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName()
      .get(developerName)
      .getRecordTypeId();
  }

  /**
   * Two advisors, created once. User and PermissionSetAssignment inserts each fire org
   * automation (the User trigger and FF_FeatureAssignmentAutomation) that is slow enough
   * in this sandbox to wedge the async test queue when repeated per test method, so they
   * are created once here and looked up by alias.
   */
  public static void makeAdvisors() {
    // The bypass also covers the org's role-history trigger, which fires on the role
    // assignments below, so it is set first.
    AdvisorCockpitTestFactory.bypassTriggersForRunningUser();

    // A small department: one manager role with the two advisors in sibling roles under
    // it. Siblings cannot see each other's records through the hierarchy, exactly as
    // two role-less users could not, so the sharing every other test relies on is kept.
    UserRole top = new UserRole(
      Name = 'Cockpit Test Branch',
      DeveloperName = ROLE_TOP + ROLE_SUFFIX
    );
    insert top;
    Map<String, UserRole> advisorRoles = new Map<String, UserRole>{
      ALIAS_PRIMARY => new UserRole(
        Name = 'Cockpit Test Advisor A',
        DeveloperName = ROLE_A + ROLE_SUFFIX,
        ParentRoleId = top.Id
      ),
      ALIAS_SECOND => new UserRole(
        Name = 'Cockpit Test Advisor B',
        DeveloperName = ROLE_B + ROLE_SUFFIX,
        ParentRoleId = top.Id
      )
    };
    insert advisorRoles.values();

    Profile p = [SELECT Id FROM Profile WHERE Name = 'Standard User' LIMIT 1];
    List<User> users = new List<User>();
    for (String alias : new List<String>{ ALIAS_PRIMARY, ALIAS_SECOND }) {
      users.add(
        new User(
          Alias = alias,
          UserRoleId = advisorRoles.get(alias).Id,
          Email = alias + '@cockpit.test',
          EmailEncodingKey = 'UTF-8',
          LastName = 'Cockpit ' + alias,
          LanguageLocaleKey = 'en_US',
          LocaleSidKey = 'en_US',
          ProfileId = p.Id,
          TimeZoneSidKey = 'Europe/Oslo',
          // Most tests insert their data inside System.runAs(advisor), and the org's
          // trigger bypass is read for the running user, so the advisors carry it too.
          Bypass_Triggers__c = AdvisorCockpitTestFactory.TRIGGER_BYPASS,
          Username = alias + DateTime.now().getTime() + '@cockpit.test.invalid'
        )
      );
    }
    insert users;

    // Real advisors hold the FSC permission set licence. Without it the FinServ__
    // objects (financial accounts, assets) do not exist for the user, and any
    // WITH USER_MODE query on them fails as an unsupported sObject type.
    PermissionSetLicense fsc = [
      SELECT Id
      FROM PermissionSetLicense
      WHERE DeveloperName = :FSC_LICENCE
      LIMIT 1
    ];
    List<PermissionSetLicenseAssign> licences = new List<PermissionSetLicenseAssign>();
    for (User u : users) {
      licences.add(
        new PermissionSetLicenseAssign(
          AssigneeId = u.Id,
          PermissionSetLicenseId = fsc.Id
        )
      );
    }
    insert licences;

    // The service queries WITH USER_MODE, so it fails closed without FLS on the fields
    // it reads. Granting the real permission set means these tests also prove the
    // permission set is complete: miss a field and the tests fail, not the advisors.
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
  }

  /**
   * Moves a test user to another test role. Setup DML: call before any Account DML.
   * The role was created in @TestSetup with a random suffix, so it is found by prefix.
   */
  public static void moveToRole(Id userId, String roleDeveloperName) {
    String pattern = roleDeveloperName + '\\_%';
    UserRole r = [
      SELECT Id
      FROM UserRole
      WHERE DeveloperName LIKE :pattern
      ORDER BY LastModifiedDate DESC
      LIMIT 1
    ];
    update new User(Id = userId, UserRoleId = r.Id);
  }

  /** Grants the view-as permission set. Setup DML: call before any Account DML. */
  public static void grantManager(Id userId) {
    PermissionSet manager = [
      SELECT Id
      FROM PermissionSet
      WHERE Name = 'Advisor_Cockpit_Manager'
      LIMIT 1
    ];
    insert new PermissionSetAssignment(
      AssigneeId = userId,
      PermissionSetId = manager.Id
    );
  }

  public static User advisor() {
    return [SELECT Id FROM User WHERE Alias = :ALIAS_PRIMARY LIMIT 1];
  }

  public static User secondAdvisor() {
    return [SELECT Id FROM User WHERE Alias = :ALIAS_SECOND LIMIT 1];
  }

  public static Account household(String name, Id ownerId) {
    return new Account(
      Name = name,
      RecordTypeId = householdRecordTypeId(),
      OwnerId = ownerId
    );
  }

  /**
   * A business account member linked to its household by the RelatedHouseholdAccount__c
   * edge, the way companies are linked in this org.
   */
  public static Account member(String name, Id householdId, Id ownerId) {
    return new Account(
      Name = name,
      RecordTypeId = accountRecordTypeId(BUSINESS_RT),
      RelatedHouseholdAccount__c = householdId,
      OwnerId = ownerId
    );
  }

  /**
   * A person account member linked by the ACR primary-group edge instead — the
   * FSC-standard path, and the one carrying 43,364 rows in this org. The relation uses
   * the person account's own contact, because the org's ContactCannotBeAssociatedToHousehold
   * rule forbids a Contact sitting directly on a household. The two edges are exercised
   * separately because either alone is incomplete.
   */
  public static Account acrMember(String name, Id householdId, Id ownerId) {
    Account m = new Account(
      LastName = name,
      RecordTypeId = accountRecordTypeId(PERSON_RT),
      OwnerId = ownerId
    );
    insert m;
    Id contactId = [SELECT PersonContactId FROM Account WHERE Id = :m.Id]
    .PersonContactId;
    insert new AccountContactRelation(
      AccountId = householdId,
      ContactId = contactId,
      FinServ__PrimaryGroup__c = true
    );
    return m;
  }

  /** A logged call. A plain task (subtype Task) is work, not contact, so it is a Call. */
  public static Task completedTask(Id whatId, Date d) {
    return new Task(
      WhatId = whatId,
      Subject = 'Call',
      Status = 'Completed',
      ActivityDate = d,
      TaskSubtype = 'Call'
    );
  }

  public static Task plainTask(Id whatId, Date d) {
    return new Task(
      WhatId = whatId,
      Subject = 'GDPR consent',
      Status = 'Completed',
      ActivityDate = d,
      TaskSubtype = 'Task'
    );
  }

  public static Event pastEvent(Id whatId, Date d) {
    return new Event(
      WhatId = whatId,
      Subject = 'Meeting',
      ActivityDate = d,
      DurationInMinutes = 60,
      StartDateTime = Datetime.newInstance(d, Time.newInstance(9, 0, 0, 0))
    );
  }

  /** The rows of Household 360's list in Mine scope, every recency, in display order. */
  public static List<AdvisorCockpitService.UnifiedRow> householdList() {
    return AdvisorCockpitService.getUnifiedList(
        'mine',
        null,
        'household',
        null,
        null
      )
      .rows;
  }

  /** The same rows keyed by household. */
  public static Map<Id, AdvisorCockpitService.UnifiedRow> households() {
    Map<Id, AdvisorCockpitService.UnifiedRow> m = new Map<Id, AdvisorCockpitService.UnifiedRow>();
    for (AdvisorCockpitService.UnifiedRow r : householdList()) {
      m.put((Id) r.id, r);
    }
    return m;
  }
}
