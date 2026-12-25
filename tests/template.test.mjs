// The preview must show what the email will say: the company saved on the contact, linked to a company record or not.
import test from "node:test";
import assert from "node:assert/strict";
import { contactForTemplate, renderTemplate } from "../lib/template.ts";

const saved = { first_name: "Amelia", last_name: "Hart", full_name: "Amelia Hart", title: "Investment Director", company: "Alder & Finch Property" };
const body = "Hello {{first_name}}, how is {{company}}?";
for (const [name, linked] of [["no linked company", null], ["a linked company record", { id: "c1", name: "Alder & Finch Holdings" }]])
  test(`the preview reads like the email with ${name}`, () => {
    const answered = { ...saved, company: linked, company_name: saved.company, lists: [] };
    assert.equal(renderTemplate(body, contactForTemplate(answered)), renderTemplate(body, saved));
    assert.equal(renderTemplate(body, contactForTemplate(answered)), "Hello Amelia, how is Alder & Finch Property?");
  });
test("a contact without a company leaves the word out, never a record", () => {
  assert.equal(renderTemplate("At {{company}}.", contactForTemplate({ first_name: "Rowan", company: { id: "c1" }, company_name: null })), "At .");
});
