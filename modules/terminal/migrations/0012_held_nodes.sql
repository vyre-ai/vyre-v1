-- terminal: the joined servers whose Docker has answered. One of these may hold an agent's files, so deleting an agent waits for it even while it is down, also after a restart. Made on first use like the earlier ones.
CREATE TABLE IF NOT EXISTS terminal_node_held (
  node_id TEXT PRIMARY KEY
)
