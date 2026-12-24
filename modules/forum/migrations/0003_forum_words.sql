-- forum: the words of every post, so the few posts that match a message are found among all of them, not only the newest. Posts are never changed or removed.
CREATE VIRTUAL TABLE IF NOT EXISTS forum_words USING fts5(body, post_id UNINDEXED, root_id UNINDEXED, tokenize = "unicode61 remove_diacritics 0 categories 'L* M* N* Co'");
INSERT INTO forum_words (body, post_id, root_id) SELECT body, id, root_id FROM forum_post WHERE id NOT IN (SELECT post_id FROM forum_words);
CREATE TRIGGER IF NOT EXISTS forum_words_new AFTER INSERT ON forum_post BEGIN INSERT INTO forum_words (body, post_id, root_id) VALUES (new.body, new.id, new.root_id); END;
