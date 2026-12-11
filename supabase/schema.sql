-- Fat2Flat Fitness: coach features.
-- Paste this whole file into Supabase → SQL Editor → New query → Run.
-- Safe to run again: it only creates what is missing and replaces functions/policies.
--
-- Who can see what (enforced by row-level security, not by the app):
--   • A client sees and changes only their own row, messages and photos.
--   • A coach sees only the clients who joined them with their code, and
--     those clients' photos only while the client has photo sharing on.
--   • Nobody can list coaches or guess who else uses the app.

-- ── Tables ──────────────────────────────────────────────────────────────

create table if not exists public.coaches (
  user_id    uuid primary key references auth.users on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  code       text not null unique check (code ~ '^[A-Z0-9]{6}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.clients (
  user_id      uuid primary key references auth.users on delete cascade,
  coach_id     uuid not null references public.coaches (user_id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 60),
  share_photos boolean not null default false,
  push_token   text,
  summary      jsonb not null default '{}'::jsonb,
  snapshot     jsonb not null default '{}'::jsonb,
  joined_at    timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists clients_coach_idx on public.clients (coach_id);

create table if not exists public.messages (
  id         uuid primary key default gen_random_uuid(),
  coach_id   uuid not null references public.coaches (user_id) on delete cascade,
  client_id  uuid not null references public.clients (user_id) on delete cascade,
  body       text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now(),
  read_at    timestamptz
);
create index if not exists messages_client_idx on public.messages (client_id, created_at desc);

-- v2 additions: two-way chat, coach-set targets, coach notifications, AI usage
alter table public.messages add column if not exists from_client boolean not null default false;
alter table public.messages add column if not exists from_agent boolean not null default false; -- written by the AI coaching agent
alter table public.coaches add column if not exists push_token text;
-- which client activity pings the coach's phone, and the coach's time zone for the evening summary
alter table public.coaches add column if not exists notify jsonb not null default '{"workouts": true, "checkins": true, "weighins": true, "summary": true}'::jsonb;
alter table public.coaches add column if not exists tz text check (tz is null or char_length(tz) <= 64);
alter table public.coaches add column if not exists summary_on date;
alter table public.clients add column if not exists coach_targets jsonb;

create table if not exists public.ai_usage (
  user_id uuid not null references auth.users on delete cascade,
  day     date not null default current_date,
  count   integer not null default 0,   -- meal photos
  primary key (user_id, day)
);
alter table public.ai_usage add column if not exists chat_count integer not null default 0; -- AI assistant messages

alter table public.coaches  enable row level security;
alter table public.clients  enable row level security;
alter table public.messages enable row level security;
alter table public.ai_usage enable row level security; -- no policies: only the server function touches it

-- ── Column-level grants: what the app may write directly ────────────────
-- Rows are created through the functions below, so a client can never pick
-- their own coach_id, and a coach can never change a client's data.

revoke all on public.coaches, public.clients, public.messages, public.ai_usage from anon;
revoke all on public.ai_usage from authenticated;
revoke insert, update, delete on public.coaches, public.clients, public.messages from authenticated;
grant select on public.coaches, public.clients, public.messages to authenticated;
grant update (name, push_token, notify, tz) on public.coaches to authenticated;
grant update (name, share_photos, push_token, summary, snapshot, updated_at) on public.clients to authenticated;
grant delete on public.clients to authenticated;
grant insert (coach_id, client_id, body, from_client) on public.messages to authenticated;
grant update (read_at) on public.messages to authenticated;
grant delete on public.messages to authenticated;

-- ── Policies ────────────────────────────────────────────────────────────

drop policy if exists "coach reads own row" on public.coaches;
create policy "coach reads own row" on public.coaches for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "client reads their coach" on public.coaches;
create policy "client reads their coach" on public.coaches for select to authenticated
  using (user_id in (select coach_id from public.clients where user_id = auth.uid()));

drop policy if exists "coach renames self" on public.coaches;
create policy "coach renames self" on public.coaches for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "client reads own row" on public.clients;
create policy "client reads own row" on public.clients for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "coach reads their clients" on public.clients;
create policy "coach reads their clients" on public.clients for select to authenticated
  using (coach_id = auth.uid());

drop policy if exists "client updates own row" on public.clients;
create policy "client updates own row" on public.clients for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists "client leaves or coach removes" on public.clients;
create policy "client leaves or coach removes" on public.clients for delete to authenticated
  using (user_id = auth.uid() or coach_id = auth.uid());

drop policy if exists "read own messages" on public.messages;
create policy "read own messages" on public.messages for select to authenticated
  using (client_id = auth.uid() or coach_id = auth.uid());

drop policy if exists "coach messages own clients" on public.messages;
create policy "coach messages own clients" on public.messages for insert to authenticated
  with check (
    coach_id = auth.uid()
    and not from_client
    and not from_agent -- only the server's AI agent posts those
    and exists (select 1 from public.clients c where c.user_id = client_id and c.coach_id = auth.uid())
  );

drop policy if exists "client messages their coach" on public.messages;
create policy "client messages their coach" on public.messages for insert to authenticated
  with check (
    client_id = auth.uid()
    and from_client
    and not from_agent
    and coach_id = (select c.coach_id from public.clients c where c.user_id = auth.uid())
  );

drop policy if exists "client marks read" on public.messages;
drop policy if exists "recipient marks read" on public.messages;
create policy "recipient marks read" on public.messages for update to authenticated
  using ((client_id = auth.uid() and not from_client) or (coach_id = auth.uid() and from_client))
  with check ((client_id = auth.uid() and not from_client) or (coach_id = auth.uid() and from_client));

drop policy if exists "coach deletes own messages" on public.messages;
create policy "coach deletes own messages" on public.messages for delete to authenticated
  using (coach_id = auth.uid());

-- ── Functions the app calls ─────────────────────────────────────────────

-- Guest (anonymous) sessions exist only so meal photos work without an
-- account. They may not coach, join a coach, message or upload photos.
create or replace function public.is_guest()
returns boolean
language sql stable
as $$ select coalesce((auth.jwt()->>'is_anonymous')::boolean, false) $$;

-- Makes the signed-in user a coach (or renames them) and returns their code.
create or replace function public.become_coach(p_name text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_code text;
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; -- no 0/O, 1/I
begin
  if auth.uid() is null or is_guest() then raise exception 'Please sign in first.'; end if;
  if char_length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Enter your name'; end if;
  select code into v_code from coaches where user_id = auth.uid();
  if found then
    update coaches set name = trim(p_name) where user_id = auth.uid();
    return v_code;
  end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    begin
      insert into coaches (user_id, name, code) values (auth.uid(), trim(p_name), v_code);
      return v_code;
    exception when unique_violation then
      -- code taken: try another
    end;
  end loop;
end;
$$;

-- Joins the coach with this code (switching coach if already joined) and
-- returns the coach's name.
create or replace function public.join_coach(p_code text, p_name text, p_share_photos boolean)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_coach coaches%rowtype;
begin
  if auth.uid() is null or is_guest() then raise exception 'Please sign in first.'; end if;
  if char_length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Enter your name'; end if;
  select * into v_coach from coaches where code = upper(replace(trim(coalesce(p_code, '')), ' ', ''));
  if not found then raise exception 'No coach has that code. Check it and try again.'; end if;
  if v_coach.user_id = auth.uid() then raise exception 'That is your own coach code.'; end if;
  insert into clients (user_id, coach_id, name, share_photos)
  values (auth.uid(), v_coach.user_id, trim(p_name), coalesce(p_share_photos, false))
  on conflict (user_id) do update
    set coach_id = excluded.coach_id,
        name = excluded.name,
        share_photos = excluded.share_photos,
        joined_at = case when clients.coach_id = excluded.coach_id then clients.joined_at else now() end;
  return v_coach.name;
end;
$$;

-- The coach sets a client's daily calories, protein and workouts per week;
-- the client's app applies them the next time it opens.
create or replace function public.set_client_targets(p_client uuid, p_targets jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_cal int := (p_targets->>'calorieGoal')::int;
  v_pro int := (p_targets->>'proteinGoal')::int;
  v_days int := nullif(p_targets->>'daysPerWeek', '')::int;
  -- carbs and fat are optional: empty means the client's app works them out
  v_carbs int := nullif(p_targets->>'carbGoal', '')::int;
  v_fat int := nullif(p_targets->>'fatGoal', '')::int;
begin
  if auth.uid() is null or is_guest() then raise exception 'Please sign in first.'; end if;
  if not exists (select 1 from clients where user_id = p_client and coach_id = auth.uid()) then
    raise exception 'That person is not your client.';
  end if;
  if v_cal is null or v_cal < 1000 or v_cal > 6000 then raise exception 'Calories must be between 1,000 and 6,000.'; end if;
  if v_pro is null or v_pro < 30 or v_pro > 400 then raise exception 'Protein must be between 30 and 400 g.'; end if;
  if v_days is not null and v_days not in (3, 4, 5) then raise exception 'Workouts per week must be 3, 4 or 5.'; end if;
  if v_carbs is not null and (v_carbs < 20 or v_carbs > 800) then raise exception 'Carbs must be between 20 and 800 g.'; end if;
  if v_fat is not null and (v_fat < 20 or v_fat > 300) then raise exception 'Fat must be between 20 and 300 g.'; end if;
  update clients set coach_targets = jsonb_build_object(
    'calorieGoal', v_cal,
    'proteinGoal', v_pro,
    'daysPerWeek', v_days,
    'carbGoal', v_carbs,
    'fatGoal', v_fat,
    'note', left(coalesce(p_targets->>'note', ''), 300),
    'at', (extract(epoch from now()) * 1000)::bigint
  ) where user_id = p_client;
end;
$$;

-- The coach's name and notification address, for the client's app to message them.
-- (dropped first: its columns changed in 2.2.2)
drop function if exists public.my_coach();
create function public.my_coach()
returns table (name text, push_token text, notify jsonb)
language sql security definer set search_path = public stable
as $$
  select co.name, co.push_token, co.notify from coaches co
  join clients cl on cl.coach_id = co.user_id
  where cl.user_id = auth.uid();
$$;

-- Permanently deletes the signed-in user and everything tied to them.
-- The app removes the user's photos from storage first.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  delete from auth.users where id = auth.uid();
end;
$$;

revoke execute on function public.become_coach(text) from public, anon;
revoke execute on function public.join_coach(text, text, boolean) from public, anon;
revoke execute on function public.delete_my_account() from public, anon;
revoke execute on function public.set_client_targets(uuid, jsonb) from public, anon;
revoke execute on function public.my_coach() from public, anon;
grant execute on function public.set_client_targets(uuid, jsonb) to authenticated;
grant execute on function public.my_coach() to authenticated;
grant execute on function public.become_coach(text) to authenticated;
grant execute on function public.join_coach(text, text, boolean) to authenticated;
grant execute on function public.delete_my_account() to authenticated;

-- ── Workouts from the coach (2.1) ────────────────────────────────────────
-- The coach builds a workout and sends it to one or more clients. The client
-- sees it under Workouts → From your coach and marks it done when finished;
-- the weights they used reach the coach through their shared snapshot.

create table if not exists public.coach_workouts (
  id         uuid primary key default gen_random_uuid(),
  coach_id   uuid not null references public.coaches (user_id) on delete cascade,
  client_id  uuid not null references public.clients (user_id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  note       text not null default '' check (char_length(note) <= 500),
  items      jsonb not null check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) between 1 and 20),
  created_at timestamptz not null default now(),
  done_at    timestamptz
);
create index if not exists coach_workouts_client_idx on public.coach_workouts (client_id, created_at desc);
alter table public.coach_workouts enable row level security;

revoke all on public.coach_workouts from anon;
revoke insert, update, delete on public.coach_workouts from authenticated;
grant select on public.coach_workouts to authenticated;
grant update (done_at) on public.coach_workouts to authenticated;
grant delete on public.coach_workouts to authenticated;

-- each side sees only workouts between a client and their current coach
drop policy if exists "client reads workouts from their coach" on public.coach_workouts;
create policy "client reads workouts from their coach" on public.coach_workouts for select to authenticated
  using (client_id = auth.uid() and coach_id = (select c.coach_id from public.clients c where c.user_id = auth.uid()));

drop policy if exists "coach reads workouts they sent" on public.coach_workouts;
create policy "coach reads workouts they sent" on public.coach_workouts for select to authenticated
  using (coach_id = auth.uid() and exists (select 1 from public.clients c where c.user_id = client_id and c.coach_id = auth.uid()));

drop policy if exists "client marks workout done" on public.coach_workouts;
create policy "client marks workout done" on public.coach_workouts for update to authenticated
  using (client_id = auth.uid()) with check (client_id = auth.uid());

drop policy if exists "coach deletes workouts they sent" on public.coach_workouts;
create policy "coach deletes workouts they sent" on public.coach_workouts for delete to authenticated
  using (coach_id = auth.uid());

-- Sends one workout to each of the given clients; returns how many got it.
create or replace function public.send_coach_workout(p_clients uuid[], p_name text, p_note text, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_item jsonb;
  v_items jsonb := '[]'::jsonb;
  v_count int;
begin
  if auth.uid() is null or is_guest() then raise exception 'Please sign in first.'; end if;
  if not exists (select 1 from coaches where user_id = auth.uid()) then raise exception 'Only coaches can send workouts.'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 60 then raise exception 'Give the workout a name (up to 60 letters).'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note under 500 letters.'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Add between 1 and 20 exercises.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if jsonb_typeof(v_item) <> 'object'
      or coalesce(v_item->>'exerciseId', '') !~ '^[a-z0-9-]{1,60}$'
      or (v_item->>'sets') !~ '^[0-9]+$' or (v_item->>'sets')::int not between 1 and 10
      -- reps, or seconds for holds, or minutes for cardio
      or (v_item->>'reps') !~ '^[0-9]+$' or (v_item->>'reps')::int not between 1 and 600
      or coalesce(v_item->>'restSec', '0') !~ '^[0-9]+$' or coalesce(v_item->>'restSec', '0')::int > 600
      or char_length(coalesce(v_item->>'note', '')) > 200
      -- custom exercises carry their name and kind; weight is a suggestion
      or char_length(coalesce(v_item->>'name', '')) > 60
      or coalesce(v_item->>'kind', 'reps') not in ('reps', 'hold', 'cardio')
      or coalesce(v_item->>'weight', '0') !~ '^[0-9]+(\.[0-9]+)?$' or coalesce(v_item->>'weight', '0')::numeric > 2000
    then
      raise exception 'One of the exercises has a problem. Check the sets, reps and notes.';
    end if;
    -- keep only the fields the app knows
    v_items := v_items || jsonb_strip_nulls(jsonb_build_object(
      'exerciseId', v_item->>'exerciseId',
      'sets', (v_item->>'sets')::int,
      'reps', (v_item->>'reps')::int,
      'restSec', (v_item->>'restSec')::int,
      'note', nullif(v_item->>'note', ''),
      'name', nullif(v_item->>'name', ''),
      'kind', nullif(v_item->>'kind', ''),
      'weight', (v_item->>'weight')::numeric
    ));
  end loop;
  if exists (
    select 1 from unnest(coalesce(p_clients, '{}')) as x(id)
    where not exists (select 1 from clients c where c.user_id = x.id and c.coach_id = auth.uid())
  ) then
    raise exception 'One of those people is not your client.';
  end if;
  insert into coach_workouts (coach_id, client_id, name, note, items)
  select auth.uid(), x.id, trim(p_name), coalesce(p_note, ''), v_items
  from (select distinct unnest(p_clients) as id) x;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'Choose at least one client.'; end if;
  return v_count;
end;
$$;

revoke execute on function public.send_coach_workout(uuid[], text, text, jsonb) from public, anon;
grant execute on function public.send_coach_workout(uuid[], text, text, jsonb) to authenticated;

-- ── Meal plans from the coach (2.2.1) ────────────────────────────────────
-- The coach writes a day of meals (breakfast, lunch, snacks, dinner) and sends
-- it to one or more clients. The client's newest plan replaces the automatic
-- meal plan on their Meals tab until the coach removes it.

create table if not exists public.coach_meal_plans (
  id         uuid primary key default gen_random_uuid(),
  coach_id   uuid not null references public.coaches (user_id) on delete cascade,
  client_id  uuid not null references public.clients (user_id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  note       text not null default '' check (char_length(note) <= 500),
  meals      jsonb not null check (jsonb_typeof(meals) = 'array' and jsonb_array_length(meals) between 1 and 6),
  created_at timestamptz not null default now()
);
create index if not exists coach_meal_plans_client_idx on public.coach_meal_plans (client_id, created_at desc);
alter table public.coach_meal_plans enable row level security;

revoke all on public.coach_meal_plans from anon;
revoke insert, update, delete on public.coach_meal_plans from authenticated;
grant select, delete on public.coach_meal_plans to authenticated;

drop policy if exists "client reads meal plans from their coach" on public.coach_meal_plans;
create policy "client reads meal plans from their coach" on public.coach_meal_plans for select to authenticated
  using (client_id = auth.uid() and coach_id = (select c.coach_id from public.clients c where c.user_id = auth.uid()));

drop policy if exists "coach reads meal plans they sent" on public.coach_meal_plans;
create policy "coach reads meal plans they sent" on public.coach_meal_plans for select to authenticated
  using (coach_id = auth.uid() and exists (select 1 from public.clients c where c.user_id = client_id and c.coach_id = auth.uid()));

drop policy if exists "coach deletes meal plans they sent" on public.coach_meal_plans;
create policy "coach deletes meal plans they sent" on public.coach_meal_plans for delete to authenticated
  using (coach_id = auth.uid());

-- Sends one meal plan to each of the given clients; returns how many got it.
create or replace function public.send_coach_meal_plan(p_clients uuid[], p_name text, p_note text, p_meals jsonb)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_meal jsonb;
  v_item jsonb;
  v_meals jsonb := '[]'::jsonb;
  v_items jsonb;
  v_count int;
begin
  if auth.uid() is null or is_guest() then raise exception 'Please sign in first.'; end if;
  if not exists (select 1 from coaches where user_id = auth.uid()) then raise exception 'Only coaches can send meal plans.'; end if;
  if char_length(trim(coalesce(p_name, ''))) not between 1 and 80 then raise exception 'Give the meal plan a name.'; end if;
  if char_length(coalesce(p_note, '')) > 500 then raise exception 'Keep the note under 500 letters.'; end if;
  if jsonb_typeof(p_meals) <> 'array' or jsonb_array_length(p_meals) not between 1 and 6 then
    raise exception 'Add at least one meal.';
  end if;
  for v_meal in select * from jsonb_array_elements(p_meals) loop
    if jsonb_typeof(v_meal) <> 'object'
      or coalesce(v_meal->>'slot', '') not in ('breakfast', 'lunch', 'snack', 'dinner', 'snack2')
      or jsonb_typeof(v_meal->'items') <> 'array'
      or jsonb_array_length(v_meal->'items') not between 1 and 15
    then
      raise exception 'Each meal needs between 1 and 15 foods.';
    end if;
    v_items := '[]'::jsonb;
    for v_item in select * from jsonb_array_elements(v_meal->'items') loop
      if jsonb_typeof(v_item) <> 'object'
        or char_length(coalesce(v_item->>'name', '')) not between 1 and 120
        or coalesce(v_item->>'calories', '') !~ '^[0-9]+$' or (v_item->>'calories')::int > 5000
        or coalesce(v_item->>'protein', '0') !~ '^[0-9]+$' or coalesce(v_item->>'protein', '0')::int > 500
        or coalesce(v_item->>'carbs', '0') !~ '^[0-9]+$' or coalesce(v_item->>'carbs', '0')::int > 800
        or coalesce(v_item->>'fat', '0') !~ '^[0-9]+$' or coalesce(v_item->>'fat', '0')::int > 400
      then
        raise exception 'One of the foods has a problem. Check its name and numbers.';
      end if;
      v_items := v_items || jsonb_strip_nulls(jsonb_build_object(
        'name', v_item->>'name',
        'calories', (v_item->>'calories')::int,
        'protein', coalesce(v_item->>'protein', '0')::int,
        'carbs', (v_item->>'carbs')::int,
        'fat', (v_item->>'fat')::int
      ));
    end loop;
    v_meals := v_meals || jsonb_build_object('slot', v_meal->>'slot', 'items', v_items);
  end loop;
  if exists (
    select 1 from unnest(coalesce(p_clients, '{}')) as x(id)
    where not exists (select 1 from clients c where c.user_id = x.id and c.coach_id = auth.uid())
  ) then
    raise exception 'One of those people is not your client.';
  end if;
  insert into coach_meal_plans (coach_id, client_id, name, note, meals)
  select auth.uid(), x.id, trim(p_name), coalesce(p_note, ''), v_meals
  from (select distinct unnest(p_clients) as id) x;
  get diagnostics v_count = row_count;
  if v_count = 0 then raise exception 'Choose at least one client.'; end if;
  return v_count;
end;
$$;

revoke execute on function public.send_coach_meal_plan(uuid[], text, text, jsonb) from public, anon;
grant execute on function public.send_coach_meal_plan(uuid[], text, text, jsonb) to authenticated;

-- ── AI coaching agent (2.2.1) ───────────────────────────────────────────
-- A scheduled server function (functions/coach-agent) sends each coaching
-- client a short daily check-in and a Sunday summary, and on Sundays may
-- adjust their targets within safe limits. It only works for clients who
-- allowed it (ai_checkins) and while their coach has it on and hasn't paused
-- it for them. Its messages are ordinary messages marked from_agent, so the
-- coach sees every one in the client's chat.

alter table public.coaches add column if not exists agent_on boolean not null default true;
alter table public.clients add column if not exists ai_checkins boolean not null default false;
alter table public.clients add column if not exists agent_paused boolean not null default false;
alter table public.clients add column if not exists tz text check (tz is null or char_length(tz) <= 64);
alter table public.clients add column if not exists agent_daily_on date;
alter table public.clients add column if not exists agent_weekly_on date;
alter table public.clients add column if not exists agent_nudge_on date; -- the afternoon reminder

-- the client decides whether the AI may look at their progress, and tells it their time zone
grant update (ai_checkins, tz) on public.clients to authenticated;
-- the coach switches the agent on or off for everyone
grant update (agent_on) on public.coaches to authenticated;

-- The coach pauses or resumes the agent for one client.
create or replace function public.set_client_agent(p_client uuid, p_paused boolean)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null or is_guest() then raise exception 'Please sign in first.'; end if;
  update clients set agent_paused = coalesce(p_paused, false) where user_id = p_client and coach_id = auth.uid();
  if not found then raise exception 'That person is not your client.'; end if;
end;
$$;
revoke execute on function public.set_client_agent(uuid, boolean) from public, anon;
grant execute on function public.set_client_agent(uuid, boolean) to authenticated;

-- ── AI drafts for the coach to approve (2.2.1) ─────────────────────────
-- On Sundays the coach-agent function drafts next week's workouts and a meal
-- plan for each client who allowed AI check-ins. Nothing reaches the client
-- until the coach sends it (with the normal send functions above); the coach
-- marks each draft sent or dismissed.

create table if not exists public.agent_drafts (
  id         uuid primary key default gen_random_uuid(),
  coach_id   uuid not null references public.coaches (user_id) on delete cascade,
  client_id  uuid not null references public.clients (user_id) on delete cascade,
  kind       text not null check (kind in ('workout', 'mealplan')),
  payload    jsonb not null,
  reason     text not null default '' check (char_length(reason) <= 500),
  status     text not null default 'pending' check (status in ('pending', 'sent', 'dismissed')),
  created_at timestamptz not null default now()
);
create index if not exists agent_drafts_coach_idx on public.agent_drafts (coach_id, status, created_at desc);
alter table public.agent_drafts enable row level security;

revoke all on public.agent_drafts from anon;
revoke insert, update, delete on public.agent_drafts from authenticated;
grant select, delete on public.agent_drafts to authenticated;
grant update (status) on public.agent_drafts to authenticated;

-- only the coach sees drafts, and only for their current clients (clients never see them)
drop policy if exists "coach reads own drafts" on public.agent_drafts;
create policy "coach reads own drafts" on public.agent_drafts for select to authenticated
  using (coach_id = auth.uid() and exists (select 1 from public.clients c where c.user_id = client_id and c.coach_id = auth.uid()));

drop policy if exists "coach updates own drafts" on public.agent_drafts;
create policy "coach updates own drafts" on public.agent_drafts for update to authenticated
  using (coach_id = auth.uid()) with check (coach_id = auth.uid());

drop policy if exists "coach deletes own drafts" on public.agent_drafts;
create policy "coach deletes own drafts" on public.agent_drafts for delete to authenticated
  using (coach_id = auth.uid());

-- ── Error reports ───────────────────────────────────────────────────────
-- The app sends a JavaScript error's message (no names, emails or user ids)
-- so problems can be fixed. Anyone may add a report; nobody can read them
-- through the app - view them in Supabase → Table Editor → app_errors.

create table if not exists public.app_errors (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  platform    text check (char_length(platform) <= 20),
  app_version text check (char_length(app_version) <= 40),
  os_version  text check (char_length(os_version) <= 40),
  fatal       boolean not null default false,
  message     text not null check (char_length(message) <= 1000),
  stack       text check (char_length(stack) <= 4000),
  screen      text check (char_length(screen) <= 200)
);
alter table public.app_errors enable row level security;
revoke all on public.app_errors from anon, authenticated;
grant insert (platform, app_version, os_version, fatal, message, stack, screen) on public.app_errors to anon, authenticated;
drop policy if exists "anyone reports errors" on public.app_errors;
create policy "anyone reports errors" on public.app_errors for insert to anon, authenticated with check (true);

-- ── Progress photos (private storage) ───────────────────────────────────
-- Files live at progress-photos/<client user id>/<file name>.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('progress-photos', 'progress-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/heic'])
on conflict (id) do nothing;

drop policy if exists "client manages own photos" on storage.objects;
create policy "client manages own photos" on storage.objects for all to authenticated
  using (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'progress-photos' and (storage.foldername(name))[1] = auth.uid()::text and not public.is_guest());

drop policy if exists "coach views shared photos" on storage.objects;
create policy "coach views shared photos" on storage.objects for select to authenticated
  using (
    bucket_id = 'progress-photos'
    and exists (
      select 1 from public.clients c
      -- objects.name, not name: clients has its own name column
      where c.user_id::text = (storage.foldername(objects.name))[1]
        and c.coach_id = auth.uid()
        and c.share_photos
    )
  );

-- ── Exercise videos from the coach (2.2.2) ──────────────────────────────
-- A coach films their own demo for an exercise; their clients see it on the
-- exercise's guide. Files live at exercise-videos/<coach user id>/<exercise id>.mp4,
-- and coach_videos says which exercises have one.

create table if not exists public.coach_videos (
  coach_id    uuid not null references public.coaches (user_id) on delete cascade,
  exercise_id text not null check (exercise_id ~ '^[a-z0-9-]{1,60}$'),
  path        text not null check (char_length(path) <= 200),
  updated_at  timestamptz not null default now(),
  primary key (coach_id, exercise_id)
);
alter table public.coach_videos enable row level security;
revoke all on public.coach_videos from anon;
grant select, insert, update, delete on public.coach_videos to authenticated;

drop policy if exists "coach manages own videos" on public.coach_videos;
create policy "coach manages own videos" on public.coach_videos for all to authenticated
  using (coach_id = auth.uid())
  with check (coach_id = auth.uid() and not public.is_guest() and exists (select 1 from public.coaches where user_id = auth.uid()));

drop policy if exists "client sees their coach's videos" on public.coach_videos;
create policy "client sees their coach's videos" on public.coach_videos for select to authenticated
  using (coach_id = (select c.coach_id from public.clients c where c.user_id = auth.uid()));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('exercise-videos', 'exercise-videos', false, 52428800, array['video/mp4', 'video/quicktime'])
on conflict (id) do nothing;

drop policy if exists "coach manages own exercise videos" on storage.objects;
create policy "coach manages own exercise videos" on storage.objects for all to authenticated
  using (bucket_id = 'exercise-videos' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (
    bucket_id = 'exercise-videos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_guest()
    and exists (select 1 from public.coaches where user_id = auth.uid())
  );

drop policy if exists "client watches their coach's videos" on storage.objects;
create policy "client watches their coach's videos" on storage.objects for select to authenticated
  using (
    bucket_id = 'exercise-videos'
    and (storage.foldername(objects.name))[1] = (select c.coach_id::text from public.clients c where c.user_id = auth.uid())
  );

-- ── Coach access: free trial, then on/off by the app owner (2.2.4) ──────
-- New coaches get a 30-day trial. After it ends (or when the owner pauses
-- them) a coach can't see clients, send anything, or take new clients.
-- Coaches who existed before this was added keep full access ('active').

alter table public.coaches add column if not exists status text not null default 'active'
  check (status in ('trial', 'active', 'paused'));
alter table public.coaches alter column status set default 'trial';
alter table public.coaches add column if not exists trial_ends_at timestamptz not null default (now() + interval '30 days');

-- The app owner(s). Add yourself once in the SQL Editor (see the setup steps).
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users on delete cascade
);
alter table public.app_admins enable row level security; -- no policies: only the functions below read it
revoke all on public.app_admins from anon, authenticated;

create or replace function public.coach_active(p_coach uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from coaches
    where user_id = p_coach and (status = 'active' or (status = 'trial' and trial_ends_at > now()))
  )
$$;

create or replace function public.is_app_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from app_admins where user_id = auth.uid()) $$;

-- A locked coach sees no clients (their clients still see them, and keep their own data).
drop policy if exists "coach reads their clients" on public.clients;
create policy "coach reads their clients" on public.clients for select to authenticated
  using (coach_id = auth.uid() and public.coach_active(auth.uid()));

drop policy if exists "coach messages own clients" on public.messages;
create policy "coach messages own clients" on public.messages for insert to authenticated
  with check (
    coach_id = auth.uid()
    and not from_client
    and not from_agent -- only the server's AI agent posts those
    and public.coach_active(auth.uid())
    and exists (select 1 from public.clients c where c.user_id = client_id and c.coach_id = auth.uid())
  );

drop policy if exists "coach views shared photos" on storage.objects;
create policy "coach views shared photos" on storage.objects for select to authenticated
  using (
    bucket_id = 'progress-photos'
    and public.coach_active(auth.uid())
    and exists (
      select 1 from public.clients c
      -- objects.name, not name: clients has its own name column
      where c.user_id::text = (storage.foldername(objects.name))[1]
        and c.coach_id = auth.uid()
        and c.share_photos
    )
  );

-- Sending workouts, meal plans and targets, and taking new clients, need an active coach.
-- (These wrap the checks at the top of each function; see the triggers below.)
create or replace function public.require_active_coach()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not coach_active(new.coach_id) then
    raise exception 'This coach account isn''t active. Contact Fat2Flat to continue coaching.';
  end if;
  return new;
end;
$$;

drop trigger if exists coach_workouts_need_active on public.coach_workouts;
create trigger coach_workouts_need_active before insert on public.coach_workouts
  for each row execute function public.require_active_coach();
drop trigger if exists coach_meal_plans_need_active on public.coach_meal_plans;
create trigger coach_meal_plans_need_active before insert on public.coach_meal_plans
  for each row execute function public.require_active_coach();

-- New clients can't join a locked coach; clients already with them can update their own row.
create or replace function public.require_active_coach_on_join()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if (tg_op = 'INSERT' or new.coach_id is distinct from old.coach_id) and not coach_active(new.coach_id) then
    raise exception 'This coach isn''t taking new clients right now.';
  end if;
  return new;
end;
$$;
drop trigger if exists clients_join_active_coach on public.clients;
create trigger clients_join_active_coach before insert or update of coach_id on public.clients
  for each row execute function public.require_active_coach_on_join();

-- Coach targets for a client also need an active coach.
create or replace function public.require_active_coach_targets()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.coach_targets is distinct from old.coach_targets and new.coach_targets is not null and not coach_active(new.coach_id) then
    raise exception 'This coach account isn''t active. Contact Fat2Flat to continue coaching.';
  end if;
  return new;
end;
$$;
drop trigger if exists clients_targets_active_coach on public.clients;
create trigger clients_targets_active_coach before update of coach_targets on public.clients
  for each row execute function public.require_active_coach_targets();

-- The owner's view: every coach, their access, and their clients (names and when last active).
create or replace function public.admin_coaches()
returns table (
  user_id uuid, name text, code text, status text, trial_ends_at timestamptz, created_at timestamptz,
  client_count integer, active_7d integer, clients jsonb
)
language plpgsql stable security definer set search_path = public
as $$
begin
  if not is_app_admin() then raise exception 'Not allowed.'; end if;
  return query
    select co.user_id, co.name, co.code, co.status, co.trial_ends_at, co.created_at,
           count(cl.user_id)::integer,
           count(cl.user_id) filter (where cl.updated_at > now() - interval '7 days')::integer,
           coalesce(jsonb_agg(jsonb_build_object('name', cl.name, 'joined_at', cl.joined_at, 'updated_at', cl.updated_at)
                              order by cl.updated_at desc) filter (where cl.user_id is not null), '[]'::jsonb)
    from coaches co
    left join clients cl on cl.coach_id = co.user_id
    group by co.user_id
    order by co.created_at desc;
end;
$$;

-- The owner turns a coach on ('active'), off ('paused'), or gives more trial days.
create or replace function public.admin_set_coach(p_coach uuid, p_status text, p_trial_days integer default null)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  if not is_app_admin() then raise exception 'Not allowed.'; end if;
  if p_status not in ('trial', 'active', 'paused') then raise exception 'Unknown status.'; end if;
  if p_trial_days is not null and (p_trial_days < 1 or p_trial_days > 365) then raise exception 'Trial days must be 1 to 365.'; end if;
  update coaches
     set status = p_status,
         trial_ends_at = case when p_trial_days is null then trial_ends_at
                              else greatest(trial_ends_at, now()) + make_interval(days => p_trial_days) end
   where user_id = p_coach;
  if not found then raise exception 'No such coach.'; end if;
end;
$$;

revoke execute on function public.admin_coaches() from public, anon;
revoke execute on function public.admin_set_coach(uuid, text, integer) from public, anon;
grant execute on function public.admin_coaches(), public.admin_set_coach(uuid, text, integer), public.is_app_admin(), public.coach_active(uuid) to authenticated;
