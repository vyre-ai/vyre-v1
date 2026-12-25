-- The pages sessions.import_folder wrote from a folder on the owner's computer, with the version it left each at. A page that has another version now was changed in Vyre since, and one with another id is not the page the import made,
-- so bringing the folder in again leaves it as it is. No words of a page are kept here. "source" is the name of the file, without keys: the file finds its own page by it when others look the same.
CREATE TABLE IF NOT EXISTS "import_folder_page" (
  "spaceId" TEXT NOT NULL,
  "owner" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "pageId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "at" INTEGER NOT NULL,
  PRIMARY KEY("spaceId", "owner", "projectId", "title")
);
