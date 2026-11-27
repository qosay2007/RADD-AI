do $$begin
 if not exists (select 1 from pg_roles where rolname='radd_tenant') then create role radd_tenant nologin; end if;
 execute format('grant radd_tenant to %I',current_user);
end$$;
grant usage on schema radd to radd_tenant;
grant usage,select on all sequences in schema radd to radd_tenant;
grant select on plans,config,industry_templates to radd_tenant;
grant select,insert,update,delete on tenants,records,payments,invoices,chats,messages,usage,numbers,team_notes,accounts,sessions,resets,audit to radd_tenant;
create or replace function radd.scope() returns uuid language sql stable as $$ select nullif(current_setting('radd.tenant',true),'')::uuid $$;
do $$declare tab text; predicate text;begin
 for tab,predicate in select * from (values
 ('tenants','id=radd.scope()'),('accounts','id=radd.scope() or employer=radd.scope()'),
 ('payments','tenant=radd.scope()'),('records','tenant=radd.scope()'),('numbers','tenant=radd.scope()'),
 ('invoices','tenant=radd.scope()'),('chats','tenant=radd.scope()'),('usage','tenant=radd.scope()'),
 ('messages','exists(select 1 from radd.chats c where c.id=chat and c.tenant=radd.scope())'),
 ('team_notes','exists(select 1 from radd.records r where r.id=ticket and r.tenant=radd.scope())'),
 ('sessions','uid in(select id from radd.accounts where id=radd.scope() or employer=radd.scope())'),
 ('resets','uid in(select id from radd.accounts where id=radd.scope() or employer=radd.scope())'),
 ('audit','actor=radd.scope()')) as policies(tab,predicate) loop
 execute format('alter table %I enable row level security',tab);
 execute format('drop policy if exists tenant_isolation on %I',tab);
 execute format('create policy tenant_isolation on %I to radd_tenant using (%s) with check (%s)',tab,predicate,predicate);
 end loop;
end$$;
