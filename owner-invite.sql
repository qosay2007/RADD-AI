create table if not exists radd.owner_invites(token text primary key,email text not null,expires timestamptz not null);
revoke all on radd.owner_invites from public,radd_tenant;
grant select,delete on radd.owner_invites to radd_service;
create or replace function radd.issue_owner_invite(owner_email text) returns text language plpgsql security invoker set search_path=pg_catalog,radd as $$
declare code text=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','');begin
 if exists(select 1 from accounts where role='admin') then raise exception 'Owner already exists';end if;
 if owner_email not like '%@%.%' then raise exception 'Valid owner email required';end if;
 delete from owner_invites where expires<=now() or email=lower(trim(owner_email));
 insert into owner_invites values(encode(sha256(convert_to(code,'UTF8')),'hex'),lower(trim(owner_email)),now()+interval '15 minutes');
 return 'https://radd-ai.onrender.com/setup#'||code;
end$$;
revoke all on function radd.issue_owner_invite(text) from public,radd_tenant,radd_service;
