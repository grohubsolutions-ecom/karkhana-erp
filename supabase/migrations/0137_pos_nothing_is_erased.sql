-- 0137_pos_nothing_is_erased.sql
--
-- NOTHING IN THE TILL IS EVER ERASED.
-- A removed expense and a reopened day stay in the table, marked, so the
-- office can always see what was undone, by whom and when. The names the rest
-- of the code reads (pos_expenses, pos_closings) become views of the live rows.
--
-- Run once, after 0136.

alter table pos_expenses rename to pos_expenses_all;
alter table pos_expenses_all add column if not exists voided_at timestamptz, add column if not exists voided_name text;
create view pos_expenses with (security_invoker = true) as
  select * from pos_expenses_all where voided_at is null;

alter table pos_closings rename to pos_closings_all;
alter table pos_closings_all add column if not exists reopened_at timestamptz, add column if not exists reopened_name text;
create view pos_closings with (security_invoker = true) as
  select * from pos_closings_all where reopened_at is null;

grant select on pos_expenses, pos_closings to authenticated;

create or replace function pos_void_expense(p_id bigint) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r pos_expenses_all;
begin
  if not pos_can('pos.sell') then raise exception 'Not allowed'; end if;
  select * into r from pos_expenses_all where id = p_id and voided_at is null;
  if not found then return; end if;
  if (r.expense_date <> pos_today() or exists (select 1 from pos_closings where branch_id = r.branch_id and close_date = r.expense_date))
     and not has_permission('pos.manage') then
    raise exception 'Only today''s expenses can be removed, and only before closing';
  end if;
  update pos_expenses_all set voided_at = now(), voided_name = pos_user_name() where id = p_id;
end $$;

create or replace function pos_reopen_day(p_branch bigint, p_date date) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_permission('pos.manage') then raise exception 'Only the office can reopen a day'; end if;
  if exists (select 1 from pos_closings where branch_id = p_branch and close_date > p_date) then
    raise exception 'A later day is already closed. Reopen that one first.';
  end if;
  update pos_closings_all set reopened_at = now(), reopened_name = pos_user_name()
   where branch_id = p_branch and close_date = p_date and reopened_at is null;
end $$;

-- Closing again after a reopen writes over the same row and clears the mark.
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
  insert into pos_closings_all as c (branch_id, close_date, opening_cash, net_sales, cash_sales, card_sales, jazz_sales,
    credit_sales, cash_refunds, expenses, expected_cash, counted_cash, difference, note, closed_name)
  values (p_branch, d, (v->>'opening_cash')::numeric, (v->>'net_sales')::numeric, (v->>'cash_sales')::numeric,
    (v->>'card_sales')::numeric, (v->>'jazz_sales')::numeric, (v->>'credit_sales')::numeric,
    (v->>'cash_refunds')::numeric, (v->>'expenses')::numeric, (v->>'expected_cash')::numeric,
    p_counted, v_diff, nullif(btrim(p_note), ''), pos_user_name())
  on conflict (branch_id, close_date) do update set
    opening_cash = excluded.opening_cash, net_sales = excluded.net_sales, cash_sales = excluded.cash_sales,
    card_sales = excluded.card_sales, jazz_sales = excluded.jazz_sales, credit_sales = excluded.credit_sales,
    cash_refunds = excluded.cash_refunds, expenses = excluded.expenses, expected_cash = excluded.expected_cash,
    counted_cash = excluded.counted_cash, difference = excluded.difference, note = excluded.note,
    closed_name = excluded.closed_name, closed_by = auth.uid(), closed_at = now(),
    reopened_at = null, reopened_name = null;
  return pos_day(p_branch, d);
end $$;

revoke execute on function pos_void_expense(bigint) from public, anon;
revoke execute on function pos_reopen_day(bigint, date) from public, anon;
grant execute on function pos_void_expense(bigint), pos_reopen_day(bigint, date) to authenticated;
