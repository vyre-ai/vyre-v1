-- Re-key the engine's saved sessions from (thread, agent, person, driver) to (thread, agent, driver): one agent has one session in a thread, whoever wrote to it (DESIGN-threads-data B.5).
-- Per (thread, agent, driver) the newest row stays, and on a tie the one written last. The others' session ids are dropped on purpose: a session is a cache and the thread's own log is the memory.
-- Queued turns are not touched here: a queued turn keeps its asker, only the session is shared. engine_compactions and engine_agent_state are already keyed by (thread, agent).
-- The person column stays, empty and outside the key: 1.0 names it in every read and write of this table, so without it no agent would answer after an update that is taken back.
-- It names only the columns both shapes have, so running it again over the new table copies it onto itself and changes nothing. The first statement makes the old table when no session was ever saved.
-- Statements are split on semicolons and comment lines are dropped, so comments carry no semicolons.
CREATE TABLE IF NOT EXISTS engine_cli_sessions (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL DEFAULT '', driver TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, person, driver));
CREATE TABLE IF NOT EXISTS engine_cli_sessions_rekey (thread_id TEXT NOT NULL, agent_id TEXT NOT NULL, person TEXT NOT NULL DEFAULT '', driver TEXT NOT NULL, session_id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (thread_id, agent_id, driver));
INSERT OR REPLACE INTO engine_cli_sessions_rekey (thread_id, agent_id, driver, session_id, at) SELECT thread_id, agent_id, driver, session_id, at FROM engine_cli_sessions ORDER BY at, rowid;
DROP TABLE engine_cli_sessions;
ALTER TABLE engine_cli_sessions_rekey RENAME TO engine_cli_sessions;
