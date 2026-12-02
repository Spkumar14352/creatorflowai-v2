begin;
create table public.billing_test_config (
  mode text primary key check(mode='test'),
  merchant_name text not null check(length(trim(merchant_name)) between 1 and 160),
  merchant_address text not null check(length(trim(merchant_address)) between 1 and 700)
);

create table public.billing_test_workspaces(
  workspace_id uuid primary key references public.workspaces(id),
  enabled boolean not null default false
);

create table public.billing_catalog (
  id uuid primary key default gen_random_uuid(),
  product_key text not null check(product_key ~ '^[a-z][a-z0-9_-]{1,50}$'),
  kind text not null check(kind in ('pack','plan')),
  cycle text not null check(cycle in ('one_time','monthly','annual')),
  version int not null check(version>0),
  name text not null check(length(trim(name)) between 1 and 120),
  description text not null check(length(description)<=1200),
  amount_minor int check(amount_minor between 0 and 100000000),
  tax_minor int check(tax_minor>=0 and tax_minor<=amount_minor),
  currency text not null default 'INR' check(currency='INR'),
  credits numeric(20,6) not null default 0 check(credits between 0 and 100000000),
  effective_at timestamptz not null default now(),
  state text not null check(state in ('draft','offered','retired')),
  entitlements jsonb not null default '{}' check(jsonb_typeof(entitlements)='object' and length(entitlements::text)<=5000),
  unique(product_key,cycle,version),
  check((kind='pack')=(cycle='one_time')),
  check(state<>'offered' or amount_minor is not null),
  check(kind<>'pack' or state<>'offered' or (amount_minor>=100 and tax_minor is not null and credits>0))
);
create function public.cfa_billing_catalog_immutable() returns trigger language plpgsql set search_path='' as $$
begin
  raise exception 'Publish a new catalog revision' using errcode='42501';
end $$;
create trigger billing_catalog_immutable before update or delete on public.billing_catalog
  for each row execute function public.cfa_billing_catalog_immutable();

create table public.billing_orders (
  id uuid primary key, workspace_id uuid not null references public.workspaces(id),
  requested_by uuid references auth.users(id) on delete set null,
  catalog_id uuid not null references public.billing_catalog(id), snapshot jsonb not null,
  mode text not null default 'test' check(mode='test'), currency text not null check(currency='INR'),
  amount_minor int not null check(amount_minor>=100), credits numeric(20,6) not null check(credits>0),
  state text not null default 'initialized' check(state in ('initialized','creating','awaiting_payment','payment_failed','verified',
    'reconciliation_required','partial_refund','refunded','refund_review')),
  provider_order_id text unique, provider_payment_id text unique,
  receipt text not null unique, created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(), verified_at timestamptz, issue text,
  unique(workspace_id,id)
);
create index billing_order_workspace on public.billing_orders(workspace_id,created_at desc);

create table public.billing_refunds (
  provider_refund_id text primary key, order_id uuid not null references public.billing_orders(id),
  amount_minor int not null check(amount_minor>0), recorded_at timestamptz not null default now()
);

create table public.billing_webhooks (
  event_id text primary key, body_hash text not null unique, event_type text not null,
  provider_order_id text, provider_payment_id text, provider_refund_id text,
  state text not null default 'queued' check(state in ('queued','running','completed','review')),
  attempts int not null default 0, due_at timestamptz not null default now(),
  lease uuid, leased_until timestamptz, created_at timestamptz not null default now(),
  check(provider_order_id is not null or provider_payment_id is not null)
);
create index billing_event_due on public.billing_webhooks(due_at) where state='queued';

create table public.billing_audit (
  id bigint generated always as identity primary key, order_id uuid not null references public.billing_orders(id),
  state text not null, issue text, created_at timestamptz not null default now()
);
create function public.cfa_billing_audit() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if tg_op='INSERT' or new.state is distinct from old.state or new.issue is distinct from old.issue then
    insert into public.billing_audit(order_id,state,issue) values(new.id,new.state,new.issue);
  end if;
  return new;
end $$;
create trigger billing_audit after insert or update on public.billing_orders for each row execute function public.cfa_billing_audit();

do $$
declare item text;
begin
  foreach item in array array['billing_test_config','billing_test_workspaces','billing_catalog','billing_orders','billing_refunds','billing_webhooks','billing_audit'] loop
    execute format('alter table public.%I enable row level security',item);
    execute format('revoke all on public.%I from public,anon,authenticated,service_role',item);
  end loop;
end $$;

create function public.cfa_billing_role(p_workspace uuid,p_actor uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=p_actor and role in ('owner','billing'))
$$;

create function public.cfa_billing_test_access(p_workspace uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.billing_test_config where mode='test')
    and exists(select 1 from public.billing_test_workspaces where workspace_id=p_workspace and enabled)
$$;

create function public.cfa_billing_active_catalog()
returns setof public.billing_catalog language sql stable security definer set search_path='' as $$
  select latest.* from (
    select distinct on(product_key,cycle) * from public.billing_catalog where effective_at<=now()
    order by product_key,cycle,version desc
  ) latest where latest.state='offered'
$$;

create function public.cfa_wallet_balance(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from public.workspace_members where workspace_id=p_workspace and user_id=auth.uid())
    then raise exception 'Workspace membership required' using errcode='42501'; end if;
  return (
    select jsonb_build_object('available',coalesce(sum(l.available_delta),0),'reserved',coalesce(sum(l.reserved_delta),0))
    from public.credit_accounts a left join public.credit_ledger l on l.account_id=a.id where a.workspace_id=p_workspace
  );
end $$;

create function public.cfa_billing_overview(p_workspace uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if not public.cfa_billing_role(p_workspace,auth.uid()) then raise exception 'Billing access required' using errcode='42501'; end if;
  return jsonb_build_object('balance',public.cfa_wallet_balance(p_workspace),'configured',public.cfa_billing_test_access(p_workspace),
    'subscription',jsonb_build_object('state','free','policy','existing_access'),
    'catalog',coalesce((select jsonb_agg(to_jsonb(c) order by c.kind,c.name,c.cycle) from public.cfa_billing_active_catalog() c),'[]'),
    'orders',coalesce((select jsonb_agg((to_jsonb(o)-'requested_by')||jsonb_build_object('refunded_minor',
      (select coalesce(sum(amount_minor),0) from public.billing_refunds r where r.order_id=o.id)) order by o.created_at desc) from
      (select * from public.billing_orders where workspace_id=p_workspace order by created_at desc limit 100) o),'[]'),
    'ledger',coalesce((select jsonb_agg(to_jsonb(t) order by t.created_at desc) from
      (select l.id,l.created_at,l.event_type,l.available_delta,l.reserved_delta,l.reference_id,
        case when l.event_type='purchase' and l.idempotency_key like 'billing:test:purchase:%' then 'test pack'
          when l.event_type='grant' then 'grant' else null end as credit_source,
        r.provider,r.provider_model,p.name as project,j.job_type
       from public.credit_ledger l join public.credit_accounts a on a.id=l.account_id
       left join public.production_reservations r on r.account_id=a.id and r.job_id::text=l.reference_id
       left join public.generation_jobs j on j.id=r.job_id
       left join public.projects p on p.id=j.project_id and p.brand_id=j.brand_id
       where a.workspace_id=p_workspace order by l.created_at desc,l.id limit 200) t),'[]'),
    'totals',(select jsonb_build_object(
      'purchased',coalesce(sum(l.available_delta) filter(where l.event_type='purchase'),0),
      'granted',coalesce(sum(l.available_delta) filter(where l.event_type='grant'),0),
      'consumed',coalesce(-sum(l.available_delta+l.reserved_delta) filter(where l.event_type='settle'),0),
      'released',coalesce(sum(l.available_delta) filter(where l.event_type='release'),0),
      'refunds',coalesce(sum(l.available_delta) filter(where l.event_type='refund'),0))
      from public.credit_accounts a left join public.credit_ledger l on l.account_id=a.id where a.workspace_id=p_workspace),
    'rates',coalesce((select jsonb_agg(to_jsonb(rate)) from (
      select m.provider,m.model_key,m.capability,r.id,r.rate,r.unit,r.valid_until
      from public.provider_models m join public.pricing_rates r on r.model_id=m.id
      where m.enabled and m.verified_at<=now() and r.verified_at<=now() and r.valid_from<=now()
        and (r.valid_until is null or r.valid_until>now()) order by m.provider,m.model_key,r.valid_from desc limit 100
    ) rate),'[]'));
end $$;

create function public.cfa_billing_begin(p_workspace uuid,p_catalog uuid,p_id uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare entry public.billing_catalog%rowtype; merchant public.billing_test_config%rowtype; old_order public.billing_orders%rowtype;
begin
  if not public.cfa_billing_role(p_workspace,auth.uid()) then raise exception 'Billing access required' using errcode='42501'; end if;
  if p_id is null then raise exception 'Purchase identifier required' using errcode='22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_workspace::text,66));
  select * into old_order from public.billing_orders where id=p_id;
  if found then
    if old_order.workspace_id=p_workspace and old_order.catalog_id=p_catalog and old_order.requested_by=auth.uid() then return p_id; end if;
    raise exception 'Purchase identifier unavailable' using errcode='23505';
  end if;
  select * into merchant from public.billing_test_config where mode='test';
  if not found or not public.cfa_billing_test_access(p_workspace) then raise exception 'Test checkout is disabled' using errcode='22023'; end if;
  select * into entry from public.cfa_billing_active_catalog() c where c.id=p_catalog and c.kind='pack';
  if not found or not exists(select 1 from public.credit_accounts where workspace_id=p_workspace)
    then raise exception 'Credit pack or wallet unavailable' using errcode='22023'; end if;
  if (select count(*) from public.billing_orders where workspace_id=p_workspace and created_at>now()-interval '1 hour')>=5
    then raise exception 'Checkout rate limit' using errcode='54000'; end if;
  insert into public.billing_orders(id,workspace_id,requested_by,catalog_id,amount_minor,currency,credits,receipt,snapshot)
    values(p_id,p_workspace,auth.uid(),entry.id,entry.amount_minor,entry.currency,entry.credits,'cfa_'||replace(p_id::text,'-',''),
      jsonb_build_object('product',entry.name,'version',entry.version,'taxMinor',entry.tax_minor,
       'merchantName',merchant.merchant_name,'merchantAddress',merchant.merchant_address,'terms',entry.entitlements));
  return p_id;
end $$;

create function public.cfa_billing_order(p_id uuid,p_external text default null)
returns jsonb language sql stable security definer set search_path='' as $$
  select to_jsonb(o)-'requested_by' from public.billing_orders o
    where (p_id is not null and o.id=p_id) or (p_id is null and p_external is not null and o.provider_order_id=p_external)
$$;

create function public.cfa_billing_claim_create(p_id uuid,p_actor uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare work public.billing_orders%rowtype;
begin
  update public.billing_orders set state='creating',updated_at=now() where id=p_id and state='initialized'
    and requested_by=p_actor and public.cfa_billing_role(workspace_id,p_actor)
    and public.cfa_billing_test_access(workspace_id)
    returning * into work;
  if not found then return null; end if;
  return to_jsonb(work)-'requested_by';
end $$;

create function public.cfa_billing_bind(p_id uuid,p_order text,p_receipt text,p_amount int,p_currency text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if coalesce(p_order,'') !~ '^order_[A-Za-z0-9]{5,40}$' then return false; end if;
  update public.billing_orders set state='awaiting_payment',provider_order_id=p_order,issue=null,updated_at=now()
    where id=p_id and state in ('creating','reconciliation_required') and provider_order_id is null
      and receipt=p_receipt and amount_minor=p_amount and currency=p_currency;
  if found then return true; end if;
  return exists(select 1 from public.billing_orders where id=p_id and provider_order_id=p_order and receipt=p_receipt
    and amount_minor=p_amount and currency=p_currency);
end $$;

create function public.cfa_billing_hold(p_id uuid,p_code text)
returns void language plpgsql security definer set search_path='' as $$
begin
  if coalesce(p_code,'') not in ('creation_uncertain','amount_or_currency','association_mismatch','dispute') then
    raise exception 'Invalid reconciliation code' using errcode='22023';
  end if;
  update public.billing_orders set state=case when verified_at is null then 'reconciliation_required' else 'refund_review' end,
    issue=p_code,updated_at=now() where id=p_id and state<>'refunded'
      and (p_code<>'creation_uncertain' or (provider_order_id is null and state in ('creating','reconciliation_required')));
end $$;

create function public.cfa_billing_fulfill(p_id uuid,p_order text,p_payment text,p_amount int,p_currency text,p_state text)
returns text language plpgsql security definer set search_path='' as $$
declare purchase public.billing_orders%rowtype; wallet uuid;
begin
  select * into purchase from public.billing_orders where id=p_id for update;
  if not found or coalesce(p_payment,'') !~ '^pay_[A-Za-z0-9]{5,40}$' or purchase.provider_order_id is null
    or purchase.provider_order_id is distinct from p_order then raise exception 'Invalid payment association' using errcode='22023'; end if;
  if purchase.amount_minor is distinct from p_amount or purchase.currency is distinct from p_currency then
    perform public.cfa_billing_hold(p_id,'amount_or_currency'); return 'reconciliation_required';
  end if;
  if purchase.verified_at is not null then
    if purchase.provider_payment_id is distinct from p_payment and p_state='captured' then
      perform public.cfa_billing_hold(p_id,'association_mismatch'); return 'refund_review';
    end if;
    return purchase.state;
  end if;
  if purchase.issue='dispute' then return purchase.state; end if;
  if p_state='failed' then
    if purchase.state in ('awaiting_payment','payment_failed') then
      update public.billing_orders set state='payment_failed',updated_at=now() where id=p_id;
    end if;
    return 'payment_failed';
  end if;
  if p_state not in ('captured','refunded') or p_state is null then return 'awaiting_payment'; end if;
  if p_state='refunded' then
    perform public.cfa_billing_hold(p_id,'association_mismatch');
    return 'reconciliation_required';
  end if;
  select id into strict wallet from public.credit_accounts where workspace_id=purchase.workspace_id for update;
  insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
    values(wallet,'purchase',purchase.credits,0,'billing:test:purchase:'||p_id,p_id::text);
  update public.billing_orders set state='verified',provider_payment_id=p_payment,verified_at=now(),issue=null,updated_at=now() where id=p_id;
  return 'verified';
end $$;

create function public.cfa_billing_refund(p_id uuid,p_payment text,p_refund text,p_amount int,p_currency text)
returns text language plpgsql security definer set search_path='' as $$
declare purchase public.billing_orders%rowtype; wallet uuid; previous public.billing_refunds%rowtype; gross bigint;
  withdrawn numeric; target numeric; delta numeric; available numeric; result text;
begin
  select * into purchase from public.billing_orders where id=p_id for update;
  if not found or purchase.verified_at is null or purchase.provider_payment_id is distinct from p_payment
    or purchase.currency is distinct from p_currency or coalesce(p_refund,'') !~ '^rfnd_[A-Za-z0-9]{5,40}$'
    or p_amount is null or p_amount<1 then raise exception 'Refund association unavailable' using errcode='22023'; end if;
  select * into previous from public.billing_refunds where provider_refund_id=p_refund;
  if found and (previous.order_id<>p_id or previous.amount_minor<>p_amount) then raise exception 'Refund record mismatch' using errcode='22023'; end if;
  select coalesce(sum(amount_minor),0) into gross from public.billing_refunds where order_id=p_id;
  if previous.provider_refund_id is null then gross:=gross+p_amount; end if;
  if gross>purchase.amount_minor then raise exception 'Refund exceeds purchase amount' using errcode='22023'; end if;
  insert into public.billing_refunds(provider_refund_id,order_id,amount_minor) values(p_refund,p_id,p_amount)
    on conflict(provider_refund_id) do nothing;
  if not exists(select 1 from public.billing_refunds where provider_refund_id=p_refund and order_id=p_id and amount_minor=p_amount)
    then raise exception 'Refund already associated with another purchase' using errcode='23505'; end if;
  select id into strict wallet from public.credit_accounts where workspace_id=purchase.workspace_id for update;
  select coalesce(sum(available_delta),0),
    coalesce(-sum(available_delta) filter(where event_type='refund' and reference_id=p_id::text
      and idempotency_key like 'billing:test:refund:%'),0)
    into available,withdrawn from public.credit_ledger where account_id=wallet;
  target:=trunc(purchase.credits*gross/purchase.amount_minor,6);
  delta:=target-withdrawn;
  if delta>available or purchase.issue in ('dispute','association_mismatch') then
    update public.billing_orders set state='refund_review',issue=case when purchase.issue in ('dispute','association_mismatch')
      then purchase.issue else 'credits_unavailable' end,updated_at=now() where id=p_id;
    return 'refund_review';
  end if;
  if delta>0 then
    insert into public.credit_ledger(account_id,event_type,available_delta,reserved_delta,idempotency_key,reference_id)
      values(wallet,'refund',-delta,0,'billing:test:refund:'||p_id||':'||gross,p_id::text);
  end if;
  result:=case when gross=purchase.amount_minor then 'refunded' else 'partial_refund' end;
  update public.billing_orders set state=result,issue=null,updated_at=now() where id=p_id;
  return result;
end $$;

create function public.cfa_billing_ingest(p_event text,p_hash text,p_type text,p_order text,p_payment text,p_refund text)
returns boolean language plpgsql security definer set search_path='' as $$
declare known public.billing_webhooks%rowtype;
begin
  if coalesce(p_event,'') !~ '^[A-Za-z0-9_:-]{4,150}$' or coalesce(p_hash,'') !~ '^[0-9a-f]{64}$'
    or coalesce(p_type,'') not in ('payment.captured','payment.failed','order.paid','refund.processed','payment.dispute.created')
    or (p_order is null and p_payment is null) or (p_order is not null and p_order !~ '^order_[A-Za-z0-9]{5,40}$')
    or (p_payment is not null and p_payment !~ '^pay_[A-Za-z0-9]{5,40}$')
    or (p_refund is not null and p_refund !~ '^rfnd_[A-Za-z0-9]{5,40}$')
    or (p_type='refund.processed' and (p_refund is null or p_payment is null))
    then raise exception 'Invalid webhook envelope' using errcode='22023'; end if;
  insert into public.billing_webhooks(event_id,body_hash,event_type,provider_order_id,provider_payment_id,provider_refund_id)
    values(p_event,p_hash,p_type,p_order,p_payment,p_refund) on conflict do nothing;
  select * into known from public.billing_webhooks where event_id=p_event;
  if found then return known.body_hash=p_hash; end if;
  return exists(select 1 from public.billing_webhooks where body_hash=p_hash);
end $$;

create function public.cfa_billing_claim_event()
returns jsonb language plpgsql security definer set search_path='' as $$
declare job public.billing_webhooks%rowtype;
begin
  select * into job from public.billing_webhooks where state='queued' and due_at<=now() and attempts<5
    order by due_at,event_id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.billing_webhooks set state='running', lease=gen_random_uuid(),leased_until=now()+interval '3 minutes',attempts=attempts+1
    where event_id=job.event_id returning * into job;
  return to_jsonb(job)-'body_hash';
end $$;

create function public.cfa_billing_close_event(p_event text,p_lease uuid,p_outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if coalesce(p_outcome,'') not in ('retry','completed','review') then return false; end if;
  update public.billing_webhooks set state=case when p_outcome='retry' then
    case when attempts<5 then 'queued' else 'review' end else p_outcome end,
    lease=null,leased_until=null,due_at=now()+make_interval(mins=>attempts*5)
    where event_id=p_event and state='running' and lease=p_lease and leased_until>now();
  return found;
end $$;

create function public.cfa_billing_recover()
returns integer language plpgsql security definer set search_path='' as $$
declare recovered integer;
begin
  update public.billing_webhooks set state=case when attempts<5 then 'queued' else 'review' end,
    lease=null,leased_until=null,due_at=now()+make_interval(mins=>attempts*5) where state='running' and leased_until<=now();
  get diagnostics recovered=row_count;
  update public.billing_orders set state='reconciliation_required',issue='creation_uncertain',updated_at=now()
    where state='creating' and updated_at<now()-interval '3 minutes';
  return recovered;
end $$;

revoke all on function public.cfa_billing_catalog_immutable(),public.cfa_billing_audit(),public.cfa_billing_role(uuid,uuid),
  public.cfa_billing_test_access(uuid),public.cfa_billing_active_catalog(),public.cfa_wallet_balance(uuid),public.cfa_billing_overview(uuid),
  public.cfa_billing_begin(uuid,uuid,uuid),public.cfa_billing_order(uuid,text),public.cfa_billing_claim_create(uuid,uuid),
  public.cfa_billing_bind(uuid,text,text,int,text),public.cfa_billing_hold(uuid,text),
  public.cfa_billing_fulfill(uuid,text,text,int,text,text),public.cfa_billing_refund(uuid,text,text,int,text),
  public.cfa_billing_ingest(text,text,text,text,text,text),public.cfa_billing_claim_event(),
  public.cfa_billing_close_event(text,uuid,text),public.cfa_billing_recover() from public,anon,authenticated,service_role;
grant execute on function public.cfa_wallet_balance(uuid),public.cfa_billing_overview(uuid),
  public.cfa_billing_begin(uuid,uuid,uuid) to authenticated;
grant execute on function public.cfa_billing_role(uuid,uuid),public.cfa_billing_order(uuid,text),public.cfa_billing_claim_create(uuid,uuid),
  public.cfa_billing_bind(uuid,text,text,int,text),public.cfa_billing_hold(uuid,text),
  public.cfa_billing_fulfill(uuid,text,text,int,text,text),public.cfa_billing_refund(uuid,text,text,int,text),
  public.cfa_billing_ingest(text,text,text,text,text,text),public.cfa_billing_claim_event(),
  public.cfa_billing_close_event(text,uuid,text),public.cfa_billing_recover() to service_role;
commit;
