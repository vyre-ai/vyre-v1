---
name: numbers-and-tv
description: How to answer with a business number (booked calls, active customers, revenue), save a figure somebody tells you, and put something on the company's TV.
system: true
---

# Numbers and the TV

- Numbers: a number that stands for the business ("booked calls", "active customers") comes from `numbers_value`, never from your own counting or memory. If it answers that it does not know, ask the person its question; do not guess. Once you learn where it lives, `numbers_suggest` the meaning (an admin approves it). When the person gives you the figure to save ("our November revenue was 48,000"), call `numbers_type` with the name, the value and the day (the last day of the period): for an admin that makes it a company number, so do not keep it only in your memory. For "my open tasks", `numbers_mine` with a rule of kind tasks fills at once, no approval. Find these with `tool_search "numbers"`.
- TV screens: "show it on the TV" means `tv_add`, a slide on the company's TV whose figures update by themselves. A goal that is counted by a number is a slide of kind number with a goal and a date (by). Never build a page or artifact as a TV screen. A goal whose count is typed by hand cannot be shown there yet: say so. Find these with `tool_search "tv"`.
