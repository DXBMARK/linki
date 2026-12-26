import assert from "node:assert/strict";
import test from "node:test";
import { splitQuoted, subjectRoot } from "../lib/email/letter.ts";

test("the subject is compared without the marks of an answer", () => {
  for (const subject of ["Hello Ada", "Re: Hello Ada", "RE: re: Hello  Ada", "AW: Hello Ada", "Fwd: Hello Ada", "Re[2]: Hello Ada", " رد: Hello Ada"]) assert.equal(subjectRoot(subject), "hello ada", subject);
  assert.equal(subjectRoot("Regarding: Hello"), "regarding: hello"); assert.equal(subjectRoot("Re:"), "");
});
test("quoted letters are told apart from the new words", () => {
  const cut = (own, quoted) => assert.deepEqual(splitQuoted(`${own}\n\n${quoted}\n`), { own, quoted });
  cut("Yes please.", "On Fri, 26 Dec 2026 at 19:33, DXB <info@example.invalid> wrote:\n> Hello,\n>\n> Bye");
  cut("Yes.", "On Friday, 26 December 2026 at 19:33:12 GMT+4, a very long name\n<info@example.invalid> wrote:\n\n> Hello");
  cut("Ja.", "Am 26.12.2026 um 19:33 schrieb Info <info@example.invalid>:\n> Hallo");
  cut("Sure.", "________________________________\nFrom: Info <info@example.invalid>\nSent: 26 December 2026 19:33\nTo: Ada\nSubject: Hello\n\nHello,");
  cut("Sure.", "-----Original Message-----\nFrom: Info\n\nHello,");
  cut("Fine.", "> one\n> two");
  cut("نعم.", "في 12 ديسمبر 2026 كتب Info <info@example.invalid>:\n\nمرحبا");
});
test("nothing a person wrote is hidden", () => {
  for (const text of [
    "Just words, nothing quoted.", "> only a quote\n> and more",
    "See below.\n\n---------- Forwarded message ---------\nFrom: Jobs <jobs@example.invalid>\nDate: Fri, 27 Nov 2026\nSubject: A job\n\nText",
    "My answers:\n\nOn Fri, 26 Dec 2026 at 19:33, Info <info@example.invalid> wrote:\n> When?\nOn Monday.\n> Where?\nHere.",
    "Thanks.\n\nOn pricing, my colleague wrote these questions:\n\nWhat does it cost?",
    "On Monday I wrote to them.\nThey said no.",
  ]) assert.deepEqual(splitQuoted(text), { own: text, quoted: "" });
  assert.deepEqual(splitQuoted(""), { own: "", quoted: "" });
});
