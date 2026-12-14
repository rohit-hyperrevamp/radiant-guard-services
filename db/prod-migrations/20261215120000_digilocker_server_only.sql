-- DigiLocker sessions hold Aadhaar profiles: only the server key reads/writes them now
-- (surepass.functions.ts, owner check on started_by). Apply after that code is live.
DROP POLICY IF EXISTS "Authenticated staff manage digilocker sessions" ON public.digilocker_sessions;
REVOKE ALL ON public.digilocker_sessions FROM anon, authenticated;
GRANT ALL ON public.digilocker_sessions TO service_role;
