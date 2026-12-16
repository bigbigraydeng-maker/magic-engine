-- Social comment auto-reply — auto-answer mode (per client).
--
-- Until now the engine only replied by itself to greetings, fixed FAQ and plain
-- praise; every other comment waited for a person. This column lets a client's
-- Page be answered by the machine instead:
--
--   'off'      as before: greetings / FAQ / praise only, the rest waits for a
--              person; no private message is sent
--   'dry_run'  what 'off' replies to is still replied to exactly as in 'off';
--              for the comments 'off' leaves to a person, the answer is worked
--              out and stored on the comment's row, and nothing is sent
--   'live'     the machine replies publicly and sends one private message per
--              comment; complaints, refunds and booking changes still wait for
--              a person
--
-- Default 'off', so applying this changes nothing for any client.
-- No new table and no RLS change (the table's existing policy still applies).

ALTER TABLE public.social_comment_config
  ADD COLUMN IF NOT EXISTS auto_answer_mode text NOT NULL DEFAULT 'off';

DO $$ BEGIN
  ALTER TABLE public.social_comment_config
    ADD CONSTRAINT social_comment_config_auto_answer_mode_check
    CHECK (auto_answer_mode IN ('off', 'dry_run', 'live'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMENT ON COLUMN public.social_comment_config.auto_answer_mode IS
  'off = greetings/FAQ/praise only, no private message; dry_run = as off, plus the intended answer to everything else is stored and not sent; live = reply and send one private message (complaints, refunds, booking changes stay with a person)';
