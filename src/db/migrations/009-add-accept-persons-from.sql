-- Migration: add acceptPersonsFromPlaceIds to place_settings.
--
-- Until now, person sharing was unidirectional: Place A could add Place B
-- to sharePersonsWithPlaceIds without B's consent. This migration adds an
-- inbound consent column on the receiver side. A share is only honored at
-- read time when BOTH conditions hold:
--   - source A has target B in A.sharePersonsWithPlaceIds (outbound intent)
--   - target B has source A in B.acceptPersonsFromPlaceIds (inbound consent)
--
-- Backfill rule: every existing outbound share is auto-confirmed inbound,
-- so this migration does NOT retroactively hide data that was already
-- visible. New shares created from now on require explicit acceptance.

ALTER TABLE place_settings
ADD COLUMN IF NOT EXISTS "acceptPersonsFromPlaceIds" uuid[] NOT NULL DEFAULT '{}';

-- Backfill: for every (A, B) where A.sharePersonsWithPlaceIds contains B,
-- ensure B has A in acceptPersonsFromPlaceIds.
DO $$
DECLARE
  src record;
BEGIN
  FOR src IN
    SELECT "placeId", "sharePersonsWithPlaceIds"
    FROM place_settings
    WHERE array_length("sharePersonsWithPlaceIds", 1) IS NOT NULL
  LOOP
    UPDATE place_settings
    SET "acceptPersonsFromPlaceIds" = ARRAY(
      SELECT DISTINCT unnest(
        "acceptPersonsFromPlaceIds" || ARRAY[src."placeId"]::uuid[]
      )
    )
    WHERE "placeId" = ANY(src."sharePersonsWithPlaceIds");
  END LOOP;
END $$;
