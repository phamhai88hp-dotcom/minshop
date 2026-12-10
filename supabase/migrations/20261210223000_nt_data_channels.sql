create table public.nt_products (
 id uuid primary key default gen_random_uuid(), sku text unique not null check (sku ~ '^NT-[A-Z0-9-]+$'), name text not null check (length(trim(name))>0), total_stock integer not null default 0 check(total_stock>=0), sale_stock integer not null default 0 check(sale_stock>=0 and sale_stock<=total_stock), attributes jsonb not null default '{}', created_at timestamptz not null default now()
);
create table public.nt_assets (
 id uuid primary key default gen_random_uuid(), product_id uuid not null references public.nt_products(id), request_id uuid unique not null, original_name text not null, mime_type text not null, bytes bigint not null check(bytes>0), sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'), drive_file_id text unique, state text not null default 'pending' check(state in ('pending','uploading','verified','failed')), created_at timestamptz not null default now(), unique(product_id,sha256), check(state <> 'verified' or drive_file_id is not null)
);
create table public.nt_jobs (
 id uuid primary key default gen_random_uuid(), asset_id uuid not null references public.nt_assets(id), kind text not null check(kind in ('quality','thumbnail','classify','video')), state text not null default 'queued' check(state in ('queued','running','done','failed')), attempts integer not null default 0 check(attempts>=0), result jsonb, created_at timestamptz not null default now(), unique(asset_id,kind)
);
create table public.nt_events (
 id uuid primary key default gen_random_uuid(), asset_id uuid references public.nt_assets(id), event_type text not null, details jsonb not null default '{}', created_at timestamptz not null default now()
);
create index nt_jobs_queue on public.nt_jobs(state,created_at);
create index nt_events_asset on public.nt_events(asset_id);
alter table public.nt_products enable row level security;
alter table public.nt_assets enable row level security;
alter table public.nt_jobs enable row level security;
alter table public.nt_events enable row level security;
revoke all on public.nt_products,public.nt_assets,public.nt_jobs,public.nt_events from public,anon,authenticated,service_role;
grant select,insert,update on public.nt_products,public.nt_assets,public.nt_jobs to service_role;
grant select,insert on public.nt_events to service_role;
