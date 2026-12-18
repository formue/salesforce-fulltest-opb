/**
 * The real ActivityHistories read in AdvisorCockpitActivity, on its own.
 *
 * Kept apart on purpose. In test context an ActivityHistories subquery can crash inside
 * Salesforce (UNKNOWN_EXCEPTION, java.lang.AssertionError "Shouldn't reach this point").
 * If it does, only this class fails, and the rest of the cockpit's tests and coverage are
 * unaffected. The logic built on the read is tested in the other cockpit test classes.
 */
@IsTest
private class AdvisorCockpitActivityArchiveTest {
  @TestSetup
  static void bypassTriggers() {
    AdvisorCockpitTestFactory.bypassTriggersForRunningUser();
  }

  @IsTest
  static void shouldReadActivityHistories_ForRecentAndLatestContact() {
    Account withActivity = new Account(Name = 'Archive Read');
    Account without = new Account(Name = 'No Activity');
    insert new List<Account>{ withActivity, without };
    insert new Task(
      WhatId = withActivity.Id,
      Subject = 'Review call',
      Status = 'Completed',
      ActivityDate = Date.today().addDays(-12),
      TaskSubtype = 'Call'
    );
    AdvisorCockpitActivity.readArchive = true;

    Test.startTest();
    Map<Id, List<AdvisorCockpitActivity.Item>> recent = AdvisorCockpitActivity.recent(
      new Set<Id>{ withActivity.Id, without.Id },
      10
    );
    Map<Id, AdvisorCockpitActivity.Item> latest = AdvisorCockpitActivity.latestContact(
      new Set<Id>{ withActivity.Id, without.Id },
      new Set<String>{ 'Customer Call' }
    );
    Test.stopTest();

    Assert.areEqual(1, recent.get(withActivity.Id).size());
    AdvisorCockpitActivity.Item item = recent.get(withActivity.Id)[0];
    Assert.areEqual('Review call', item.subject);
    Assert.areEqual(Date.today().addDays(-12), item.activityDate);
    Assert.isTrue(item.isTask);
    Assert.areEqual('Archive Read', item.parentName);
    Assert.areEqual(
      Date.today().addDays(-12),
      latest.get(withActivity.Id).activityDate
    );
    Assert.isFalse(
      recent.containsKey(without.Id),
      'An account with no activity is skipped.'
    );
  }
}
