-- Create the demo users first: Authentication -> Users -> Add user -> Create new user
-- (demo-mig-staff@example.com and demo-mig-viewer@example.com, "Auto confirm user" on). Then run this.
-- Only the staff user becomes staff; the viewer stays a signed-in user without access.
insert into mig_private.staff (user_id, display_name)
select id, 'IT lead (sample)' from auth.users where email = 'demo-mig-staff@example.com'
on conflict (user_id) do update set display_name = excluded.display_name;

select s.display_name, u.email from mig_private.staff s join auth.users u on u.id = s.user_id;
