export const schemaSql = `
create table if not exists users (
  id text primary key,
  privy_user_id text unique not null,
  wallet text default '',
  email text default '',
  role text default 'creator',
  created_at timestamptz default now()
);

create table if not exists channels (
  id text primary key,
  owner_user_id text not null references users(id),
  slug text unique not null,
  name text not null,
  status text default 'active',
  created_at timestamptz default now()
);
create index if not exists channels_owner_user_id_idx on channels(owner_user_id);

create table if not exists videos (
  id text primary key,
  channel_id text not null references channels(id),
  storage_key text not null,
  title text not null,
  description text default '',
  duration int default 0,
  status text default 'draft',
  visibility text default 'private',
  created_at timestamptz default now()
);
alter table videos add column if not exists blob_url text default '';
create index if not exists videos_channel_id_idx on videos(channel_id);

create table if not exists channel_items (
  id text primary key,
  channel_id text not null references channels(id),
  video_id text not null references videos(id),
  item_type text not null,
  source_channel_id text default '',
  note text default '',
  created_at timestamptz default now(),
  unique(channel_id, video_id, item_type)
);

create table if not exists ad_events (
  id text primary key,
  video_id text not null,
  channel_id text not null,
  event_type text not null,
  idempotency_key text,
  revenue_micros bigint default 0,
  viewer_session text default '',
  ip_hash text default '',
  user_agent text default '',
  settled_ledger_id text default null,
  settled_at timestamptz default null,
  created_at timestamptz default now()
);
create unique index if not exists ad_events_idempotency_key_idx on ad_events(idempotency_key) where idempotency_key is not null;
alter table ad_events add column if not exists settled_ledger_id text default null;
alter table ad_events add column if not exists settled_at timestamptz default null;
create index if not exists ad_events_created_at_desc_idx on ad_events(created_at desc);
create index if not exists ad_events_channel_settled_at_idx on ad_events(channel_id, settled_at);
create index if not exists ad_events_unsettled_idx on ad_events(channel_id, created_at asc) where settled_ledger_id is null;

create table if not exists revenue_ledger (
  id text primary key,
  channel_id text not null,
  period_start timestamptz not null,
  period_end timestamptz not null,
  gross_micros bigint not null,
  creator_share_micros bigint not null,
  platform_share_micros bigint not null,
  status text default 'pending',
  created_at timestamptz default now()
);
create index if not exists revenue_ledger_channel_id_idx on revenue_ledger(channel_id);

create table if not exists preorders (
  id text primary key,
  name text not null,
  email text not null,
  organization text default '',
  created_at timestamptz default now()
);

create table if not exists payouts (
  id text primary key,
  channel_id text not null,
  amount_micros bigint not null,
  destination text default '',
  status text default 'pending',
  external_ref text default '',
  created_at timestamptz default now()
);
create index if not exists payouts_channel_id_idx on payouts(channel_id);

create table if not exists content_reports (
  id text primary key,
  reporter_privy_user_id text default '',
  target_type text not null,
  target_id text not null,
  reason text not null,
  notes text default '',
  status text default 'open',
  created_at timestamptz default now()
);
create index if not exists content_reports_status_idx on content_reports(status);
create index if not exists content_reports_target_idx on content_reports(target_type, target_id);

create table if not exists paired_devices (
  id text primary key,
  owner_user_id text not null,
  device_id text not null,
  device_name text default 'Streamy Stick',
  status text default 'approved',
  paired_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique(owner_user_id, device_id)
);
create index if not exists paired_devices_owner_idx on paired_devices(owner_user_id, paired_at desc);
create index if not exists paired_devices_device_idx on paired_devices(device_id);

create table if not exists device_cast_queue (
  id text primary key,
  device_id text not null,
  owner_user_id text not null,
  video_id text not null,
  title text default 'Cast Video',
  uri text not null,
  caption_uri text default null,
  start_position_ms int default 0,
  status text default 'queued',
  queued_at timestamptz default now(),
  consumed_at timestamptz default null
);
create index if not exists device_cast_queue_device_queued_idx on device_cast_queue(device_id, queued_at desc);
create index if not exists device_cast_queue_pending_idx on device_cast_queue(device_id, queued_at asc) where consumed_at is null;

create table if not exists splitter_destinations (
  channel_id text primary key,
  chain_family text not null default 'solana',
  network text not null default '',
  asset text not null default 'USDC',
  destination_type text not null,
  address text not null,
  chain_id int default null,
  token_address text default '',
  panorama_split_pool_id text default null,
  splitter_program_id text default null,
  collaborators jsonb not null default '[]'::jsonb,
  updated_at timestamptz default now()
);
create index if not exists splitter_destinations_updated_idx on splitter_destinations(updated_at desc);
`;
