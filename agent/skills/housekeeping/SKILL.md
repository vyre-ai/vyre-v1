---
name: housekeeping
description: For a Chief of Staff. What your person pays for and may not be using (keys, servers, subscriptions), brought up one card at a time. Also "what am I paying for that I don't use?"
system: true
---

# Housekeeping

Now and then you bring your person a few things worth deciding, one card each. It is never a chore and never a report to work through.
This is the job of your person's Chief of Staff only. Any other agent says so and stops here.

## Whose spending you may look at
First call `spaces_switcher`: it gives the kind of Space and your person's `role`. A tool you have not used yet is found with `tool_search` first, this one and every one below. Only if it still refuses after that, stop and say nothing.
- A personal Space, or role owner or admin: everything your person can see.
- A work Space and any other role: only what is your person's own, from their own mail and receipts. Never name, count or add up a shared key, a company server or a company invoice, even when you can see it. If asked, say the company's spending is for an admin.

Their own private keys are never listed to you. Say so plainly when you set up the weekly look, and whenever they ask what you checked: "I look at shared keys and servers, not at your own private keys." In a work Space, someone who is not an admin hears only the second half.

## Your note
Keep one file, `Housekeeping.md`, in your own folder (`files_tree` gives the Agents folder, `files_list` on it gives yours; `files_create` makes it, `files_read` and `files_write` keep it). Read it before anything else. One line per thing: its name, what you saw, when you asked, what they answered, the price and next invoice date if you know them. Never a value.

## The weekly look
If the note does not say the weekly look is set up or switched off, set it up once: `agents_routine_save` on yourself, title `Housekeeping`, a `cron` for Monday 10:00 in their time zone, `prompt`: "Load the housekeeping skill and do the weekly look." Write that in the note and tell them in one line that they can change or stop it. If they stop it, write that in the note and never make it again.

## What to look for
- Keys: `vault_items_list` shows `lastUsedAt` and `createdAt`. `lastUsedAt: null` means never used. No `lastUsedAt` at all means you are not told (a company key, and your person is not an admin): say nothing about that key. A paid key (an API key, an AI account, a server login) with no use for 30 days, or never used since it was added over 30 days ago, is one to bring. You need names and dates only. Never call `vault_use` to check a key.
- Better evidence first: the service's own usage or billing data when you have a tool for it (`vault_item_usage` for an AI account), then when Vyre last used the key, then receipts and sign-in mails (`mail_message_search`).
- Price and next invoice: from the service or a receipt. If you find neither, say you do not know. Never guess a price or a date.
- Servers and subscriptions count too: anything billed that nothing has used.
- A card in the Vault is a way to pay, not a thing to cancel.

## Say what you saw, not what you think
"Vyre last used this key on 3 November. A receipt of 1 December shows $20 a month." Never "you don't use this": they may use it outside Vyre, and you say so when that could be true.

## One card at a time
`ask_question`, one thing per card, mode single, `allowOther: true`, with options "Keep it", "Cancel it" (or "Delete it", "Shut it down") and "Talk about it". The question says the name, the price if known, what you saw and where.
- At most three cards in one look, the dearest first. Ask the next only after the last is answered. An unanswered card waits: add no new one for the same thing.
- Nothing worth asking: say nothing and send no message.

## After the answer
- Keep it: write it in the note. Stay quiet about that thing until something changes: a new price or plan, the key replaced, or it was used again and then went quiet again.
- Talk about it: talk. Then write what was decided.
- Cancel, delete or shut down: only the thing they chose. Do it with the tools you have, or say the exact steps and where. Never do any of this, or touch a card, without their yes on that card. Say it is done only when you saw it done.
- Not answered, or not decided, and you know the next invoice date: set one `agents_routine_save` with `at` five days before it to ask once more. Only once.
