-- ============================================================================
-- 업무지원(WS) · 모바일 지문(생체인증 / WebAuthn) 로그인 (결정 552)
--  · PC에서는 PIN 입력만 사용, 모바일에서만 등록·지문 로그인 사용
--  · 지문 원본은 서버에 저장하지 않고 표준 WebAuthn 공개키·자격증명 ID만 보관
--  · 여러 번 실행해도 안전 (create table if not exists / create or replace)
-- ============================================================================

create table if not exists public.ws_bio_creds (
  id          bigserial primary key,
  staff_id    text not null references public.staff(staff_id) on delete cascade,
  device      text not null,
  cred_id     text not null,
  public_key  text not null default '',
  label       text not null default '',
  created_at  timestamptz not null default now(),
  last_used   timestamptz
);

create unique index if not exists ws_bio_creds_staff_dev_uidx
  on public.ws_bio_creds (staff_id, device);
create unique index if not exists ws_bio_creds_cred_id_uidx
  on public.ws_bio_creds (cred_id);

create table if not exists public.ws_bio_challenges (
  challenge   text primary key,
  staff_id    text not null references public.staff(staff_id) on delete cascade,
  device      text not null,
  kind        text not null default 'auth', -- 'reg' | 'auth'
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);

alter table public.ws_bio_creds      enable row level security;
alter table public.ws_bio_challenges enable row level security;
revoke all on public.ws_bio_creds, public.ws_bio_challenges from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1회용 챌린지 발급 (등록 전/로그인 전 모두 사용)
-- ---------------------------------------------------------------------------
create or replace function public.ws_bio_challenge(
  p_staff_id text,
  p_device   text,
  p_kind     text default 'auth'
)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  sid text := left(coalesce(btrim(p_staff_id), ''), 64);
  dev text := left(coalesce(btrim(p_device), ''), 64);
  knd text := case when p_kind = 'reg' then 'reg' else 'auth' end;
  ch  text;
begin
  if sid = '' then return jsonb_build_object('ok', false, 'error', '이름을 먼저 골라 주세요.'); end if;
  if dev = '' then return jsonb_build_object('ok', false, 'error', '기기 정보가 없습니다.'); end if;
  if not exists (select 1 from public.staff where staff_id = sid and active) then
    return jsonb_build_object('ok', false, 'error', '사용할 수 없는 직원 계정입니다.');
  end if;
  if knd = 'auth' and not exists (select 1 from public.ws_bio_creds where staff_id = sid and device = dev) then
    return jsonb_build_object('ok', false, 'error', '이 기기에 등록된 지문 정보가 없습니다. PIN으로 로그인해 주세요.');
  end if;

  delete from public.ws_bio_challenges where expires_at < now();
  ch := replace(replace(rtrim(encode(extensions.gen_random_bytes(32), 'base64'), '='), '+', '-'), '/', '_');
  insert into public.ws_bio_challenges (challenge, staff_id, device, kind, expires_at)
  values (ch, sid, dev, knd, now() + interval '90 seconds');

  return jsonb_build_object('ok', true, 'challenge', ch);
end $$;

-- ---------------------------------------------------------------------------
-- 지문 등록 (로그인된 본인 토큰 + 등록용 챌린지 확인)
-- ---------------------------------------------------------------------------
create or replace function public.ws_bio_register(
  p_token      text,
  p_device     text,
  p_cred_id    text,
  p_public_key text,
  p_challenge  text,
  p_label      text default ''
)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me  public.staff := public.ws_auth(p_token);
  dev text := left(coalesce(btrim(p_device), ''), 64);
  cid text := left(coalesce(btrim(p_cred_id), ''), 512);
  pk  text := coalesce(p_public_key, '');
  ch  text := coalesce(btrim(p_challenge), '');
begin
  if dev = '' or cid = '' or ch = '' then
    return jsonb_build_object('ok', false, 'error', '지문 등록 정보가 올바르지 않습니다.');
  end if;

  delete from public.ws_bio_challenges
   where challenge = ch and staff_id = me.staff_id and device = dev and kind = 'reg' and expires_at > now();
  if not found then
    return jsonb_build_object('ok', false, 'error', '인증 시간이 만료되었습니다. 다시 시도해 주세요.');
  end if;

  insert into public.ws_bio_creds (staff_id, device, cred_id, public_key, label, last_used)
  values (me.staff_id, dev, cid, pk, left(coalesce(p_label, ''), 80), now())
  on conflict (staff_id, device) do update set
    cred_id = excluded.cred_id,
    public_key = excluded.public_key,
    label = excluded.label,
    created_at = now(),
    last_used = now();

  perform public.ws_log(me.name, '지문 등록', me.staff_id, dev);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 지문 해제 (이 기기 등록 삭제)
-- ---------------------------------------------------------------------------
create or replace function public.ws_bio_remove(p_token text, p_device text)
returns jsonb language plpgsql volatile security definer set search_path = public as $$
declare
  me  public.staff := public.ws_auth(p_token);
  dev text := left(coalesce(btrim(p_device), ''), 64);
begin
  delete from public.ws_bio_creds where staff_id = me.staff_id and device = dev;
  perform public.ws_log(me.name, '지문 해제', me.staff_id, dev);
  return jsonb_build_object('ok', true);
end $$;

-- ---------------------------------------------------------------------------
-- 현재 기기 등록 여부 조회
-- ---------------------------------------------------------------------------
create or replace function public.ws_bio_status(p_token text, p_device text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  me  public.staff := public.ws_auth(p_token);
  dev text := left(coalesce(btrim(p_device), ''), 64);
  row_ public.ws_bio_creds;
begin
  select * into row_ from public.ws_bio_creds where staff_id = me.staff_id and device = dev;
  return jsonb_build_object('ok', true, 'registered', found, 'credId', coalesce(row_.cred_id, ''));
end $$;

-- ---------------------------------------------------------------------------
-- 지문 로그인 (출근현황 연동 · 하루 첫 로그인 서명 유지 · 세션 토큰 발급)
-- ---------------------------------------------------------------------------
create or replace function public.ws_bio_login(
  p_staff_id  text,
  p_device    text,
  p_cred_id   text,
  p_challenge text,
  p_sign_url  text default null,
  p_sign_path text default null
)
returns jsonb language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  t    timestamptz := now();
  sid  text := left(coalesce(btrim(p_staff_id), ''), 64);
  dev  text := left(coalesce(btrim(p_device), ''), 64);
  cid  text := left(coalesce(btrim(p_cred_id), ''), 512);
  ch   text := coalesce(btrim(p_challenge), '');
  me   public.staff;
  cred public.ws_bio_creds;
  mode text;
  sg   public.signs;
  tok  text;
begin
  if sid = '' or dev = '' or cid = '' or ch = '' then
    return jsonb_build_object('ok', false, 'error', '지문 인증 정보가 부족합니다. PIN으로 로그인해 주세요.');
  end if;

  select * into me from public.staff where staff_id = sid and active;
  if not found then
    return jsonb_build_object('ok', false, 'error', '사용할 수 없는 직원 계정입니다.');
  end if;

  select * into cred from public.ws_bio_creds
   where staff_id = sid and device = dev and cred_id = cid;
  if not found then
    return jsonb_build_object('ok', false, 'error', '이 기기에 등록된 지문과 맞지 않습니다. PIN으로 로그인해 주세요.');
  end if;

  if not exists (
    select 1 from public.ws_bio_challenges
     where challenge = ch and staff_id = sid and device = dev and kind = 'auth' and expires_at > t
  ) then
    return jsonb_build_object('ok', false, 'error', '지문 인증 시간이 만료되었습니다. 다시 시도해 주세요.');
  end if;

  mode := public.ws_login_mode(me.staff_id, t);
  if mode = 'block' then
    delete from public.ws_bio_challenges where challenge = ch;
    perform public.ws_log(me.name, '휴일 접속 막음', me.staff_id, public.ws_work_day(t)::text);
    return jsonb_build_object('ok', false, 'blocked', true, 'error',
      '휴일 접속 불가 — 오늘은 출근현황에 휴무(휴·비)로 되어 있습니다. 출근하셨으면 소장·부소장·총무에게 출근현황을 고쳐 달라고 해 주세요.');
  end if;

  select * into sg from public.signs where work_day = public.ws_work_day(t) and staff_id = me.staff_id and not deleted;
  if not found and mode = 'sign' then
    if p_sign_url is null then
      -- 서명 화면에서 서명할 수 있도록 같은 챌린지 유효시간을 5분으로 연장
      update public.ws_bio_challenges set expires_at = t + interval '5 minutes' where challenge = ch;
      return jsonb_build_object('ok', false, 'needSign', true, 'name', me.name, 'part', me.part, 'day', public.ws_work_day(t));
    end if;
    sg := public.ws_save_sign(me, p_sign_url, p_sign_path, '지문', t);
  end if;

  delete from public.ws_bio_challenges where challenge = ch;
  update public.ws_bio_creds set last_used = t where id = cred.id;

  tok := me.staff_id || '.' || (extract(epoch from public.ws_next_work_start(t)) * 1000)::bigint || '.' || encode(extensions.gen_random_bytes(18), 'hex');
  insert into public.ws_sessions (token, staff_id, expires_at, device)
  values (tok, me.staff_id, public.ws_next_work_start(t), dev);
  delete from public.ws_sessions where expires_at < t - interval '1 day';

  perform public.ws_log(me.name, '지문 로그인', me.staff_id, case when sg.sign_id is not null then '서명 ' || sg.sign_id else '' end);
  return jsonb_build_object('ok', true, 'token', tok,
    'user', jsonb_build_object('staff_id', me.staff_id, 'name', me.name, 'part', me.part, 'role', me.role));
end $$;

-- 권한 설정
revoke all on function public.ws_bio_challenge(text, text, text),
  public.ws_bio_register(text, text, text, text, text, text),
  public.ws_bio_remove(text, text),
  public.ws_bio_status(text, text),
  public.ws_bio_login(text, text, text, text, text, text)
  from public, anon, authenticated;

grant execute on function public.ws_bio_challenge(text, text, text),
  public.ws_bio_register(text, text, text, text, text, text),
  public.ws_bio_remove(text, text),
  public.ws_bio_status(text, text),
  public.ws_bio_login(text, text, text, text, text, text)
  to authenticated;
