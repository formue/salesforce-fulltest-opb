/**
 * Which advisors a manager may "view as" in the Advisor 360 Cockpit: the users whose role
 * sits below the manager's own role in the role hierarchy.
 *
 * This is the same rule Salesforce sharing uses to give a manager access to their team's
 * records, so the advisors in the picker and the records the manager can actually read
 * agree. Peers in the manager's own role are not included, because the hierarchy does not
 * give a manager access to a peer's records either. A user with no role has no department.
 *
 * Kept apart from AdvisorCockpitScope (whose records) because this answers a different
 * question (whose book may I open), and both service entry points need it.
 */
public with sharing class AdvisorCockpitDepartment {
  /** Upper bound for the role read; the org has 64 roles. */
  private static final Integer ROLE_LIMIT = 5000;
  private static final String INTERNAL_ROLES = 'None';

  /** Read once per transaction: the picker and every read method ask for it. */
  private static Set<Id> cachedRoleIds;

  /**
   * Roles below the running user's role, at any depth. Empty when the user has no role.
   * @return the subordinate role Ids, never null
   */
  public static Set<Id> subordinateRoleIds() {
    if (cachedRoleIds == null) {
      Id ownRoleId = UserInfo.getUserRoleId();
      cachedRoleIds = ownRoleId == null
        ? new Set<Id>()
        : belowRole(ownRoleId, childrenByParent());
    }
    return cachedRoleIds;
  }

  /**
   * Whether a user sits in the running user's department.
   * @param userId the advisor requested in view-as
   * @return true only when that user's role is below the running user's role
   */
  public static Boolean isInDepartment(Id userId) {
    Set<Id> roleIds = subordinateRoleIds();
    if (userId == null || roleIds.isEmpty()) {
      return false;
    }
    List<User> users = [
      SELECT UserRoleId
      FROM User
      WHERE Id = :userId
      WITH USER_MODE
      LIMIT 1
    ];
    return !users.isEmpty() && roleIds.contains(users[0].UserRoleId);
  }

  /**
   * Every role under `rootRoleId`, walked breadth-first. The root itself is excluded, and
   * a role is visited once, so a malformed tree cannot loop.
   */
  @TestVisible
  private static Set<Id> belowRole(
    Id rootRoleId,
    Map<Id, List<Id>> childrenByParent
  ) {
    Set<Id> out = new Set<Id>();
    List<Id> frontier = new List<Id>{ rootRoleId };
    while (!frontier.isEmpty()) {
      List<Id> next = new List<Id>();
      for (Id parentId : frontier) {
        for (Id childId : childrenByParent.get(parentId) ?? new List<Id>()) {
          if (childId != rootRoleId && out.add(childId)) {
            next.add(childId);
          }
        }
      }
      frontier = next;
    }
    return out;
  }

  /** Internal roles grouped by parent. Portal roles never hold advisors. */
  private static Map<Id, List<Id>> childrenByParent() {
    Map<Id, List<Id>> out = new Map<Id, List<Id>>();
    for (UserRole r : [
      SELECT Id, ParentRoleId
      FROM UserRole
      WHERE ParentRoleId != NULL AND PortalType = :INTERNAL_ROLES
      WITH USER_MODE
      LIMIT :ROLE_LIMIT
    ]) {
      if (!out.containsKey(r.ParentRoleId)) {
        out.put(r.ParentRoleId, new List<Id>());
      }
      out.get(r.ParentRoleId).add(r.Id);
    }
    return out;
  }
}
