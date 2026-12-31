-- An answer the person pressed in a chat that nothing from outside ever came into: it counts as their own word on their own computer. Judged when it is pressed, so what is read afterwards does not change it.
ALTER TABLE engine_pressed_message ADD COLUMN own INTEGER NOT NULL DEFAULT 0;
