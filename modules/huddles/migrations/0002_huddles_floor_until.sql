-- huddles: when the audio an agent sent will have finished playing. An agent's voice is sent whole and played by each device, so the floor is held until then and given up by the next call that looks at it
-- (no timer in the server). A person's floor has none: it lasts while they speak. Comments carry no semicolons.
ALTER TABLE "huddles_huddle" ADD COLUMN "floorUntil" INTEGER;
