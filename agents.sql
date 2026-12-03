create table if not exists radd.agents (
 id uuid primary key,
 tenant uuid not null references radd.tenants(id) on delete cascade,
 name text not null check (length(name) between 1 and 200),
 dialect text not null check (length(dialect) between 1 and 200),
 tone text not null check (length(tone) between 1 and 200),
 knowledge text not null check (length(knowledge)<=16000),
 enabled boolean not null default false,
 unique (tenant,id)
);
create table if not exists radd.meta_channels (
 id uuid primary key,
 tenant uuid not null,
 agent uuid not null,
 platform text not null check (platform in ('whatsapp','instagram','facebook')),
 asset text not null check (asset ~ '^[0-9]{1,32}$'),
 token bytea not null,
 unique (platform,asset),
 unique (tenant,id),
 foreign key (tenant,agent) references radd.agents(tenant,id) on delete cascade
);
create table if not exists radd.meta_inbox (
 id bigint generated always as identity primary key,
 tenant uuid not null,
 channel uuid not null,
 sender text not null,
 external_id text not null,
 body text not null,
 received timestamptz not null,
 status text not null default 'queued' check (status in ('queued','processing','sent','skipped','failed')),
 started timestamptz,
 answer text,
 unique(channel,external_id),
 foreign key (tenant,channel) references radd.meta_channels(tenant,id) on delete cascade
);
create index if not exists meta_channels_agent_idx on radd.meta_channels(tenant,agent);
create index if not exists meta_inbox_tenant_idx on radd.meta_inbox(tenant,channel,id desc);
create index if not exists meta_inbox_sender_idx on radd.meta_inbox(channel,sender,id desc);
create index if not exists meta_inbox_work_idx on radd.meta_inbox(status,id) where status in ('queued','processing');

revoke all on radd.agents,radd.meta_channels,radd.meta_inbox from public;
grant select,insert,update,delete on radd.agents,radd.meta_channels to radd_tenant;
grant select on radd.meta_inbox to radd_tenant;

do $$ declare tab text; client_role text; begin
 foreach client_role in array array['anon','authenticated'] loop
  if exists(select 1 from pg_roles where rolname=client_role) then
   execute format('revoke all on radd.agents,radd.meta_channels,radd.meta_inbox from %I',client_role);
  end if;
 end loop;
 foreach tab in array array['agents','meta_channels','meta_inbox'] loop
  execute format('alter table radd.%I enable row level security',tab);
  if not exists(select 1 from pg_policies where schemaname='radd' and tablename=tab and policyname='tenant_isolation') then
   execute format('create policy tenant_isolation on radd.%I to radd_tenant using (tenant=radd.scope()) with check (tenant=radd.scope())',tab);
  end if;
 end loop;
 if exists(select 1 from pg_roles where rolname='radd_service') then
  grant select,insert,update,delete on radd.agents,radd.meta_channels,radd.meta_inbox to radd_service;
  grant usage on sequence radd.meta_inbox_id_seq to radd_service;
  foreach tab in array array['agents','meta_channels','meta_inbox'] loop
   if not exists(select 1 from pg_policies where schemaname='radd' and tablename=tab and policyname='application_service') then
    execute format('create policy application_service on radd.%I to radd_service using (true) with check (true)',tab);
   end if;
  end loop;
 end if;
end $$;
