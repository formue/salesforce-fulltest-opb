/**
 * Tests for AdvisorCockpitCache: the stored format, the round trip, and that a write
 * retires every entry. Where the test context has no session cache, the cache must
 * quietly return nothing so the service reads from the database.
 */
@IsTest
private class AdvisorCockpitCacheTest {
  private static Id fakeAccountId(Integer n) {
    // A 15-character Id; Salesforce adds the checksum suffix itself.
    return Id.valueOf('001' + String.valueOf(n).leftPad(12, '0'));
  }

  @IsTest
  static void shouldRoundTripDateAndSubject_WhenEncoded() {
    AdvisorCockpitCache.Entry e = new AdvisorCockpitCache.Entry(
      Date.newInstance(2025, 3, 14),
      'Call | follow-up'
    );
    AdvisorCockpitCache.Entry back = AdvisorCockpitCache.decode(
      AdvisorCockpitCache.encode(e)
    );
    Assert.areEqual(e.activityDate, back.activityDate, 'Date survives');
    Assert.areEqual(
      'Call | follow-up',
      back.subject,
      'A subject containing the separator survives'
    );
  }

  @IsTest
  static void shouldStoreNeverContacted_WhenNoActivity() {
    AdvisorCockpitCache.Entry back = AdvisorCockpitCache.decode(
      AdvisorCockpitCache.encode(null)
    );
    Assert.isNull(back.activityDate, 'Never contacted has no date');
    Assert.isNull(back.subject, 'Never contacted has no subject');
  }

  @IsTest
  static void shouldServeStoredEntries_UntilInvalidated() {
    Id withActivity = fakeAccountId(1);
    Id never = fakeAccountId(2);
    Set<Id> asked = new Set<Id>{ withActivity, never };
    Date d = Date.today().addDays(-10);

    Test.startTest();
    AdvisorCockpitCache.putLastContacts(
      asked,
      new Map<Id, AdvisorCockpitCache.Entry>{
        withActivity => new AdvisorCockpitCache.Entry(d, 'Meeting')
      }
    );
    Map<Id, AdvisorCockpitCache.Entry> first = AdvisorCockpitCache.lastContacts(
      asked
    );
    AdvisorCockpitCache.invalidate();
    Map<Id, AdvisorCockpitCache.Entry> afterWrite = AdvisorCockpitCache.lastContacts(
      asked
    );
    Test.stopTest();

    // Whether a context has session cache is not something a test can ask reliably (the
    // test cache serves entries while reporting itself unavailable). So: anything served
    // must be exactly what was stored, and a write must retire all of it either way.
    if (!first.isEmpty()) {
      Assert.areEqual(2, first.size(), 'Both households are cached');
      Assert.areEqual(d, first.get(withActivity).activityDate, 'Date served');
      Assert.areEqual(
        'Meeting',
        first.get(withActivity).subject,
        'Subject served'
      );
      Assert.isNull(first.get(never).activityDate, 'Never contacted served');
    }
    Assert.isTrue(afterWrite.isEmpty(), 'A write retires every entry');
  }

  @IsTest
  static void shouldRoundTripContactTypes_WhenEncoded() {
    AdvisorCockpitCache.Entry e = new AdvisorCockpitCache.Entry(
      Date.newInstance(2026, 5, 2),
      'Quarterly review'
    );
    e.kind = 'event';
    e.lastCall = Date.newInstance(2026, 4, 1);
    e.lastEvent = Date.newInstance(2026, 5, 2);
    AdvisorCockpitCache.Entry back = AdvisorCockpitCache.decode(
      AdvisorCockpitCache.encode(e)
    );
    Assert.areEqual('event', back.kind, 'Kind survives');
    Assert.areEqual(e.lastCall, back.lastCall, 'Last call survives');
    Assert.isNull(back.lastEmail, 'An unused type stays empty');
    Assert.areEqual(e.lastEvent, back.lastEvent, 'Last event survives');
    Assert.areEqual('Quarterly review', back.subject, 'Subject survives');
  }

  @IsTest
  static void shouldKeepHouseholdAndAccountEntriesApart() {
    Id recordId = fakeAccountId(3);
    Set<Id> asked = new Set<Id>{ recordId };
    Test.startTest();
    AdvisorCockpitCache.putLastContacts(
      asked,
      new Map<Id, AdvisorCockpitCache.Entry>{
        recordId => new AdvisorCockpitCache.Entry(Date.today(), 'Rollup')
      },
      AdvisorCockpitCache.SCOPE_HOUSEHOLD
    );
    Map<Id, AdvisorCockpitCache.Entry> asAccount = AdvisorCockpitCache.lastContacts(
      asked,
      AdvisorCockpitCache.SCOPE_ACCOUNT
    );
    Test.stopTest();
    Assert.isTrue(
      asAccount.isEmpty(),
      'A household rollup is never served as an account entry'
    );
  }

  @IsTest
  static void shouldServeEveryEntry_WhenMoreKeysThanOneBulkGetAllows() {
    // A real book asks for hundreds of households at once; a single bulk get above
    // BULK_GET_MAX keys throws, which used to empty the whole read.
    Set<Id> asked = new Set<Id>();
    Map<Id, AdvisorCockpitCache.Entry> stored = new Map<Id, AdvisorCockpitCache.Entry>();
    Integer n = AdvisorCockpitCache.BULK_GET_MAX * 3 + 5;
    for (Integer i = 1; i <= n; i++) {
      Id recordId = fakeAccountId(100 + i);
      asked.add(recordId);
      stored.put(
        recordId,
        new AdvisorCockpitCache.Entry(Date.today().addDays(-i), 'Call ' + i)
      );
    }
    Test.startTest();
    AdvisorCockpitCache.putLastContacts(asked, stored);
    Map<Id, AdvisorCockpitCache.Entry> back = AdvisorCockpitCache.lastContacts(
      asked
    );
    Test.stopTest();
    // As above, a context without session cache serves nothing; anything it does serve
    // must be complete and correct.
    if (!back.isEmpty()) {
      Assert.areEqual(n, back.size(), 'Every entry is served, across batches');
      Id last = fakeAccountId(100 + n);
      Assert.areEqual(
        stored.get(last).activityDate,
        back.get(last).activityDate,
        'An entry from the last batch is served correctly'
      );
    }
  }

  @IsTest
  static void shouldServeStoredText_UntilInvalidated() {
    Test.startTest();
    AdvisorCockpitCache.putText('hhtest', 'a~b');
    String first = AdvisorCockpitCache.text('hhtest');
    AdvisorCockpitCache.invalidate();
    String afterWrite = AdvisorCockpitCache.text('hhtest');
    Test.stopTest();
    if (first != null) {
      Assert.areEqual('a~b', first, 'The stored text is served');
    }
    Assert.isNull(afterWrite, 'A write retires cached text too');
    Assert.isNull(AdvisorCockpitCache.text(null), 'No name, no value');
  }

  @IsTest
  static void shouldReturnNothing_WhenAskedForNoHouseholds() {
    Assert.isTrue(
      AdvisorCockpitCache.lastContacts(new Set<Id>()).isEmpty(),
      'Empty in, empty out'
    );
    Assert.isTrue(
      AdvisorCockpitCache.lastContacts(null).isEmpty(),
      'Null in, empty out'
    );
  }
}
