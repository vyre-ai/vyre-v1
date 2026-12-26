---
name: forms
description: Collect answers from people outside the Space. When a Vyre form fits, when a site with its own form is better, how to build and publish one, and where the answers go.
system: true
---

# Forms

A Vyre form writes straight into a list, so it is the first choice for collecting answers.

## Which one
- Use a Vyre form when the answers belong in a list: a lead, an intake, a survey, a booking. You get consent text, rate limits, one-use links and attribution with no server.
- Build a site with its own form when the form is one part of a larger page or app, or needs logic a form cannot hold. Send its answers to a list with `records_create` from your own backend.

## Build
0. Only a Team Space can publish a form. When `forms_publish` says it does not work in this Space, tell the person that first, before you make a list or a form, and ask if a draft is still of use. A Team Space is a separate place: a draft made here does not move there and has to be made again.
1. The answers need a record type. `schema_describe` to find one, or make one first.
2. `forms_create` on that record type. Every input maps to a field.
3. `forms_fields_set` chooses Ask, Show or Hide for each field, prefill keys and steps. `forms_design_set` sets the look, conditional logic and thank-you page. `forms_update` sets the name, match rule, consent text and limits.
   On a draft you choose the fields freely. `forms_design_set` and `forms_update` ask the person each time, so call each once, with everything in it, and only when the form needs it.
4. Show the person the form as a visitor would see it. `forms_publish` is outward: call it when they asked for the form to be published, and say who can open it and what the consent text is. Ask only when the audience is not clear. It returns the link and an embed.

## Where answers go
- Each answer is a record of that type, with the source "link holder". `forms_submissions` lists them. `forms_survey_results` sums a survey. `forms_attribution_get` says where a person came from.
- An answer with the same email as one record updates that record. A form that does not ask for the email makes a new record every time, also when the same person answers twice. When that matters, ask for the email too, or set the match rule in `forms_update` to a field the form asks for, such as the phone number. It matches only when it is written the same way.
- To act on an answer, make an automation with the form_submit trigger. The run reads the answers as `{{trigger.record.<field>}}` and the record id as `{{trigger.recordId}}`. Find step kinds with `automations_steps_list`.
- A link for one person that asks only what is missing: `forms_link_create`. `forms_link_revoke` ends it. Inside an automation the same is the "Make a form link" step (`forms.link_create`); a later email step reads its address as `{{steps.<id>.out.url}}`.
- Bookings: `bookings_page_create`, then `bookings_list`.

## Addresses
On a name.vyre.run address a form lives at `https://name.vyre.run/p/forms/<slug>`. On the Space's own domain it lives at `/f/<slug>`. Publish gives the right one. Give the person the link it returns, never one you composed.
`forms_unpublish` closes a form.
