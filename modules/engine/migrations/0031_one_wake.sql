-- Several messages that wait for one agent wake it once (DESIGN-AGENTS-2.0 part 4). The newest one's row carries the turn; folded_into on the others is the qseq of that row, in the same chat. They stand as consumed,
-- and get their picked and done times with it. Null: the row has a turn of its own.
ALTER TABLE engine_thread_queue ADD COLUMN folded_into INTEGER;
