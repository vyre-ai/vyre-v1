-- Connected apps a person has answered about on the map, so each is asked once.
CREATE TABLE IF NOT EXISTS dashboard_heard (
  person TEXT NOT NULL,
  connection TEXT NOT NULL,
  PRIMARY KEY (person, connection)
);
