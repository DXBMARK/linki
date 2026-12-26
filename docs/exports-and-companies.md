# Exports and company links

## Export

**Export** is on Lists, on each list, on Contacts and on Companies. No selection is needed.

| Choice | What is in the file |
|---|---|
| Everyone on this list, Chosen lists | Every contact of those lists, each once |
| Selected contacts | The ticked rows |
| Filtered results | Every page of the current search and filters |
| All contacts, All companies | Everything. Test contacts only when **Include test contacts** is ticked |

- The number of records is shown before the download.
- **Excel (.xlsx)** keeps every value as text. **CSV** is UTF-8 with a byte-order mark, so Excel reads Arabic and accents, and a value that could run as a formula starts with an apostrophe.
- A downloaded contact CSV can be imported again: the column names match the import template.
- Candidate addresses and evidence come only from the email lookups of the signed-in operator.
- One file holds up to 20,000 records. Export a larger set list by list.
- Activity records who exported, when, the format and the number of records, never names or addresses.
- An export needs no enrichment, mailbox, Apollo key or LinkedIn session.

## Contacts and companies

Contacts that arrive from a list, a file or **New contact** are linked to their company at once when the name can only mean one company.

Contacts that were already there change only when a person asks: **Companies → Link contacts** shows a preview that writes nothing. Press the button to link, and **Undo** to take that step back. A company that somebody has edited since is kept.

Linki does not guess. These are left for a person:

- names that differ only by "Ltd", "LLC" or similar;
- words such as "Self-employed" or "Confidential";
- a company with the same name as the person;
- two different websites found for one name, or a domain that another company already has.

A website that an email lookup confirmed fills an empty company domain. A domain entered by a person is never replaced.

## Test data

A campaign marked as a test (**Campaigns**, the flask button) stays out of the Dashboard totals. Its contacts make no companies and are left out of "All contacts". Nothing is deleted.
