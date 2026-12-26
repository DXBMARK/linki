import { NOT_A_TEST_LIST } from "./test-campaigns.ts";

// A test contact is one that is on a list, and only on lists that were used by test campaigns.
export const TEST_CONTACTS = `SELECT target_id FROM list_targets GROUP BY target_id
  HAVING target_id NOT IN (SELECT target_id FROM list_targets WHERE ${NOT_A_TEST_LIST})`;
