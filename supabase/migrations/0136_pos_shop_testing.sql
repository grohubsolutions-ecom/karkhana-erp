-- 0136_pos_shop_testing.sql
--
-- SHOP TESTING — the in-house till that replaces Nimbus.
--
-- WHY ITS OWN TABLES (pos_*) AND NOT retail_*
--   While a shop is being tested it is still billing in Nimbus, and the Nimbus
--   files are still uploaded into retail_sale_lines / retail_expenses. If the
--   test till wrote there too, every test day would be counted twice in the
--   cash book and in commission. So the till keeps its own books until a shop
--   is switched over for real.
--
-- THREE CATALOGUES, NEVER MIXED
--   'TS'      all six Top Shop branches share one product list
--   'FC_DHA'  Fashion Collection DHA
--   'FC_PG'   Fashion Collection Paragon
--   A barcode is unique inside its catalogue only.
--
-- HOW WRITES HAPPEN
--   Nothing is written from the browser directly. Every change goes through a
--   function below, which checks the permission, takes prices from the
--   database (not from the screen) and moves stock in the same transaction.
--
-- Safe to run more than once.

begin;

-- ── permissions ────────────────────────────────────────────────────────────
insert into permissions (code, module, description) values
  ('pos.sell',    'Shop Testing', 'Bill customers, record shop expenses, close the day, check prices'),
  ('pos.stock',   'Shop Testing', 'Products, barcodes, stock in (GRN) and stock corrections'),
  ('pos.reports', 'Shop Testing', 'See shop sales, stock and closing reports'),
  ('pos.manage',  'Shop Testing', 'Everything in Shop Testing, including shop settings and reopening a day')
on conflict (code) do nothing;

insert into role_permissions (role_id, permission_id)
select r.id, p.id from roles r cross join permissions p
 where r.code in ('super_admin','admin') and p.code like 'pos.%'
   and not exists (select 1 from role_permissions rp where rp.role_id = r.id and rp.permission_id = p.id);

create or replace function pos_can(p_code text) returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select has_permission(p_code) or has_permission('pos.manage') $$;

create or replace function pos_any() returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select has_permission('pos.sell') or has_permission('pos.stock')
          or has_permission('pos.reports') or has_permission('pos.manage') $$;

create or replace function pos_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Karachi')::date $$;

-- ── tables ─────────────────────────────────────────────────────────────────
create table if not exists pos_shops (
  branch_id        bigint primary key references retail_branches(id),
  catalog          text not null check (catalog in ('TS','FC_DHA','FC_PG')),
  enabled          boolean not null default true,
  max_discount_pct numeric not null default 10,
  return_days      int not null default 7,
  receipt_title    text,
  receipt_address  text,
  receipt_phone    text,
  receipt_footer   text default 'Exchange or refund within 7 days with this bill. Thank you!',
  updated_at       timestamptz not null default now()
);

insert into pos_shops (branch_id, catalog, receipt_title)
select b.id,
       case when b.code = 'FC_DHA' then 'FC_DHA' when b.code = 'FC_PARAGON' then 'FC_PG' else 'TS' end,
       b.name
  from retail_branches b
 where b.active and b.chain in ('Topshop','Fashion Collection')
on conflict (branch_id) do nothing;

create table if not exists pos_products (
  id           bigserial primary key,
  catalog      text not null check (catalog in ('TS','FC_DHA','FC_PG')),
  barcode      text not null,
  name         text not null,
  department   text,
  size         text,
  color        text,
  cost_price   numeric not null default 0,
  retail_price numeric not null default 0,
  commission   numeric not null default 0,
  active       boolean not null default true,
  source       text not null default 'manual',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (catalog, barcode)
);

create table if not exists pos_stock (
  branch_id  bigint not null references retail_branches(id),
  product_id bigint not null references pos_products(id),
  qty        numeric not null default 0,
  primary key (branch_id, product_id)
);

create table if not exists pos_stock_moves (
  id         bigserial primary key,
  branch_id  bigint not null references retail_branches(id),
  product_id bigint not null references pos_products(id),
  qty        numeric not null,
  kind       text not null check (kind in ('opening','grn','sale','return','adjust')),
  ref        text,
  note       text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists pos_stock_moves_bp on pos_stock_moves (branch_id, product_id, created_at desc);

create table if not exists pos_counters (
  branch_id bigint not null,
  kind      text not null,
  last_no   bigint not null default 0,
  primary key (branch_id, kind)
);

create table if not exists pos_grns (
  id            bigserial primary key,
  branch_id     bigint not null references retail_branches(id),
  grn_no        text not null,
  supplier      text,
  invoice_ref   text,
  received_date date not null default pos_today(),
  total_qty     numeric not null default 0,
  total_cost    numeric not null default 0,
  note          text,
  created_by    uuid default auth.uid(),
  created_name  text,
  created_at    timestamptz not null default now(),
  unique (branch_id, grn_no)
);
create table if not exists pos_grn_lines (
  id           bigserial primary key,
  grn_id       bigint not null references pos_grns(id) on delete cascade,
  product_id   bigint not null references pos_products(id),
  qty          numeric not null,
  cost_price   numeric not null default 0,
  retail_price numeric not null default 0
);
create index if not exists pos_grn_lines_grn on pos_grn_lines (grn_id);

create table if not exists pos_sales (
  id              bigserial primary key,
  branch_id       bigint not null references retail_branches(id),
  invoice_no      text not null,
  kind            text not null default 'sale' check (kind in ('sale','return')),
  ref_invoice     text,
  sale_date       date not null default pos_today(),
  sold_at         timestamptz not null default now(),
  customer_name   text,
  customer_phone  text,
  items           numeric not null default 0,
  gross           numeric not null default 0,
  discount        numeric not null default 0,
  discount_reason text,
  net             numeric not null default 0,
  paid_cash       numeric not null default 0,
  paid_card       numeric not null default 0,
  paid_jazzcash   numeric not null default 0,
  paid_credit     numeric not null default 0,
  cash_received   numeric,
  commission      numeric not null default 0,
  cashier         uuid default auth.uid(),
  cashier_name    text,
  client_id       uuid unique,
  created_at      timestamptz not null default now(),
  unique (branch_id, invoice_no)
);
create index if not exists pos_sales_branch_date on pos_sales (branch_id, sale_date);

create table if not exists pos_sale_lines (
  id         bigserial primary key,
  sale_id    bigint not null references pos_sales(id) on delete cascade,
  product_id bigint not null references pos_products(id),
  barcode    text not null,
  name       text not null,
  department text,
  qty        numeric not null,
  price      numeric not null,
  discount   numeric not null default 0,
  net        numeric not null,
  cost_price numeric not null default 0,
  commission numeric not null default 0
);
create index if not exists pos_sale_lines_sale on pos_sale_lines (sale_id);
create index if not exists pos_sale_lines_product on pos_sale_lines (product_id);

create table if not exists pos_expenses (
  id           bigserial primary key,
  branch_id    bigint not null references retail_branches(id),
  expense_date date not null default pos_today(),
  category     text not null,
  description  text,
  amount       numeric not null check (amount > 0),
  created_by   uuid default auth.uid(),
  created_name text,
  created_at   timestamptz not null default now()
);
create index if not exists pos_expenses_branch_date on pos_expenses (branch_id, expense_date);

create table if not exists pos_closings (
  id            bigserial primary key,
  branch_id     bigint not null references retail_branches(id),
  close_date    date not null,
  opening_cash  numeric not null default 0,
  net_sales     numeric not null default 0,
  cash_sales    numeric not null default 0,
  card_sales    numeric not null default 0,
  jazz_sales    numeric not null default 0,
  credit_sales  numeric not null default 0,
  cash_refunds  numeric not null default 0,
  expenses      numeric not null default 0,
  expected_cash numeric not null default 0,
  counted_cash  numeric not null default 0,
  difference    numeric not null default 0,
  note          text,
  closed_by     uuid default auth.uid(),
  closed_name   text,
  closed_at     timestamptz not null default now(),
  unique (branch_id, close_date)
);

-- ── row level security: read with any pos permission, write only via functions
do $$
declare t text;
begin
  foreach t in array array['pos_shops','pos_products','pos_stock','pos_stock_moves','pos_counters',
    'pos_grns','pos_grn_lines','pos_sales','pos_sale_lines','pos_expenses','pos_closings']
  loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('create policy %I on %I for select to authenticated using ((select pos_any()))', t || '_read', t);
  end loop;
end $$;

-- ── helpers ────────────────────────────────────────────────────────────────
create or replace function pos_user_name() returns text
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select full_name from app_users where id = auth.uid()), 'Staff') $$;

create or replace function pos_next_no(p_branch bigint, p_kind text) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare v bigint;
begin
  insert into pos_counters (branch_id, kind, last_no) values (p_branch, p_kind, 1)
  on conflict (branch_id, kind) do update set last_no = pos_counters.last_no + 1
  returning last_no into v;
  return v;
end $$;
revoke execute on function pos_next_no(bigint, text) from public, anon, authenticated;

create or replace function pos_shop(p_branch bigint) returns pos_shops
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s pos_shops;
begin
  select * into s from pos_shops where branch_id = p_branch;
  if not found or not s.enabled then raise exception 'This shop is not set up for Shop Testing'; end if;
  return s;
end $$;
revoke execute on function pos_shop(bigint) from public, anon, authenticated;

create or replace function pos_move(p_branch bigint, p_product bigint, p_qty numeric, p_kind text, p_ref text, p_note text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null or not pos_any() then raise exception 'Not allowed'; end if;
  insert into pos_stock (branch_id, product_id, qty) values (p_branch, p_product, p_qty)
  on conflict (branch_id, product_id) do update set qty = pos_stock.qty + excluded.qty;
  insert into pos_stock_moves (branch_id, product_id, qty, kind, ref, note)
  values (p_branch, p_product, p_qty, p_kind, p_ref, p_note);
end $$;
revoke execute on function pos_move(bigint, bigint, numeric, text, text, text) from public, anon, authenticated;

/* THE NEXT BARCODE, IN THE PATTERN THE SHOP ALREADY USES.
   Top Shop tags are seven digits starting 41 (4100036). Fashion Collection's
   own tags are ten digits with leading zeros (0000000003); everything else
   there carries the maker's barcode and never needs one from us. */
create or replace function pos_next_barcode(p_catalog text) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare v bigint;
begin
  perform pg_advisory_xact_lock(hashtext('pos_barcode_' || p_catalog));
  if p_catalog = 'TS' then
    select coalesce(max(barcode::bigint), 4100000) + 1 into v
      from pos_products where catalog = 'TS' and barcode ~ '^41[0-9]{5}$';
    return v::text;
  end if;
  select coalesce(max(barcode::bigint), 0) + 1 into v
    from pos_products where catalog = p_catalog and barcode ~ '^0{3}[0-9]{7}$';
  return lpad(v::text, 10, '0');
end $$;
revoke execute on function pos_next_barcode(text) from public, anon, authenticated;

-- ── the catalogue for one shop, with that shop's stock, in one trip ─────────
create or replace function pos_catalog(p_branch bigint) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s pos_shops;
begin
  if not pos_any() then raise exception 'Not allowed'; end if;
  s := pos_shop(p_branch);
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', p.id, 'b', p.barcode, 'n', p.name, 'd', p.department, 's', p.size, 'c', p.color,
      'p', p.retail_price, 'q', coalesce(st.qty, 0)) order by p.name)
      from pos_products p
      left join pos_stock st on st.product_id = p.id and st.branch_id = p_branch
     where p.catalog = s.catalog and p.active), '[]'::jsonb);
end $$;

-- stock of one product in every shop that shares the catalogue (price check)
create or replace function pos_stock_everywhere(p_product bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not pos_any() then '[]'::jsonb else coalesce((
    select jsonb_agg(jsonb_build_object('branch', b.name, 'qty', coalesce(st.qty, 0)) order by b.name)
      from pos_products p
      join pos_shops s on s.catalog = p.catalog and s.enabled
      join retail_branches b on b.id = s.branch_id
      left join pos_stock st on st.branch_id = s.branch_id and st.product_id = p.id
     where p.id = p_product), '[]'::jsonb) end
$$;

-- ── products ───────────────────────────────────────────────────────────────
create or replace function pos_save_product(p jsonb) returns pos_products
language plpgsql security definer set search_path = public, pg_temp as $$
declare r pos_products; v_code text := nullif(btrim(p->>'barcode'), '');
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  if nullif(btrim(p->>'name'), '') is null then raise exception 'Name is required'; end if;
  if coalesce((p->>'retail_price')::numeric, 0) <= 0 then raise exception 'Sale price is required'; end if;
  if (p->>'id') is not null then
    update pos_products set
      name = btrim(p->>'name'), department = nullif(btrim(p->>'department'), ''),
      size = nullif(btrim(p->>'size'), ''), color = nullif(btrim(p->>'color'), ''),
      cost_price = coalesce((p->>'cost_price')::numeric, 0), retail_price = (p->>'retail_price')::numeric,
      commission = coalesce((p->>'commission')::numeric, 0),
      active = coalesce((p->>'active')::boolean, true), updated_at = now()
    where id = (p->>'id')::bigint returning * into r;
    if not found then raise exception 'Product not found'; end if;
    return r;
  end if;
  if (p->>'catalog') not in ('TS','FC_DHA','FC_PG') then raise exception 'Unknown shop list'; end if;
  if v_code is null then v_code := pos_next_barcode(p->>'catalog'); end if;
  insert into pos_products (catalog, barcode, name, department, size, color, cost_price, retail_price, commission, source)
  values (p->>'catalog', v_code, btrim(p->>'name'), nullif(btrim(p->>'department'), ''),
          nullif(btrim(p->>'size'), ''), nullif(btrim(p->>'color'), ''),
          coalesce((p->>'cost_price')::numeric, 0), (p->>'retail_price')::numeric,
          coalesce((p->>'commission')::numeric, 0), 'manual')
  returning * into r;
  return r;
exception when unique_violation then
  raise exception 'Barcode % already exists in this shop list', v_code;
end $$;

/* PRODUCT FILE UPLOAD. Rows: [{barcode,name,department,size,color,cost_price,
   retail_price,qty}]. Existing barcodes are updated, new ones added. A qty is
   only used when a shop is named, and it SETS that shop's stock to the figure
   in the file (recorded as an opening count), it does not add to it. */
create or replace function pos_import_products(p_catalog text, p_rows jsonb, p_branch bigint default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare x jsonb; v_id bigint; v_new int := 0; v_upd int := 0; v_stock int := 0; v_was boolean; v_cur numeric; v_qty numeric;
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  if p_catalog not in ('TS','FC_DHA','FC_PG') then raise exception 'Unknown shop list'; end if;
  if p_branch is not null and (select catalog from pos_shops where branch_id = p_branch) is distinct from p_catalog then
    raise exception 'That shop does not use this product list';
  end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    continue when nullif(btrim(x->>'barcode'), '') is null or nullif(btrim(x->>'name'), '') is null;
    select exists (select 1 from pos_products where catalog = p_catalog and barcode = btrim(x->>'barcode')) into v_was;
    insert into pos_products (catalog, barcode, name, department, size, color, cost_price, retail_price, source)
    values (p_catalog, btrim(x->>'barcode'), btrim(x->>'name'), nullif(btrim(x->>'department'), ''),
            nullif(btrim(x->>'size'), ''), nullif(btrim(x->>'color'), ''),
            coalesce((x->>'cost_price')::numeric, 0), coalesce((x->>'retail_price')::numeric, 0), 'file')
    on conflict (catalog, barcode) do update set
      name = excluded.name,
      department = coalesce(excluded.department, pos_products.department),
      size = coalesce(excluded.size, pos_products.size),
      color = coalesce(excluded.color, pos_products.color),
      cost_price = case when excluded.cost_price > 0 then excluded.cost_price else pos_products.cost_price end,
      retail_price = case when excluded.retail_price > 0 then excluded.retail_price else pos_products.retail_price end,
      active = true, source = 'file', updated_at = now()
    returning id into v_id;
    if v_was then v_upd := v_upd + 1; else v_new := v_new + 1; end if;
    if p_branch is not null and (x->>'qty') is not null then
      v_qty := (x->>'qty')::numeric;
      select coalesce((select qty from pos_stock where branch_id = p_branch and product_id = v_id), 0) into v_cur;
      if v_qty <> v_cur then
        perform pos_move(p_branch, v_id, v_qty - v_cur, 'opening', 'FILE', 'Stock set from product file');
        v_stock := v_stock + 1;
      end if;
    end if;
  end loop;
  return jsonb_build_object('added', v_new, 'updated', v_upd, 'stock_set', v_stock);
end $$;

create or replace function pos_adjust_stock(p_branch bigint, p_product bigint, p_new_qty numeric, p_reason text)
returns numeric language plpgsql security definer set search_path = public, pg_temp as $$
declare s pos_shops; v_cur numeric;
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  if nullif(btrim(p_reason), '') is null then raise exception 'Write the reason for the correction'; end if;
  s := pos_shop(p_branch);
  if not exists (select 1 from pos_products where id = p_product and catalog = s.catalog) then
    raise exception 'Product is not in this shop''s list';
  end if;
  select coalesce((select qty from pos_stock where branch_id = p_branch and product_id = p_product), 0) into v_cur;
  if p_new_qty <> v_cur then
    perform pos_move(p_branch, p_product, p_new_qty - v_cur, 'adjust', null, btrim(p_reason));
  end if;
  return p_new_qty;
end $$;

-- ── stock in (GRN) ─────────────────────────────────────────────────────────
create or replace function pos_post_grn(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s pos_shops; v_branch bigint := (p->>'branch_id')::bigint; v_id bigint; v_no text;
        x jsonb; pr pos_products; v_qty numeric; v_cost numeric; v_price numeric; tq numeric := 0; tc numeric := 0;
begin
  if not pos_can('pos.stock') then raise exception 'Not allowed'; end if;
  s := pos_shop(v_branch);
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

-- ── the bill ───────────────────────────────────────────────────────────────
/* p = { branch_id, client_id, kind:'sale'|'return', ref_invoice, customer_name,
         customer_phone, discount, discount_reason, cash_received,
         pay:{cash,card,jazzcash,credit}, lines:[{product_id, qty, discount}] }
   Prices come from pos_products, never from the screen. A return is stored
   with negative quantities and amounts so every total is a plain sum. */
create or replace function pos_complete_sale(p jsonb) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  s pos_shops; v_branch bigint := (p->>'branch_id')::bigint; v_kind text := coalesce(p->>'kind', 'sale');
  v_client uuid := nullif(p->>'client_id', '')::uuid; v_sign int; v_id bigint; v_no text;
  x jsonb; pr pos_products; v_qty numeric; v_ld numeric; v_net numeric;
  v_gross numeric := 0; v_lined numeric := 0; v_items numeric := 0; v_comm numeric := 0;
  v_disc numeric := coalesce((p->>'discount')::numeric, 0); v_total numeric; v_total_disc numeric;
  c numeric := coalesce((p#>>'{pay,cash}')::numeric, 0); k numeric := coalesce((p#>>'{pay,card}')::numeric, 0);
  j numeric := coalesce((p#>>'{pay,jazzcash}')::numeric, 0); u numeric := coalesce((p#>>'{pay,credit}')::numeric, 0);
  o pos_sales; v_sold numeric; v_back numeric;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  s := pos_shop(v_branch);
  if v_client is not null then
    select id into v_id from pos_sales where client_id = v_client;
    if found then return pos_receipt(v_id); end if;
  end if;
  if v_kind not in ('sale', 'return') then raise exception 'Unknown bill type'; end if;
  if exists (select 1 from pos_closings where branch_id = v_branch and close_date = pos_today()) then
    raise exception 'Today is already closed for this shop. Ask the office to reopen it.';
  end if;
  if jsonb_array_length(coalesce(p->'lines', '[]'::jsonb)) = 0 then raise exception 'Scan at least one item'; end if;
  v_sign := case when v_kind = 'return' then -1 else 1 end;

  if v_kind = 'return' then
    if nullif(btrim(p->>'discount_reason'), '') is null then raise exception 'Write the reason for the return'; end if;
    select * into o from pos_sales where branch_id = v_branch and invoice_no = btrim(p->>'ref_invoice') and kind = 'sale';
    if not found then raise exception 'Bill % was not found in this shop', coalesce(p->>'ref_invoice', ''); end if;
    if o.sale_date < pos_today() - s.return_days and not has_permission('pos.manage') then
      raise exception 'This bill is older than % days and cannot be returned', s.return_days;
    end if;
    v_disc := 0;
  end if;

  v_no := case when v_kind = 'return' then 'R-' else '' end
          || lpad(pos_next_no(v_branch, case when v_kind = 'return' then 'return' else 'invoice' end)::text, 6, '0');
  insert into pos_sales (branch_id, invoice_no, kind, ref_invoice, customer_name, customer_phone,
                         discount_reason, cashier_name, client_id)
  values (v_branch, v_no, v_kind, case when v_kind = 'return' then o.invoice_no end,
          nullif(btrim(p->>'customer_name'), ''), nullif(btrim(p->>'customer_phone'), ''),
          nullif(btrim(p->>'discount_reason'), ''), pos_user_name(), v_client)
  returning id into v_id;

  for x in select * from jsonb_array_elements(p->'lines') loop
    select * into pr from pos_products where id = (x->>'product_id')::bigint and catalog = s.catalog;
    if not found then raise exception 'An item is not in this shop''s product list'; end if;
    v_qty := (x->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 then raise exception 'Quantity must be more than zero (%)', pr.name; end if;
    if v_kind = 'return' then
      /* Refund what was actually paid for the piece on the original bill, and
         never more pieces than that bill has left un-returned. */
      select coalesce(sum(l.qty), 0), coalesce(sum(l.net) / nullif(sum(l.qty), 0), 0)
        into v_sold, v_net from pos_sale_lines l where l.sale_id = o.id and l.product_id = pr.id;
      select coalesce(-sum(l.qty), 0) into v_back
        from pos_sale_lines l join pos_sales r on r.id = l.sale_id
       where r.branch_id = v_branch and r.kind = 'return' and r.ref_invoice = o.invoice_no and l.product_id = pr.id;
      if v_qty > v_sold - v_back then
        raise exception '% — only % left to return on bill %', pr.name, v_sold - v_back, o.invoice_no;
      end if;
      v_ld := 0;
      /* Share out any whole-bill discount, so the refund is what was paid. */
      v_net := round(v_net * v_qty * (case when o.net + o.discount > 0
                 then o.net / (o.net + o.discount) else 1 end));
      insert into pos_sale_lines (sale_id, product_id, barcode, name, department, qty, price, discount, net, cost_price, commission)
      values (v_id, pr.id, pr.barcode, pr.name, pr.department, -v_qty, pr.retail_price, 0, -v_net, pr.cost_price, -pr.commission * v_qty);
      v_gross := v_gross + v_net;
    else
      v_ld := least(greatest(coalesce((x->>'discount')::numeric, 0), 0), pr.retail_price * v_qty);
      v_net := pr.retail_price * v_qty - v_ld;
      insert into pos_sale_lines (sale_id, product_id, barcode, name, department, qty, price, discount, net, cost_price, commission)
      values (v_id, pr.id, pr.barcode, pr.name, pr.department, v_qty, pr.retail_price, v_ld, v_net, pr.cost_price, pr.commission * v_qty);
      v_gross := v_gross + pr.retail_price * v_qty;
      v_lined := v_lined + v_ld;
    end if;
    v_items := v_items + v_qty;
    v_comm := v_comm + pr.commission * v_qty;
    perform pos_move(v_branch, pr.id, -v_sign * v_qty, v_kind, v_no, null);
  end loop;

  if v_kind = 'sale' then
    v_disc := least(greatest(v_disc, 0), v_gross - v_lined);
    v_total_disc := v_lined + v_disc;
    if v_total_disc > 0 then
      if nullif(btrim(p->>'discount_reason'), '') is null then raise exception 'Write the reason for the discount'; end if;
      if v_total_disc > v_gross * s.max_discount_pct / 100 + 0.5 and not has_permission('pos.manage') then
        raise exception 'Discount is more than the % percent this shop is allowed', s.max_discount_pct;
      end if;
    end if;
    v_total := v_gross - v_total_disc;
    if c + k + j + u = 0 then c := v_total; end if;
    if abs(c + k + j + u - v_total) > 0.5 then
      raise exception 'Payment (%) does not match the bill (%)', c + k + j + u, v_total;
    end if;
    if u > 0 and nullif(btrim(p->>'customer_name'), '') is null then
      raise exception 'Credit (udhaar) needs the customer name';
    end if;
    update pos_sales set items = v_items, gross = v_gross, discount = v_disc, net = v_total,
           paid_cash = c, paid_card = k, paid_jazzcash = j, paid_credit = u,
           cash_received = (p->>'cash_received')::numeric, commission = v_comm
     where id = v_id;
  else
    /* A refund goes out of the till in cash. */
    update pos_sales set items = -v_items, gross = -v_gross, net = -v_gross, paid_cash = -v_gross, commission = -v_comm
     where id = v_id;
  end if;
  return pos_receipt(v_id);
end $$;

create or replace function pos_receipt(p_sale bigint) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select case when not pos_any() then null else (
    select to_jsonb(s) || jsonb_build_object(
      'branch', b.name,
      'shop', (select to_jsonb(h) from pos_shops h where h.branch_id = s.branch_id),
      'lines', (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]'::jsonb) from pos_sale_lines l where l.sale_id = s.id))
      from pos_sales s join retail_branches b on b.id = s.branch_id where s.id = p_sale) end
$$;

create or replace function pos_find_bill(p_branch bigint, p_invoice text) returns jsonb
language sql stable security definer set search_path = public, pg_temp as $$
  select pos_receipt((select id from pos_sales where branch_id = p_branch and invoice_no = btrim(p_invoice)))
$$;

-- ── expenses ───────────────────────────────────────────────────────────────
create or replace function pos_add_expense(p_branch bigint, p_category text, p_amount numeric, p_description text default null)
returns pos_expenses language plpgsql security definer set search_path = public, pg_temp as $$
declare r pos_expenses;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  perform pos_shop(p_branch);
  if nullif(btrim(p_category), '') is null then raise exception 'Choose what the money was for'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Enter the amount'; end if;
  if exists (select 1 from pos_closings where branch_id = p_branch and close_date = pos_today()) then
    raise exception 'Today is already closed for this shop. Ask the office to reopen it.';
  end if;
  insert into pos_expenses (branch_id, category, description, amount, created_name)
  values (p_branch, btrim(p_category), nullif(btrim(p_description), ''), p_amount, pos_user_name())
  returning * into r;
  return r;
end $$;

-- Removing an expense is in 0137: it is marked, never erased.

-- ── the day ────────────────────────────────────────────────────────────────
create or replace function pos_day(p_branch bigint, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare d date := coalesce(p_date, pos_today()); v jsonb; v_open numeric; v_exp numeric; cl pos_closings;
begin
  if not pos_any() then raise exception 'Not allowed'; end if;
  select * into cl from pos_closings where branch_id = p_branch and close_date = d;
  select coalesce((select counted_cash from pos_closings where branch_id = p_branch and close_date < d
                    order by close_date desc limit 1), 0) into v_open;
  select coalesce(sum(amount), 0) into v_exp from pos_expenses where branch_id = p_branch and expense_date = d;
  select jsonb_build_object(
    'bills',        count(*) filter (where kind = 'sale'),
    'returns',      count(*) filter (where kind = 'return'),
    'items',        coalesce(sum(items), 0),
    'gross',        coalesce(sum(gross) filter (where kind = 'sale'), 0),
    'discount',     coalesce(sum(gross - net) filter (where kind = 'sale'), 0),
    'net_sales',    coalesce(sum(net), 0),
    'cash_sales',   coalesce(sum(paid_cash) filter (where kind = 'sale'), 0),
    'card_sales',   coalesce(sum(paid_card), 0),
    'jazz_sales',   coalesce(sum(paid_jazzcash), 0),
    'credit_sales', coalesce(sum(paid_credit), 0),
    'cash_refunds', coalesce(-sum(paid_cash) filter (where kind = 'return'), 0),
    'commission',   coalesce(sum(commission), 0))
    into v from pos_sales where branch_id = p_branch and sale_date = d;
  v := v || jsonb_build_object('date', d, 'opening_cash', v_open, 'expenses', v_exp,
    'expected_cash', v_open + (v->>'cash_sales')::numeric - (v->>'cash_refunds')::numeric - v_exp,
    'closed', case when cl.id is null then null else to_jsonb(cl) end);
  return v;
end $$;

create or replace function pos_close_day(p_branch bigint, p_counted numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v jsonb; d date := pos_today(); v_diff numeric;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  perform pos_shop(p_branch);
  if p_counted is null or p_counted < 0 then raise exception 'Count the cash in the drawer and enter it'; end if;
  if exists (select 1 from pos_closings where branch_id = p_branch and close_date = d) then
    raise exception 'Today is already closed';
  end if;
  v := pos_day(p_branch, d);
  v_diff := p_counted - (v->>'expected_cash')::numeric;
  if abs(v_diff) >= 1 and nullif(btrim(p_note), '') is null then
    raise exception 'Cash is % by Rs %. Write the reason.', case when v_diff < 0 then 'short' else 'over' end, abs(round(v_diff));
  end if;
  insert into pos_closings (branch_id, close_date, opening_cash, net_sales, cash_sales, card_sales, jazz_sales,
    credit_sales, cash_refunds, expenses, expected_cash, counted_cash, difference, note, closed_name)
  values (p_branch, d, (v->>'opening_cash')::numeric, (v->>'net_sales')::numeric, (v->>'cash_sales')::numeric,
    (v->>'card_sales')::numeric, (v->>'jazz_sales')::numeric, (v->>'credit_sales')::numeric,
    (v->>'cash_refunds')::numeric, (v->>'expenses')::numeric, (v->>'expected_cash')::numeric,
    p_counted, v_diff, nullif(btrim(p_note), ''), pos_user_name());
  return pos_day(p_branch, d);
end $$;

-- Reopening a day is in 0137: the closing is marked reopened, never erased.

-- ── reports ────────────────────────────────────────────────────────────────
create or replace function pos_report(p_branch bigint, p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare s pos_shops;
begin
  if not pos_can('pos.reports') then raise exception 'Not allowed'; end if;
  s := pos_shop(p_branch);
  return jsonb_build_object(
    'totals', (select jsonb_build_object(
        'bills', count(*) filter (where kind = 'sale'), 'returns', count(*) filter (where kind = 'return'),
        'net', coalesce(sum(net), 0), 'discount', coalesce(sum(gross - net) filter (where kind = 'sale'), 0),
        'cash', coalesce(sum(paid_cash), 0), 'card', coalesce(sum(paid_card), 0),
        'jazzcash', coalesce(sum(paid_jazzcash), 0), 'credit', coalesce(sum(paid_credit), 0),
        'commission', coalesce(sum(commission), 0))
      from pos_sales where branch_id = p_branch and sale_date between p_from and p_to),
    'profit', (select coalesce(sum(l.net - l.cost_price * l.qty), 0)
      from pos_sale_lines l join pos_sales x on x.id = l.sale_id
     where x.branch_id = p_branch and x.sale_date between p_from and p_to),
    'expenses', (select coalesce(sum(amount), 0) from pos_expenses
      where branch_id = p_branch and expense_date between p_from and p_to),
    'days', (select coalesce(jsonb_agg(d order by d->>'date' desc), '[]'::jsonb) from (
      select jsonb_build_object('date', sale_date, 'bills', count(*) filter (where kind = 'sale'),
             'net', sum(net), 'cash', sum(paid_cash), 'card', sum(paid_card), 'jazzcash', sum(paid_jazzcash)) d
        from pos_sales where branch_id = p_branch and sale_date between p_from and p_to group by sale_date) q),
    'departments', (select coalesce(jsonb_agg(d order by (d->>'net')::numeric desc), '[]'::jsonb) from (
      select jsonb_build_object('name', coalesce(l.department, 'Other'), 'qty', sum(l.qty), 'net', sum(l.net)) d
        from pos_sale_lines l join pos_sales x on x.id = l.sale_id
       where x.branch_id = p_branch and x.sale_date between p_from and p_to group by coalesce(l.department, 'Other')) q),
    'top', (select coalesce(jsonb_agg(d), '[]'::jsonb) from (
      select jsonb_build_object('barcode', l.barcode, 'name', l.name, 'qty', sum(l.qty), 'net', sum(l.net)) d
        from pos_sale_lines l join pos_sales x on x.id = l.sale_id
       where x.branch_id = p_branch and x.sale_date between p_from and p_to
       group by l.barcode, l.name order by sum(l.qty) desc limit 25) q),
    'closings', (select coalesce(jsonb_agg(to_jsonb(c) order by c.close_date desc), '[]'::jsonb)
      from pos_closings c where c.branch_id = p_branch and c.close_date between p_from and p_to),
    'stock', (select jsonb_build_object(
        'pieces', coalesce(sum(st.qty) filter (where st.qty > 0), 0),
        'cost_value', coalesce(sum(st.qty * p.cost_price) filter (where st.qty > 0), 0),
        'sale_value', coalesce(sum(st.qty * p.retail_price) filter (where st.qty > 0), 0),
        'negative', count(*) filter (where st.qty < 0))
      from pos_stock st join pos_products p on p.id = st.product_id where st.branch_id = p_branch));
end $$;

-- ── who may call what ──────────────────────────────────────────────────────
do $$
declare f text;
begin
  foreach f in array array[
    'pos_catalog(bigint)', 'pos_stock_everywhere(bigint)', 'pos_save_product(jsonb)',
    'pos_import_products(text, jsonb, bigint)', 'pos_adjust_stock(bigint, bigint, numeric, text)',
    'pos_post_grn(jsonb)', 'pos_complete_sale(jsonb)', 'pos_receipt(bigint)', 'pos_find_bill(bigint, text)',
    'pos_add_expense(bigint, text, numeric, text)',
    'pos_day(bigint, date)', 'pos_close_day(bigint, numeric, text)',
    'pos_report(bigint, date, date)', 'pos_can(text)', 'pos_any()', 'pos_user_name()']
  loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

commit;
