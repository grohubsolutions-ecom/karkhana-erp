-- 0139_pos_head_office.sql
--
-- HEAD OFFICE RUNS THE STOCK. SHOPS SELL, SPEND AND CLOSE.
--
--   · Top Shop: stock comes in at Head Office only (GRN), is SENT to a shop on
--     a numbered transfer, and reaches the shop's stock only when the shop
--     RECEIVES it. Short or extra on receipt is recorded, not hidden.
--   · Fashion Collection DHA / Paragon keep their own stock control (own GRN).
--   · A shop login is tied to its shop and cannot bill, count or look at
--     another one. Shops cannot remove an expense or reopen a day.
--   · MONTHLY COUNT: Head Office opens it, the shop scans the shelf without
--     being shown what the system expects, Head Office approves the variance.
--
-- Nothing is erased anywhere: assignments are switched off, not removed.
-- (pos_stock_moves.kind was widened first: transfer_out, transfer_in, count.)

alter table pos_shops add column if not exists kind text not null default 'shop' check (kind in ('shop','ho'));
alter table pos_shops add column if not exists own_stock boolean not null default false;
update pos_shops set own_stock = true where catalog in ('FC_DHA','FC_PG');
insert into pos_shops (branch_id, catalog, receipt_title, kind, own_stock)
select id, 'TS', name, 'ho', true from retail_branches where code = 'HEAD_OFFICE'
on conflict (branch_id) do update set kind = 'ho', own_stock = true;

-- ── roles a shop login can be given in Administration ───────────────────────
insert into roles (code, name, description, is_system) values
  ('shop_cashier', 'Shop Cashier',       'Shop till: sale, expense, closing, price check, receive stock, count stock', false),
  ('shop_stock',   'Shop Stock Keeper',  'Shop Cashier plus own stock in and products (Fashion Collection shops)', false),
  ('shop_office',  'Shops Head Office',  'Everything in Shop Testing for every shop', false)
on conflict (code) do nothing;
insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r join permissions p on
     (r.code = 'shop_cashier' and p.code = 'pos.sell')
  or (r.code = 'shop_stock'   and p.code in ('pos.sell','pos.stock'))
  or (r.code = 'shop_office'  and p.code like 'pos.%')
 where not exists (select 1 from role_permissions rp where rp.role_id = r.id and rp.permission_id = p.id);

-- ── which login belongs to which shop ───────────────────────────────────────
create table if not exists pos_user_shops (
  user_id   uuid   not null references app_users(id),
  branch_id bigint not null references pos_shops(branch_id),
  active    boolean not null default true,
  primary key (user_id, branch_id)
);
alter table pos_user_shops enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where tablename = 'pos_user_shops' and policyname = 'pos_user_shops_read') then
    create policy pos_user_shops_read on pos_user_shops for select to authenticated using ((select pos_any()));
  end if;
end $$;

/* May this login act for this shop?
   Office (pos.manage): every shop. A login assigned to shops: only those.
   A login assigned to none: every shop only if it holds stock or reports
   rights — a plain cashier with no shop yet can open nothing. */
create or replace function pos_allowed(p_branch bigint) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select has_permission('pos.manage')
      or exists (select 1 from pos_user_shops where user_id = auth.uid() and branch_id = p_branch and active)
      or (not exists (select 1 from pos_user_shops where user_id = auth.uid() and active)
          and (has_permission('pos.stock') or has_permission('pos.reports')))
$$;

-- Every till function starts by calling pos_shop(), so the lock lives here once.
create or replace function pos_shop(p_branch bigint) returns pos_shops
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s pos_shops;
begin
  select * into s from pos_shops where branch_id = p_branch;
  if not found or not s.enabled then raise exception 'This shop is not set up for Shop Testing'; end if;
  if not pos_allowed(p_branch) then raise exception 'This login is not assigned to this shop'; end if;
  return s;
end $$;

create or replace function pos_my_shops() returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not pos_any() then '[]'::jsonb else coalesce((
    select jsonb_agg(to_jsonb(s) || jsonb_build_object('name', b.name) order by (s.kind = 'ho') desc, b.name)
      from pos_shops s join retail_branches b on b.id = s.branch_id
     where s.enabled and pos_allowed(s.branch_id)), '[]'::jsonb) end
$$;

create or replace function pos_users() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not has_permission('pos.manage') then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.full_name, 'email', u.email,
        'roles', (select coalesce(jsonb_agg(distinct r.name), '[]'::jsonb) from user_roles ur join roles r on r.id = ur.role_id where ur.user_id = u.id),
        'shops', (select coalesce(jsonb_agg(us.branch_id), '[]'::jsonb) from pos_user_shops us where us.user_id = u.id and us.active))
      order by u.full_name)
      from app_users u
     where u.status = 'active' and not u.is_super_admin and exists (
       select 1 from user_roles ur join role_permissions rp on rp.role_id = ur.role_id
         join permissions p on p.id = rp.permission_id where ur.user_id = u.id and p.code like 'pos.%')), '[]'::jsonb);
end $$;

create or replace function pos_assign_user(p_user uuid, p_branches bigint[]) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_permission('pos.manage') then raise exception 'Not allowed'; end if;
  update pos_user_shops set active = (branch_id = any(coalesce(p_branches, '{}'))) where user_id = p_user;
  insert into pos_user_shops (user_id, branch_id)
  select p_user, b from unnest(coalesce(p_branches, '{}')) b
  on conflict (user_id, branch_id) do update set active = true;
end $$;

-- A shop cannot take back an expense; the office can.
create or replace function pos_void_expense(p_id bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_permission('pos.manage') then raise exception 'Only Head Office can remove an expense'; end if;
  update pos_expenses_all set voided_at = now(), voided_name = pos_user_name() where id = p_id and voided_at is null;
end $$;

-- Stock in: only where the shop controls its own stock (Head Office, FC shops).
create or replace function pos_post_grn(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s pos_shops; v_branch bigint := (p->>'branch_id')::bigint; v_id bigint; v_no text;
        x jsonb; pr pos_products; v_qty numeric; v_cost numeric; v_price numeric; tq numeric := 0; tc numeric := 0;
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  s := pos_shop(v_branch);
  if not s.own_stock then raise exception 'Stock for this shop comes from Head Office. Receive it at Head Office and use Send to Shop.'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]'::jsonb)) = 0 then raise exception 'Add at least one item'; end if;
  v_no := 'GRN-' || lpad(pos_next_no(v_branch, 'grn')::text, 5, '0');
  insert into pos_grns (branch_id, grn_no, supplier, invoice_ref, note, created_name)
  values (v_branch, v_no, nullif(btrim(p->>'supplier'), ''), nullif(btrim(p->>'invoice_ref'), ''),
          nullif(btrim(p->>'note'), ''), pos_user_name())
  returning id into v_id;
  for x in select * from jsonb_array_elements(p->'lines') loop
    select * into pr from pos_products where id = (x->>'product_id')::bigint and catalog = s.catalog;
    if not found then raise exception 'An item is not in this shop''s product list'; end if;
    v_qty := (x->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be more than zero (%)', pr.name; end if;
    v_cost := coalesce((x->>'cost_price')::numeric, pr.cost_price);
    v_price := coalesce((x->>'retail_price')::numeric, pr.retail_price);
    insert into pos_grn_lines (grn_id, product_id, qty, cost_price, retail_price) values (v_id, pr.id, v_qty, v_cost, v_price);
    update pos_products set cost_price = v_cost, retail_price = v_price, updated_at = now()
     where id = pr.id and (cost_price <> v_cost or retail_price <> v_price);
    perform pos_move(v_branch, pr.id, v_qty, 'grn', v_no, null);
    tq := tq + v_qty; tc := tc + v_qty * v_cost;
  end loop;
  update pos_grns set total_qty = tq, total_cost = tc where id = v_id;
  return jsonb_build_object('id', v_id, 'grn_no', v_no, 'total_qty', tq, 'total_cost', tc);
end $$;

-- ── transfers: Head Office → shop ───────────────────────────────────────────
create table if not exists pos_transfers (
  id             bigserial primary key,
  transfer_no    text not null unique,
  from_branch    bigint not null references retail_branches(id),
  to_branch      bigint not null references retail_branches(id),
  status         text not null default 'sent' check (status in ('sent','received')),
  total_sent     numeric not null default 0,
  total_received numeric,
  note           text,
  sent_by        uuid default auth.uid(),
  sent_name      text,
  sent_at        timestamptz not null default now(),
  received_name  text,
  received_at    timestamptz,
  receive_note   text
);
create table if not exists pos_transfer_lines (
  id           bigserial primary key,
  transfer_id  bigint not null references pos_transfers(id) on delete cascade,
  product_id   bigint not null references pos_products(id),
  qty_sent     numeric not null,
  qty_received numeric
);
create index if not exists pos_transfer_lines_t on pos_transfer_lines (transfer_id);
create index if not exists pos_transfers_to on pos_transfers (to_branch, status);

create or replace function pos_send_transfer(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare f pos_shops; t pos_shops; v_id bigint; v_no text; x jsonb; pr pos_products; v_qty numeric; v_have numeric; tq numeric := 0;
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  f := pos_shop((p->>'from_branch')::bigint);
  select * into t from pos_shops where branch_id = (p->>'to_branch')::bigint and enabled;
  if not found then raise exception 'Choose the shop to send to'; end if;
  if t.branch_id = f.branch_id then raise exception 'Choose a different shop'; end if;
  if t.catalog <> f.catalog then raise exception 'These two shops do not share a product list'; end if;
  if jsonb_array_length(coalesce(p->'lines', '[]'::jsonb)) = 0 then raise exception 'Scan at least one item'; end if;
  v_no := 'TR-' || lpad(pos_next_no(0, 'transfer')::text, 5, '0');
  insert into pos_transfers (transfer_no, from_branch, to_branch, note, sent_name)
  values (v_no, f.branch_id, t.branch_id, nullif(btrim(p->>'note'), ''), pos_user_name()) returning id into v_id;
  for x in select * from jsonb_array_elements(p->'lines') loop
    select * into pr from pos_products where id = (x->>'product_id')::bigint and catalog = f.catalog;
    if not found then raise exception 'An item is not in this product list'; end if;
    v_qty := (x->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be more than zero (%)', pr.name; end if;
    select coalesce((select qty from pos_stock where branch_id = f.branch_id and product_id = pr.id), 0) into v_have;
    if v_qty > v_have then raise exception '% — only % in stock here, cannot send %', pr.name, v_have, v_qty; end if;
    insert into pos_transfer_lines (transfer_id, product_id, qty_sent) values (v_id, pr.id, v_qty);
    perform pos_move(f.branch_id, pr.id, -v_qty, 'transfer_out', v_no, null);
    tq := tq + v_qty;
  end loop;
  update pos_transfers set total_sent = tq where id = v_id;
  return jsonb_build_object('id', v_id, 'transfer_no', v_no, 'total_sent', tq);
end $$;

/* p_lines = [{line_id, qty}] — what the shop actually found in the box.
   Leave p_lines null to accept everything as sent. A difference needs a note,
   and stays on the transfer for Head Office to see. */
create or replace function pos_receive_transfer(p_transfer bigint, p_lines jsonb default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare t pos_transfers; l pos_transfer_lines; v_qty numeric; tr numeric := 0; v_diff boolean := false;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  select * into t from pos_transfers where id = p_transfer for update;
  if not found then raise exception 'Transfer not found'; end if;
  if t.status <> 'sent' then raise exception '% was already received', t.transfer_no; end if;
  perform pos_shop(t.to_branch);
  for l in select * from pos_transfer_lines where transfer_id = t.id order by id loop
    v_qty := coalesce((select (e->>'qty')::numeric from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) e
                        where (e->>'line_id')::bigint = l.id), case when p_lines is null then l.qty_sent else 0 end);
    if v_qty < 0 then raise exception 'Quantity cannot be less than zero'; end if;
    if v_qty <> l.qty_sent then v_diff := true; end if;
    update pos_transfer_lines set qty_received = v_qty where id = l.id;
    if v_qty > 0 then perform pos_move(t.to_branch, l.product_id, v_qty, 'transfer_in', t.transfer_no, null); end if;
    tr := tr + v_qty;
  end loop;
  if v_diff and nullif(btrim(p_note), '') is null then raise exception 'The count is different from what was sent. Write what is short or extra.'; end if;
  update pos_transfers set status = 'received', total_received = tr, received_name = pos_user_name(),
         received_at = now(), receive_note = nullif(btrim(p_note), '') where id = t.id;
  return jsonb_build_object('transfer_no', t.transfer_no, 'total_received', tr, 'different', v_diff);
end $$;

create or replace function pos_transfers_for(p_branch bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pos_any() then raise exception 'Not allowed'; end if;
  perform pos_shop(p_branch);
  return coalesce((
    select jsonb_agg(to_jsonb(t) || jsonb_build_object(
        'from_name', fb.name, 'to_name', tb.name,
        'lines', (select jsonb_agg(jsonb_build_object('id', l.id, 'product_id', l.product_id, 'barcode', p.barcode, 'name', p.name,
                    'price', p.retail_price, 'qty_sent', l.qty_sent, 'qty_received', l.qty_received) order by l.id)
                    from pos_transfer_lines l join pos_products p on p.id = l.product_id where l.transfer_id = t.id))
      order by (t.status = 'sent') desc, t.id desc)
      from (select * from pos_transfers where (from_branch = p_branch or to_branch = p_branch) order by id desc limit 40) t
      join retail_branches fb on fb.id = t.from_branch join retail_branches tb on tb.id = t.to_branch), '[]'::jsonb);
end $$;

-- ── the monthly stock count ─────────────────────────────────────────────────
create table if not exists pos_counts (
  id             bigserial primary key,
  branch_id      bigint not null references retail_branches(id),
  count_no       text not null,
  status         text not null default 'open' check (status in ('open','submitted','approved','cancelled')),
  note           text,
  opened_name    text, opened_at timestamptz not null default now(),
  submitted_name text, submitted_at timestamptz,
  approved_name  text, approved_at timestamptz,
  pieces_counted numeric, short_pieces numeric, short_value numeric, extra_pieces numeric, extra_value numeric
);
create unique index if not exists pos_counts_one_live on pos_counts (branch_id) where status in ('open','submitted');
create table if not exists pos_count_lines (
  count_id   bigint not null references pos_counts(id) on delete cascade,
  product_id bigint not null references pos_products(id),
  counted    numeric not null default 0,
  counted_at timestamptz not null default now(),
  expected   numeric, variance numeric, cost_price numeric,
  primary key (count_id, product_id)
);

do $$
declare t text;
begin
  foreach t in array array['pos_transfers','pos_transfer_lines','pos_counts','pos_count_lines'] loop
    execute format('alter table %I enable row level security', t);
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_read') then
      execute format('create policy %I on %I for select to authenticated using ((select pos_any()))', t || '_read', t);
    end if;
  end loop;
end $$;

create or replace function pos_count_open(p_branch bigint, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id bigint; v_no text;
begin
  if not pos_can('pos.stock') then raise exception 'Only Head Office or the stock keeper can start a count'; end if;
  perform pos_shop(p_branch);
  if exists (select 1 from pos_counts where branch_id = p_branch and status in ('open','submitted')) then
    raise exception 'This shop already has a count in progress';
  end if;
  v_no := 'CNT-' || lpad(pos_next_no(p_branch, 'count')::text, 4, '0');
  insert into pos_counts (branch_id, count_no, note, opened_name) values (p_branch, v_no, nullif(btrim(p_note), ''), pos_user_name())
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'count_no', v_no);
end $$;

-- One scan = +1. p_set = true writes the figure instead (to fix a miscount).
create or replace function pos_count_scan(p_count bigint, p_product bigint, p_qty numeric default 1, p_set boolean default false)
returns numeric language plpgsql security definer set search_path = public, pg_temp as $$
declare c pos_counts; s pos_shops; v numeric;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  select * into c from pos_counts where id = p_count;
  if not found or c.status <> 'open' then raise exception 'This count is not open'; end if;
  s := pos_shop(c.branch_id);
  if not exists (select 1 from pos_products where id = p_product and catalog = s.catalog) then
    raise exception 'This item is not in this shop''s product list';
  end if;
  insert into pos_count_lines (count_id, product_id, counted) values (p_count, p_product, greatest(p_qty, 0))
  on conflict (count_id, product_id) do update
    set counted = greatest(case when p_set then p_qty else pos_count_lines.counted + p_qty end, 0), counted_at = now()
  returning counted into v;
  return v;
end $$;

-- What the shop sees: only what it has scanned. Never the expected figure.
create or replace function pos_count_current(p_branch bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not pos_any() then raise exception 'Not allowed'; end if;
  perform pos_shop(p_branch);
  return (select to_jsonb(c) || jsonb_build_object(
      'pieces', (select coalesce(sum(counted), 0) from pos_count_lines where count_id = c.id),
      'lines', (select coalesce(jsonb_agg(jsonb_build_object('product_id', l.product_id, 'barcode', p.barcode, 'name', p.name, 'counted', l.counted)
                  order by l.counted_at desc), '[]'::jsonb)
                  from pos_count_lines l join pos_products p on p.id = l.product_id where l.count_id = c.id))
    from pos_counts c where c.branch_id = p_branch and c.status in ('open','submitted'));
end $$;

create or replace function pos_count_submit(p_count bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c pos_counts;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  select * into c from pos_counts where id = p_count;
  if not found or c.status <> 'open' then raise exception 'This count is not open'; end if;
  perform pos_shop(c.branch_id);
  update pos_counts set status = 'submitted', submitted_name = pos_user_name(), submitted_at = now() where id = p_count;
end $$;

/* COUNTED vs EXPECTED, per product, right now.
   The shop keeps selling while it counts. A piece scanned at 2pm and sold at
   3pm is not missing — so anything that moved AFTER a product was scanned is
   applied to its counted figure before comparing with today's stock. */
create or replace function pos_count_calc(p_count bigint)
returns table (product_id bigint, counted numeric, expected numeric)
language sql stable security definer set search_path = public, pg_temp as $$
  with c as (select * from pos_counts where id = p_count),
  ln as (select l.product_id,
                l.counted + coalesce((select sum(m.qty) from pos_stock_moves m, c
                                       where m.branch_id = c.branch_id and m.product_id = l.product_id
                                         and m.created_at > l.counted_at), 0) as counted
           from pos_count_lines l where l.count_id = p_count),
  st as (select s.product_id, s.qty from pos_stock s, c where s.branch_id = c.branch_id and s.qty <> 0)
  select coalesce(ln.product_id, st.product_id), coalesce(ln.counted, 0), coalesce(st.qty, 0)
    from ln full join st on st.product_id = ln.product_id
$$;
revoke execute on function pos_count_calc(bigint) from public, anon, authenticated;

create or replace function pos_count_review(p_count bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare c pos_counts;
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  select * into c from pos_counts where id = p_count;
  if not found then raise exception 'Count not found'; end if;
  perform pos_shop(c.branch_id);
  return to_jsonb(c) || jsonb_build_object('lines', coalesce((
    select jsonb_agg(jsonb_build_object('barcode', p.barcode, 'name', p.name, 'counted', q.counted, 'expected', q.expected,
             'variance', q.counted - q.expected, 'value', (q.counted - q.expected) * p.cost_price)
             order by (q.counted - q.expected) * p.cost_price)
      from (select product_id, counted, expected from pos_count_calc(c.id) where c.status <> 'approved'
            union all
            select product_id, counted, expected from pos_count_lines where count_id = c.id and c.status = 'approved') q
      join pos_products p on p.id = q.product_id
     where q.counted <> q.expected), '[]'::jsonb));
end $$;

create or replace function pos_count_approve(p_count bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare c pos_counts; l record; r jsonb;
begin
  if not has_permission('pos.manage') then raise exception 'Only Head Office can approve a count'; end if;
  select * into c from pos_counts where id = p_count for update;
  if not found or c.status not in ('open','submitted') then raise exception 'This count cannot be approved'; end if;
  insert into pos_count_lines (count_id, product_id, counted, expected, variance, cost_price)
  select c.id, q.product_id, q.counted, q.expected, q.counted - q.expected, p.cost_price
    from pos_count_calc(c.id) q join pos_products p on p.id = q.product_id
  on conflict (count_id, product_id) do update
    set counted = excluded.counted, expected = excluded.expected, variance = excluded.variance, cost_price = excluded.cost_price;
  for l in select product_id, variance from pos_count_lines where count_id = c.id and variance <> 0 loop
    perform pos_move(c.branch_id, l.product_id, l.variance, 'count', c.count_no, 'Stock count');
  end loop;
  update pos_counts set status = 'approved', approved_name = pos_user_name(), approved_at = now(),
    pieces_counted = (select coalesce(sum(counted), 0) from pos_count_lines where count_id = c.id),
    short_pieces   = (select coalesce(-sum(variance), 0) from pos_count_lines where count_id = c.id and variance < 0),
    short_value    = (select coalesce(-sum(variance * cost_price), 0) from pos_count_lines where count_id = c.id and variance < 0),
    extra_pieces   = (select coalesce(sum(variance), 0) from pos_count_lines where count_id = c.id and variance > 0),
    extra_value    = (select coalesce(sum(variance * cost_price), 0) from pos_count_lines where count_id = c.id and variance > 0)
   where id = c.id returning to_jsonb(pos_counts) into r;
  return r;
end $$;

create or replace function pos_count_cancel(p_count bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_permission('pos.manage') then raise exception 'Only Head Office can cancel a count'; end if;
  update pos_counts set status = 'cancelled' where id = p_count and status in ('open','submitted');
end $$;

-- ── Head Office: every shop on one page ─────────────────────────────────────
create or replace function pos_overview() returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare d date := pos_today();
begin
  if not pos_can('pos.reports') then raise exception 'Not allowed'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'branch_id', s.branch_id, 'name', b.name, 'kind', s.kind, 'catalog', s.catalog, 'own_stock', s.own_stock,
      'bills',    (select count(*) from pos_sales x where x.branch_id = s.branch_id and x.sale_date = d and x.kind = 'sale'),
      'net',      (select coalesce(sum(net), 0) from pos_sales x where x.branch_id = s.branch_id and x.sale_date = d),
      'expenses', (select coalesce(sum(amount), 0) from pos_expenses e where e.branch_id = s.branch_id and e.expense_date = d),
      'closed',   (select to_jsonb(k) from (select counted_cash, difference, note, closed_name from pos_closings
                     where branch_id = s.branch_id and close_date = d) k),
      'last_close', (select to_jsonb(k) from (select close_date, difference from pos_closings
                     where branch_id = s.branch_id order by close_date desc limit 1) k),
      'pieces',   (select coalesce(sum(qty) filter (where qty > 0), 0) from pos_stock st where st.branch_id = s.branch_id),
      'stock_value', (select coalesce(sum(st.qty * p.cost_price) filter (where st.qty > 0), 0)
                        from pos_stock st join pos_products p on p.id = st.product_id where st.branch_id = s.branch_id),
      'minus',    (select count(*) from pos_stock st where st.branch_id = s.branch_id and st.qty < 0),
      'coming',   (select jsonb_build_object('n', count(*), 'pieces', coalesce(sum(total_sent), 0), 'oldest', min(sent_at))
                     from pos_transfers t where t.to_branch = s.branch_id and t.status = 'sent'),
      'short_on_way', (select coalesce(sum(total_sent - total_received), 0) from pos_transfers t
                        where t.to_branch = s.branch_id and t.status = 'received' and t.received_at > now() - interval '31 days'),
      'count_live', (select to_jsonb(k) from (select id, count_no, status, opened_at,
                        (select coalesce(sum(counted), 0) from pos_count_lines where count_id = c.id) pieces
                       from pos_counts c where c.branch_id = s.branch_id and c.status in ('open','submitted')) k),
      'count_last', (select to_jsonb(k) from (select id, count_no, approved_at, short_pieces, short_value, extra_pieces, extra_value
                       from pos_counts c where c.branch_id = s.branch_id and c.status = 'approved' order by approved_at desc limit 1) k))
      order by (s.kind = 'ho') desc, b.name)
      from pos_shops s join retail_branches b on b.id = s.branch_id
     where s.enabled and pos_allowed(s.branch_id)), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'pos_allowed(bigint)', 'pos_my_shops()', 'pos_users()', 'pos_assign_user(uuid, bigint[])', 'pos_void_expense(bigint)',
    'pos_post_grn(jsonb)', 'pos_send_transfer(jsonb)', 'pos_receive_transfer(bigint, jsonb, text)', 'pos_transfers_for(bigint)',
    'pos_count_open(bigint, text)', 'pos_count_scan(bigint, bigint, numeric, boolean)', 'pos_count_current(bigint)',
    'pos_count_submit(bigint)', 'pos_count_review(bigint)', 'pos_count_approve(bigint)', 'pos_count_cancel(bigint)', 'pos_overview()']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke execute on function pos_shop(bigint) from public, anon, authenticated;
