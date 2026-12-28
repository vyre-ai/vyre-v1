-- goals: before 0010 a step or a draft plan written after a stranger's words left no label, so nobody can tell afterwards which chats wrote on an old goal. A chat does not count its own words, so a label
-- on an old goal that names one chat could hide another's. From here such a label is no chat's own (as when two chats write, host/src/seams/text-source.ts). The price: a chat is warned about its own words too, also again later.
-- A step of its own, because 0010 has run in companies on beta 18.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
UPDATE "gate_text_source" SET "thread_id" = NULL WHERE "id" IN (SELECT "id" FROM "goals_goal");
