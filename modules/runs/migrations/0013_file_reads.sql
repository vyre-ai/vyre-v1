-- The files a Run opened. Only somebody who may open every one of them is shown what its steps held.
CREATE TABLE IF NOT EXISTS "runs_file_reads" (
  "run_id" TEXT NOT NULL,
  "file_id" TEXT NOT NULL,
  PRIMARY KEY ("run_id", "file_id")
);
-- Runs from before: a step that was given a file and answered with rows or text read it.
INSERT OR IGNORE INTO "runs_file_reads" ("run_id", "file_id")
SELECT "run_id", json_extract("input_json", '$.fileId') FROM "runs_steps"
WHERE json_valid("input_json") AND json_valid("output_json")
  AND substr(json_extract("input_json", '$.fileId'), 1, 4) = 'fil_'
  AND (json_extract("output_json", '$.rows') IS NOT NULL OR json_extract("output_json", '$.row') IS NOT NULL OR json_extract("output_json", '$.text') IS NOT NULL);
