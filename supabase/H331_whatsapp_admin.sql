-- H331: hub.whatsapp.admin — edit the stores' public WhatsApp business profile
-- (About, description, email, address, websites). Agents keep view + reply only.
insert into permissions (code, module, description) values
  ('hub.whatsapp.admin', 'hub', 'Edit the stores'' WhatsApp business profile')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
 where r.name in ('Super Administrator', 'Administrator') and p.code = 'hub.whatsapp.admin'
   and not exists (select 1 from role_permissions rp where rp.role_id = r.id and rp.permission_id = p.id);
