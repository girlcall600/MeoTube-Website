alter table public.music_tracks
  add column if not exists tags text[] not null default '{}';
