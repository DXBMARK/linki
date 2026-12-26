// Campaigns that only tried something out. Their records stay where they are, for the evidence, but the overall numbers are about
// real outreach. Somebody who chooses the test campaign or its list on the dashboard still sees its own numbers.

const TEST_RUNS = "SELECT r.id FROM runs r JOIN workflows w ON w.id = r.workflow_id WHERE w.is_test = 1";
/** For a row of `logs`. */
export const NOT_A_TEST_LOG = `(run_id IS NULL OR run_id NOT IN (${TEST_RUNS}))`;
/** For a row with a `list_id`: a list is part of a test when test campaigns are the only ones that ever used it. */
export const NOT_A_TEST_LIST = "list_id NOT IN (SELECT r.list_id FROM runs r JOIN workflows w ON w.id = r.workflow_id WHERE r.list_id IS NOT NULL GROUP BY r.list_id HAVING MIN(w.is_test) = 1)";
