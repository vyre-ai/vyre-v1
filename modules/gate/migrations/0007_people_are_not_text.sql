-- Something that arrives from outside used to label the person it was about too, so an agent working for the owner of a new company had every chat marked. A label an agent's own writing left on a person stays.
DELETE FROM "gate_text_source" WHERE "source" LIKE 'outside:%' AND "id" LIKE 'usr\_%' ESCAPE '\';
