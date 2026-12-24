-- Important notices first (owner 24-Dec): an approval waiting for this person stays on top of the bell until it is
-- decided, however many routine notices arrive after it; answers on revised rates and dates due within 7 days follow.
CREATE INDEX IF NOT EXISTS notifications_user_important_idx ON public.notifications (user_id, created_at DESC)
  WHERE type ~ '^(approval:|revised_rates:|contract_pending_approval$|invoice_pending_weekly$)|(expiry[a-z_]*|hearing):[0-7]$';

CREATE OR REPLACE FUNCTION public.my_important_notifications()
RETURNS SETOF public.notifications LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  WITH mine AS (
    SELECT n.* FROM public.notifications n
     WHERE n.user_id = (SELECT auth.uid()) AND n.created_at > now() - interval '60 days'
       AND n.type ~ '^(approval:|revised_rates:|contract_pending_approval$|invoice_pending_weekly$)|(expiry[a-z_]*|hearing):[0-7]$'
     ORDER BY n.created_at DESC LIMIT 300),
  ranked AS (
    SELECT m.id, m.created_at,
      CASE
        WHEN m.type LIKE 'approval:%' AND m.title LIKE 'Approval needed:%' THEN
          CASE WHEN r.status = 'pending' THEN CASE WHEN m.type LIKE 'approval:contract%' THEN 1 ELSE 2 END END
        WHEN m.read_at IS NOT NULL THEN NULL
        WHEN m.type ~ ':[0-7]$' THEN CASE WHEN m.created_at > now() - interval '3 days' THEN 4 END
        WHEN m.created_at > now() - interval '7 days' THEN 3
      END AS rank,
      -- One line per request even when it was sent again at a later step.
      row_number() OVER (PARTITION BY CASE WHEN m.type LIKE 'approval:%' THEN m.entity_id ELSE m.id::text END ORDER BY m.created_at DESC) AS rn
    FROM mine m LEFT JOIN public.approval_requests r ON m.type LIKE 'approval:%' AND r.id::text = m.entity_id)
  SELECT n.* FROM ranked k JOIN public.notifications n ON n.id = k.id
   WHERE k.rank IS NOT NULL AND k.rn = 1
   ORDER BY k.rank, k.created_at DESC LIMIT 30;
$$;
REVOKE ALL ON FUNCTION public.my_important_notifications() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_important_notifications() TO authenticated;

-- Notification page by category: per notice type, how many (new / all, last 60 days) and the latest three.
CREATE OR REPLACE FUNCTION public.my_notification_types(_done boolean DEFAULT false)
RETURNS TABLE(type text, total bigint, unread bigint, recent jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public' AS $$
  WITH r AS MATERIALIZED (
    SELECT n.type, n.id, n.created_at, n.read_at,
      row_number() OVER (PARTITION BY n.type, (n.read_at IS NOT NULL) ORDER BY n.created_at DESC) AS rn
    FROM public.notifications n WHERE n.user_id = (SELECT auth.uid()) AND n.created_at > now() - interval '60 days'),
  c AS (SELECT r.type, count(*) AS total, count(*) FILTER (WHERE r.read_at IS NULL) AS unread FROM r GROUP BY r.type),
  t AS MATERIALIZED (SELECT r.id FROM r WHERE r.rn <= 3 AND (r.read_at IS NOT NULL) = _done),
  l AS (SELECT x.type, jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) AS recent
          FROM t JOIN public.notifications x ON x.id = t.id GROUP BY x.type)
  SELECT c.type, c.total, c.unread, coalesce(l.recent, '[]'::jsonb) FROM c LEFT JOIN l ON l.type = c.type;
$$;
REVOKE ALL ON FUNCTION public.my_notification_types(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_notification_types(boolean) TO authenticated;
