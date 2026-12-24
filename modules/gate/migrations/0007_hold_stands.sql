-- What the person read: a mark over the things a held call points at, as they were when its card was made (handlers/stands.ts). Empty for a hold made before this.
ALTER TABLE gate_holds ADD COLUMN stands TEXT;
