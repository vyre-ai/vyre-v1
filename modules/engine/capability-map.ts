// What an agent can reach beyond the tools it is shown, by kind, in the stable section of every turn. The tools are many (about 1,900) and only a few are listed; the rest are found with tool_search.
// A model that does not know a kind of tool exists searches by guess, or says Vyre can not do it. This names the kinds by how their tools begin, so it finds the right one with its first search.
// Keep it under 450 tokens. Every name and beginning here must be real (modules/engine/tests/capability-map.test.ts).
export const CAPABILITY_MAP = [
  "What you can reach. Call a listed tool directly. Vyre holds many more: find one with tool_search, then call what it returns (with use_tool when you have that and the tool is not in your list). The kinds, by how their names begin:",
  "- Mail and calendar: mail_, inbox_ (inbox_send_options says which mailbox or number to send from), calendar_, google_calendar_, ms_calendar_, bookings_, email_builder_.",
  "- Meetings and calls: meetings_, zoom_, telephony_, transcript_search.",
  "- Records (people, companies, deals, tables): records_, schema_, views_, contacts_.",
  "- Files and documents: files_, sheets_, changesets_, documents_, esign_, artifact_publish.",
  "- Work: tasks_, task_, goals_, projects_, automations_, runs_, scheduler_, forms_, journeys_.",
  "- What the Space knows: search_query, memory_, notes_, read_link.",
  "- Chat and helpers: chat_, channels_, threads_, message_person, crew_, handoff, agents_, skills_, plugins_.",
  "- Show it: open_tab opens a file, page, task or project beside the chat.",
  "- People and access: people_status, members_, access_, notifications_.",
  "- Secrets: vault_. Money: stripe_. Connections: connections_, connectors_, sources_, import_, providers_.",
  "- Browser, computer and code: chrome_, screen_, terminal_, computer_, computers_, runbooks_, git_, github_, sites_, portal_.",
  "Without asking: reading, and changes inside Vyre. May wait for a person: sending, posting, publishing, pushing, paying. gate_rules_list shows the rules.",
  "A list tool returns ids and names; read one with its get tool. Never say Vyre can not do something before you searched. If you lack a right, say which one and who can give it.",
].join("\n");
