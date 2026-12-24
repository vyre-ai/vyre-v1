-- What an agent had read when it wrote a fact or a page (read-words.ts), and for whom. An agent in another chat may only bring those words to people who can open all of it. A resource with no id is kept as an empty text.
CREATE TABLE IF NOT EXISTS "memory_read" (
  "kind" TEXT NOT NULL,
  "id" TEXT NOT NULL,
  "resource_type" TEXT NOT NULL,
  "resource_id" TEXT NOT NULL,
  "person" TEXT NOT NULL,
  PRIMARY KEY ("kind", "id", "resource_type", "resource_id", "person")
);
