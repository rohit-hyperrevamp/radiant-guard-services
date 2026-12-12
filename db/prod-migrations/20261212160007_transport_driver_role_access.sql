-- Fix the driver data leak in Access Control data: the "transport" role (held
-- by the drivers) granted the whole Transport module, so every driver could
-- read every fleet expense, FASTag login and insurance. Drivers now work only
-- through their own self-service (own expenses / trips / tolls / requests).
-- The Transport Manager keeps full access through his own employee-level
-- Access Control row; give any other transport-role manager the same there.
UPDATE public.role_permissions
   SET can_view=false, can_edit=false, can_delete=false, can_approve=false
 WHERE role_key='transport' AND module_key='vehicles';
