-- goals: which goals are in a folder that is not theirs alone. A goal made its folder when the folder is not older than the goal, the note about it came right after, and no other goal wrote such a note earlier.
-- A step of its own and not part of the tables a test makes, because it reads the folders of Files.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
INSERT OR IGNORE INTO "goals_folder_move" ("goal_id", "folder_id", "took")
  SELECT "id", "folder_id", "took" FROM (
    SELECT x."id", x."folder_id", COUNT(*) OVER (PARTITION BY x."folder_id") AS "n",
      CASE WHEN x."folder_at" < x."created_at" OR x."noted" > x."folder_at" + 60000
        OR ROW_NUMBER() OVER (PARTITION BY x."folder_id" ORDER BY x."noted" IS NULL, x."noted", x."created_at", x."id") > 1 THEN 1 ELSE 0 END AS "took"
    FROM (
      SELECT g."id", g."folder_id", g."created_at", f."created_at" AS "folder_at",
        (SELECT MIN(a."at") FROM "goals_activity" a WHERE a."goal_id" = g."id" AND a."kind" = 'folder' AND a."ref" = g."folder_id") AS "noted"
      FROM "goals_goal" g JOIN "files_folder" f ON f."id" = g."folder_id"
    ) x
  ) WHERE "n" > 1 OR "took" = 1;
