-- Sales in-app reminders (plan 1.3, S4) and interim manual quotes (plan 1.4 part 0, S3/S8).
-- Separate from the admin notifications table and its type CHECK on purpose.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE public.sales_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_user_id uuid NOT NULL REFERENCES public.sales_users(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('follow_up_due', 'follow_up_overdue', 'quote_follow_up')),
  ref_type text NOT NULL CHECK (ref_type IN ('activity', 'quote')),
  ref_id uuid NOT NULL,
  title text NOT NULL CHECK (length(btrim(title)) BETWEEN 1 AND 300),
  body text CHECK (body IS NULL OR length(body) <= 1000),
  link text CHECK (link IS NULL OR (link LIKE '/sales%' AND length(link) <= 300)),
  due_at date,
  -- One row per reminder occasion; the cron upserts with ON CONFLICT DO NOTHING.
  dedupe_key text NOT NULL CHECK (length(dedupe_key) BETWEEN 3 AND 200),
  read_at timestamptz,
  resolved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sales_notifications_dedupe UNIQUE (sales_user_id, dedupe_key)
);
CREATE INDEX idx_sales_notifications_open
  ON public.sales_notifications (sales_user_id, created_at DESC) WHERE resolved_at IS NULL;
CREATE INDEX idx_sales_notifications_ref
  ON public.sales_notifications (ref_type, ref_id) WHERE resolved_at IS NULL;
ALTER TABLE public.sales_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sales_notifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.sales_notifications TO service_role;
COMMENT ON TABLE public.sales_notifications IS
  'Sales portal bell: follow-up and quote reminders per sales user. Written by the morning cron routes; resolved when the follow-up or quote gets a status.';

-- Interim quote log. When BINA quote sync lands, rows are matched by quote number into
-- bina_quote_id and manual entry is retired; no BINA table names are assumed here.
CREATE TABLE public.sales_quotes_manual (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sales_user_id uuid NOT NULL REFERENCES public.sales_users(id),
  client_ref text NOT NULL CHECK (length(client_ref) BETWEEN 3 AND 100),
  customer_code integer,
  local_client_id uuid,
  customer_name text NOT NULL CHECK (length(btrim(customer_name)) BETWEEN 1 AND 200),
  quote_no text CHECK (quote_no IS NULL OR length(btrim(quote_no)) BETWEEN 1 AND 40),
  description text CHECK (description IS NULL OR length(description) <= 500),
  amount numeric CHECK (amount IS NULL OR amount >= 0),
  currency text NOT NULL DEFAULT 'ILS' CHECK (currency ~ '^[A-Z]{3}$'),
  sent_on date NOT NULL,
  status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'won', 'lost')),
  status_changed_at timestamptz NOT NULL DEFAULT now(),
  lost_reason text CHECK (lost_reason IS NULL OR length(lost_reason) <= 300),
  snooze_until date,
  last_reminded_on date,
  note text CHECK (note IS NULL OR length(note) <= 1000),
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'bina')),
  bina_quote_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status = 'lost' OR lost_reason IS NULL)
);
CREATE INDEX idx_sales_quotes_manual_open ON public.sales_quotes_manual (sales_user_id, sent_on) WHERE status = 'sent';
CREATE INDEX idx_sales_quotes_manual_client ON public.sales_quotes_manual (client_ref, sent_on DESC);
CREATE INDEX idx_sales_quotes_manual_quote_no ON public.sales_quotes_manual (quote_no) WHERE quote_no IS NOT NULL;
CREATE TRIGGER sales_quotes_manual_set_updated_at BEFORE UPDATE ON public.sales_quotes_manual
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
ALTER TABLE public.sales_quotes_manual ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.sales_quotes_manual FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.sales_quotes_manual TO service_role;
COMMENT ON TABLE public.sales_quotes_manual IS
  'Quotes logged by reps until BINA quotes are synced. status sent = waiting for an answer; won = work came in; lost = not closed. Reminder cadence is applied in lib/sales/quote-cadence.ts.';
COMMIT;
NOTIFY pgrst, 'reload schema';
