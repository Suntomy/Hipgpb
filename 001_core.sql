-- GLOBAL PILGRIM BANK: foundational schema. Run in a fresh Supabase project.
-- Amounts are integer minor units (kobo/cents/satoshis), never floating point.
create extension if not exists pgcrypto;

create table if not exists public.gpb_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  email text not null,
  role text not null default 'customer' check (role in ('customer','admin','compliance')),
  kyc_status text not null default 'not_submitted' check (kyc_status in ('not_submitted','pending','approved','rejected')),
  account_status text not null default 'active' check (account_status in ('active','frozen','closed')),
  created_at timestamptz not null default now()
);

create table if not exists public.gpb_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.gpb_profiles(id), -- null only for controlled system/house accounts
  account_number char(10) unique,
  currency text not null check (currency ~ '^[A-Z0-9]{2,10}$'),
  account_type text not null check (account_type in ('customer_wallet','customer_funds','settlement_asset','fee_revenue','clearing','suspense','liquidity')),
  name text not null,
  status text not null default 'active' check (status in ('active','frozen','closed')),
  created_at timestamptz not null default now(),
  check ((user_id is not null and account_number is not null) or (user_id is null and account_number is null))
);
create index if not exists gpb_accounts_user_idx on public.gpb_accounts(user_id);

create table if not exists public.gpb_journal_entries (
  id uuid primary key default gen_random_uuid(),
  reference_id text not null unique,
  idempotency_key text unique,
  description text not null,
  status text not null default 'pending' check (status in ('pending','completed','failed','reversed')),
  source text not null default 'system',
  created_by uuid references public.gpb_profiles(id),
  created_at timestamptz not null default now(),
  posted_at timestamptz
);

create table if not exists public.gpb_ledger_lines (
  id uuid primary key default gen_random_uuid(),
  journal_entry_id uuid not null references public.gpb_journal_entries(id),
  account_id uuid not null references public.gpb_accounts(id),
  amount_minor bigint not null check (amount_minor > 0),
  direction text not null check (direction in ('DEBIT','CREDIT')),
  currency text not null,
  created_at timestamptz not null default now()
);
create index if not exists gpb_ledger_account_idx on public.gpb_ledger_lines(account_id, created_at);
create index if not exists gpb_ledger_journal_idx on public.gpb_ledger_lines(journal_entry_id);

-- A journal cannot be marked completed unless it has at least two lines and balances per currency.
create or replace function public.gpb_validate_journal_balance()
returns trigger language plpgsql as $$
declare v_id uuid; v_count integer; v_bad integer;
begin
  if tg_op='DELETE' then v_id := old.id; else v_id := new.id; end if;
  select count(*), count(*) filter (where debits <> credits)
    into v_count, v_bad
  from (
    select currency,
      coalesce(sum(amount_minor) filter (where direction='DEBIT'),0) debits,
      coalesce(sum(amount_minor) filter (where direction='CREDIT'),0) credits
    from public.gpb_ledger_lines where journal_entry_id=v_id group by currency
  ) s;
  if v_count < 1 or v_bad > 0 then raise exception 'Journal entry must balance debits and credits for each currency'; end if;
  if (select count(*) from public.gpb_ledger_lines where journal_entry_id=v_id) < 2 then raise exception 'Journal entry requires at least two ledger lines'; end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

drop trigger if exists gpb_journal_balance_guard on public.gpb_journal_entries;
create constraint trigger gpb_journal_balance_guard
after insert or update of status on public.gpb_journal_entries
deferrable initially deferred for each row
when (new.status='completed') execute function public.gpb_validate_journal_balance();

-- Posted ledger lines are immutable. Corrections must be new reversing journal entries.
create or replace function public.gpb_prevent_posted_line_mutation()
returns trigger language plpgsql as $$
begin
  if exists(select 1 from public.gpb_journal_entries where id=(case when tg_op='DELETE' then old.journal_entry_id else new.journal_entry_id end) and status='completed') then
    raise exception 'Posted ledger lines are immutable; create a reversing journal entry';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;
drop trigger if exists gpb_ledger_immutable on public.gpb_ledger_lines;
create trigger gpb_ledger_immutable before update or delete on public.gpb_ledger_lines for each row execute function public.gpb_prevent_posted_line_mutation();

create table if not exists public.gpb_opay_deposits (
  reference text primary key,
  user_id uuid not null references public.gpb_profiles(id),
  amount_kobo bigint not null check (amount_kobo > 0),
  status text not null default 'PENDING' check (status in ('PENDING','SUCCESS','FAILED','REVERSED')),
  opay_order_no text,
  opay_transaction_id text unique,
  cashier_url text,
  created_at timestamptz not null default now(),
  credited_at timestamptz
);

create table if not exists public.gpb_reconciliation_records (
  id uuid primary key default gen_random_uuid(), reference text not null, provider text not null,
  expected_amount_minor bigint, settled_amount_minor bigint, currency text,
  status text not null default 'PENDING' check (status in ('PENDING','MATCHED','MISMATCH','REVIEW')),
  details jsonb not null default '{}'::jsonb, created_at timestamptz not null default now()
);
create table if not exists public.gpb_support_messages (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.gpb_profiles(id),
  subject text not null, message text not null, status text not null default 'open' check (status in ('open','in_progress','resolved')),
  admin_reply text, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table if not exists public.gpb_audit_logs (
  id uuid primary key default gen_random_uuid(), actor_id uuid references public.gpb_profiles(id),
  action text not null, target_type text, target_id text, metadata jsonb not null default '{}'::jsonb,
  ip_address inet, created_at timestamptz not null default now()
);
create table if not exists public.gpb_bank_directory (
  id uuid primary key default gen_random_uuid(), bank_name text not null, bank_code text,
  country_code char(2) not null default 'NG', provider text, enabled boolean not null default false,
  created_at timestamptz not null default now(), unique(bank_name,country_code)
);
create table if not exists public.gpb_customer_bank_beneficiaries (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.gpb_profiles(id),
  bank_id uuid references public.gpb_bank_directory(id), beneficiary_name text not null,
  account_number text not null, verified_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.gpb_exchange_quotes (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.gpb_profiles(id),
  base_currency text not null, quote_currency text not null, rate numeric(30,12) not null,
  expires_at timestamptz not null, provider text not null, provider_quote_id text,
  status text not null default 'quoted' check (status in ('quoted','accepted','expired','cancelled')),
  created_at timestamptz not null default now()
);
create table if not exists public.gpb_blockchain_transactions (
  id uuid primary key default gen_random_uuid(), user_id uuid references public.gpb_profiles(id),
  chain text not null, asset text not null, tx_hash text unique, direction text not null check(direction in ('deposit','withdrawal')),
  amount numeric(38,18) not null, status text not null default 'pending', confirmations integer not null default 0,
  wallet_address text, created_at timestamptz not null default now()
);
create table if not exists public.gpb_mining_rewards (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.gpb_profiles(id),
  asset text not null, amount numeric(38,18) not null, status text not null default 'pending',
  source text not null, created_at timestamptz not null default now()
);
create table if not exists public.gpb_staking_records (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references public.gpb_profiles(id),
  asset text not null, amount numeric(38,18) not null, lock_until timestamptz, status text not null default 'pending',
  created_at timestamptz not null default now()
);
create table if not exists public.gpb_webhook_events (
  id uuid primary key default gen_random_uuid(), provider text not null, event_id text not null,
  payload_hash text not null, processed_at timestamptz, created_at timestamptz not null default now(), unique(provider,event_id)
);
create table if not exists public.gpb_system_settings (
  key text primary key, value jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now()
);

-- The only balance read model: sum immutable ledger postings, never overwrite a balance field.
create or replace function public.gpb_account_balances(p_user_id uuid)
returns table(account_id uuid, account_number char(10), currency text, balance_minor numeric)
language sql security definer set search_path=public as $$
  select a.id, a.account_number, a.currency,
    coalesce(sum(case when l.direction='CREDIT' then l.amount_minor else -l.amount_minor end),0) as balance_minor
  from public.gpb_accounts a left join public.gpb_ledger_lines l on l.account_id=a.id
  left join public.gpb_journal_entries j on j.id=l.journal_entry_id and j.status='completed'
  where a.user_id=p_user_id and (l.id is null or j.id is not null)
  group by a.id,a.account_number,a.currency
$$;

-- OPay success callback: row lock + unique transaction id + one balanced journal posting.
create or replace function public.gpb_post_opay_deposit(p_reference text, p_transaction_id text)
returns void language plpgsql security definer set search_path=public as $$
declare d public.gpb_opay_deposits%rowtype; customer_account uuid; clearing_account uuid; journal_id uuid; ref text;
begin
  select * into d from public.gpb_opay_deposits where reference=p_reference for update;
  if not found then raise exception 'Deposit not found'; end if;
  if d.status='SUCCESS' then return; end if;
  if d.status <> 'PENDING' then raise exception 'Deposit is not pending'; end if;
  if exists(select 1 from public.gpb_opay_deposits where opay_transaction_id=p_transaction_id) then raise exception 'Provider transaction already used'; end if;
  select id into customer_account from public.gpb_accounts where user_id=d.user_id and currency='NGN' and account_type='customer_wallet' and status='active' for update;
  if customer_account is null then raise exception 'Active NGN customer wallet not found'; end if;
  select id into clearing_account from public.gpb_accounts where user_id is null and currency='NGN' and account_type='clearing' limit 1 for update;
  if clearing_account is null then raise exception 'NGN clearing account not configured'; end if;
  ref := 'OPAY-' || p_reference;
  insert into public.gpb_journal_entries(reference_id,description,status,source)
    values(ref,'Verified OPay customer deposit','pending','opay') returning id into journal_id;
  insert into public.gpb_ledger_lines(journal_entry_id,account_id,amount_minor,direction,currency) values
    (journal_id,clearing_account,d.amount_kobo,'DEBIT','NGN'),
    (journal_id,customer_account,d.amount_kobo,'CREDIT','NGN');
  update public.gpb_journal_entries set status='completed',posted_at=now() where id=journal_id;
  update public.gpb_opay_deposits set status='SUCCESS',opay_transaction_id=p_transaction_id,credited_at=now() where reference=p_reference;
end $$;

-- RLS: clients may read only their own profile/accounts/messages. Ledger posting is server-side only.
alter table public.gpb_profiles enable row level security;
alter table public.gpb_accounts enable row level security;
alter table public.gpb_support_messages enable row level security;
create policy "profile owner read" on public.gpb_profiles for select using (auth.uid()=id);
create policy "account owner read" on public.gpb_accounts for select using (auth.uid()=user_id);
create policy "customer read own support" on public.gpb_support_messages for select using (auth.uid()=user_id);
create policy "customer create own support" on public.gpb_support_messages for insert with check (auth.uid()=user_id);
-- Do not grant anon/authenticated direct write access to journal or ledger tables.
revoke all on public.gpb_journal_entries, public.gpb_ledger_lines, public.gpb_opay_deposits from anon, authenticated;

-- Provision a ten-digit internal GPB account identifier at signup. It is not a bank-issued
-- account number and must not be presented as an externally routable bank account.
create or replace function public.gpb_new_account_number()
returns char(10) language plpgsql as $$
declare n text;
begin
  loop
    n := lpad((floor(random()*10000000000))::bigint::text,10,'0');
    exit when not exists(select 1 from public.gpb_accounts where account_number=n);
  end loop;
  return n::char(10);
end $$;

create or replace function public.gpb_handle_new_user()
returns trigger language plpgsql security definer set search_path=public as $$
declare profile_name text; account_no char(10);
begin
  profile_name := coalesce(new.raw_user_meta_data->>'full_name','');
  insert into public.gpb_profiles(id,full_name,email) values(new.id,profile_name,new.email);
  account_no := public.gpb_new_account_number();
  insert into public.gpb_accounts(user_id,account_number,currency,account_type,name)
    values(new.id,account_no,'NGN','customer_wallet','Primary NGN Wallet');
  return new;
end $$;
drop trigger if exists on_auth_user_created_gpb on auth.users;
create trigger on_auth_user_created_gpb after insert on auth.users for each row execute function public.gpb_handle_new_user();

-- House clearing account is a ledger counterpart, not customer funds or a funded bank reserve.
insert into public.gpb_accounts(user_id,account_number,currency,account_type,name)
select null,null,'NGN','clearing','OPay NGN Clearing'
where not exists(select 1 from public.gpb_accounts where user_id is null and currency='NGN' and account_type='clearing');

revoke all on function public.gpb_account_balances(uuid) from public, anon, authenticated;
grant execute on function public.gpb_account_balances(uuid) to service_role;
revoke all on function public.gpb_post_opay_deposit(text,text) from public, anon, authenticated;
grant execute on function public.gpb_post_opay_deposit(text,text) to service_role;

-- Prevent appending new postings to a completed journal and prevent status reversal.
create or replace function public.gpb_guard_completed_journal()
returns trigger language plpgsql as $$
declare v_journal uuid;
begin
  if tg_table_name='gpb_ledger_lines' then
    if tg_op='DELETE' then v_journal := old.journal_entry_id; else v_journal := new.journal_entry_id; end if;
    if exists(select 1 from public.gpb_journal_entries where id=v_journal and status='completed') then
      raise exception 'Completed journal entries are immutable';
    end if;
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if old.status='completed' and new.status<>'completed' then
    raise exception 'Completed journal status cannot be changed';
  end if;
  return new;
end $$;
drop trigger if exists gpb_ledger_insert_guard on public.gpb_ledger_lines;
create trigger gpb_ledger_insert_guard before insert on public.gpb_ledger_lines for each row execute function public.gpb_guard_completed_journal();
drop trigger if exists gpb_journal_status_guard on public.gpb_journal_entries;
create trigger gpb_journal_status_guard before update of status on public.gpb_journal_entries for each row execute function public.gpb_guard_completed_journal();

create or replace function public.gpb_validate_ledger_currency()
returns trigger language plpgsql as $$
declare account_currency text;
begin
  select currency into account_currency from public.gpb_accounts where id=new.account_id;
  if account_currency is null or account_currency <> new.currency then
    raise exception 'Ledger line currency must match its account currency';
  end if;
  return new;
end $$;
drop trigger if exists gpb_ledger_currency_guard on public.gpb_ledger_lines;
create trigger gpb_ledger_currency_guard before insert or update of account_id,currency on public.gpb_ledger_lines for each row execute function public.gpb_validate_ledger_currency();
