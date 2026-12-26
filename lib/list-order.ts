/** The people of a list: the newest import first, each import in the order of its file. People of one import share a second, so the time alone leaves them in any order. */
export const LIST_ORDER = "ORDER BY t.created_at DESC, t.rowid";
