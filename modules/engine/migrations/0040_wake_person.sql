-- Waiting work from before each wake named its person was written on whoever started the chat. In a chat where others asked too that may be the wrong person, so it names nobody: it does not run, and the chat says to ask again.
UPDATE engine_thread_queue SET from_principal = ''
WHERE kind = 'wake' AND routine = 0 AND state = 'queued'
  AND (about LIKE 'answer:%' OR about LIKE 'review:%' OR about LIKE 'task:%' OR about LIKE 'goal:%' OR about LIKE 'job:%' OR about LIKE 'unblock:%')
  AND EXISTS (SELECT 1 FROM engine_thread_queue AS other WHERE other.thread_id = engine_thread_queue.thread_id AND other.from_principal LIKE 'usr%' AND other.from_principal <> engine_thread_queue.from_principal);
