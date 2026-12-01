-- K201 — Salary staff on the wage desk, the month calendar, and Daily <-> Salary switching
-- Karkhana only (kk_wage_desk_dept_ids). Hub staff are never returned.
-- New: att_pay_changes, att_pay_on, att_staff_day, kk_salary_month, kk_staff_month, kk_staff_set_pay.
-- Changed: att_daily_wages_internal (pay type / rate as of the day), kk_wage_desk_guard (salary staff
--          may use Pay OT / Adjust / time bank), kk_wage_desk_pay (cash pay stays daily-only),
--          kk_relax_admin (salary staff can get relaxation too).
-- Not changed: att_recalculate_day, att_month_pay, anything online_* / retail_*.
--
-- Salary rule (owner, 1 Dec 2026)
--   day rate      = monthly salary / working days per month (setting, now 30)
--   each working day: cut = day rate x minutes short of the shift (after relaxation and time bank) / shift minutes
--                   absent = whole day rate; off days and holidays are not cut
--   overtime      = extra minutes x day rate / shift minutes x multiplier, added unless that day was put in the time bank
--   net           = salary - cuts + overtime;  payable = net - advances - deductions + bonuses
--   days before the switch to salary (or before joining) are cut in full - they were paid as daily wages.

begin;

/* ---------- pay history ---------- */

create table if not exists public.att_pay_changes (
  id bigint generated always as identity primary key,
  employee_id uuid not null references public.employees(id) on delete cascade,
  effective_date date not null,
  from_type text not null,
  from_amount numeric not null,
  to_type text not null check (to_type in ('daily', 'monthly')),
  to_amount numeric not null check (to_amount > 0),
  note text,
  changed_by uuid,
  changed_at timestamptz not null default now()
);
create index if not exists att_pay_changes_emp_idx on public.att_pay_changes(employee_id, effective_date);
alter table public.att_pay_changes enable row level security;
drop policy if exists att_pay_changes_read on public.att_pay_changes;
create policy att_pay_changes_read on public.att_pay_changes for select
  using ((select public.has_permission('karkhana.admin')) or (select public.has_permission('employees.manage')));

/* Pay type and amount that applied on a given day. */
create or replace function public.att_pay_on(p_employee_id uuid, p_date date)
returns table(pay_type text, amount numeric)
language sql stable security definer set search_path to 'public'
as $$
  with before_d as (
    select c.to_type as t, c.to_amount as a from public.att_pay_changes c
    where c.employee_id = p_employee_id and c.effective_date <= p_date
    order by c.effective_date desc, c.id desc limit 1
  ), after_d as (
    select lower(c.from_type) as t, c.from_amount as a from public.att_pay_changes c
    where c.employee_id = p_employee_id and c.effective_date > p_date
    order by c.effective_date asc, c.id asc limit 1
  )
  select coalesce((select t from before_d), (select t from after_d), lower(coalesce(e.pay_type, ''))),
         coalesce((select a from before_d), (select a from after_d), coalesce(e.pay_amount, 0))::numeric
  from public.employees e where e.id = p_employee_id;
$$;
revoke all on function public.att_pay_on(uuid, date) from public, anon, authenticated;

/* ---------- daily wages: use the pay type of that day ---------- */

create or replace function public.att_daily_wages_internal(p_date date)
returns table(employee_id uuid, code text, name text, department text, status text, first_in timestamptz, last_out timestamptz, worked_minutes integer, shift_minutes integer, overtime_minutes integer, daily_wage numeric, amount_due numeric, amount_paid numeric)
language sql stable security definer set search_path to 'public'
as $$
  select e.id, e.code, e.name, d.name, a.status, a.first_in, a.last_out,
    coalesce(a.worked_minutes, 0),
    coalesce(a.scheduled_minutes, 0),
    coalesce(m.extra_min, 0),
    pv.amount,
    round(case
      when a.status = 'paid_leave' then pv.amount
      when a.status = 'present' and a.is_manual then pv.amount
      when not s.late_cut_enabled and a.first_in is not null then pv.amount
      when a.last_out is null or coalesce(a.scheduled_minutes, 0) = 0 then 0
      else pv.amount * least((m.worked + m.relaxed + coalesce(bu.minutes, 0))::numeric / m.sched, 1)
    end
    + case when oc.choice = 'pay' and coalesce(m.sched, 0) > 0 and a.status not in ('absent', 'pending', 'no_shift')
        then m.extra_min * pv.amount / m.sched * s.overtime_multiplier
        else 0 end, 0),
    w.amount
  from public.employees e
  join public.att_employee_settings s on s.employee_id = e.id
  cross join lateral public.att_pay_on(e.id, p_date) pv
  left join public.departments d on d.id = e.department_id
  left join public.att_days a on a.employee_id = e.id and a.att_date = p_date
  left join lateral public.att_wage_minutes(e.id, p_date) m on true
  left join public.att_ot_choices oc on oc.employee_id = e.id and oc.att_date = p_date
  left join public.att_time_bank_use bu on bu.employee_id = e.id and bu.att_date = p_date
  left join public.att_wage_payments w on w.employee_id = e.id and w.pay_date = p_date
  where e.is_active and pv.pay_type = 'daily'
  order by d.name nulls last, e.name;
$$;
revoke all on function public.att_daily_wages_internal(date) from public, anon, authenticated;

/* ---------- one day for one person, daily or salary ---------- */

create or replace function public.att_staff_day(p_employee_id uuid, p_date date)
returns table(
  pay_type text, rate numeric, salary_day boolean, working boolean,
  status text, is_manual boolean, first_in timestamptz, last_out timestamptz,
  sched integer, worked integer, late_min integer, early_min integer, relaxed integer,
  short_min integer, extra_min integer, ot_choice text, bank_used integer,
  base_amount numeric, cut_amount numeric, ot_amount numeric, paid numeric
)
language sql stable security definer set search_path to 'public'
as $$
  with x as (
    select pv.pay_type as pt, pv.amount as amt,
           s.late_cut_enabled as lc, s.overtime_enabled as ot_on, s.overtime_multiplier as mult,
           nullif(s.working_days_per_month, 0) as wd,
           (p_date >= greatest(coalesce(e.join_date, p_date), coalesce(s.effective_from, p_date))) as started,
           sh.id as sh_id, sh.off_weekdays as offs,
           (sh.start_time is not null and sh.end_time is not null) as has_times,
           (extract(epoch from (sh.end_time - sh.start_time)) / 60)::int - coalesce(sh.break_minutes, 0) as sh_min,
           a.status as st, coalesce(a.is_manual, false) as man, a.first_in as fi, a.last_out as lo,
           coalesce(m.sched, 0) as m_sched, coalesce(m.worked, 0) as m_worked,
           coalesce(m.raw_late, 0) as m_late, coalesce(m.raw_early, 0) as m_early,
           coalesce(m.relaxed, 0) as m_relaxed, coalesce(m.short_min, 0) as m_short, coalesce(m.extra_min, 0) as m_extra,
           coalesce(a.extra_overtime_minutes, 0) as manual_ot,
           oc.choice as oc_choice, coalesce(bu.minutes, 0) as bu_min, w.amount as w_paid,
           (p_date = (now() at time zone 'Asia/Karachi')::date) as is_today
    from public.employees e
    join public.att_employee_settings s on s.employee_id = e.id
    cross join lateral public.att_pay_on(e.id, p_date) pv
    left join public.att_shifts sh on sh.id = public.att_resolved_shift(e.id, p_date)
    left join public.att_days a on a.employee_id = e.id and a.att_date = p_date
    left join lateral public.att_wage_minutes(e.id, p_date) m on true
    left join public.att_ot_choices oc on oc.employee_id = e.id and oc.att_date = p_date
    left join public.att_time_bank_use bu on bu.employee_id = e.id and bu.att_date = p_date
    left join public.att_wage_payments w on w.employee_id = e.id and w.pay_date = p_date
    where e.id = p_employee_id
  ),
  y as (
    select x.*,
      (x.sh_id is not null and not (extract(dow from p_date)::int = any(coalesce(x.offs, '{}'::int[])))
        and coalesce(x.st, '') not in ('off', 'holiday', 'worked_off')) as wk,
      case when x.pt = 'monthly' then x.amt / coalesce(x.wd, 30) else x.amt end as r,
      greatest(coalesce(x.m_sched, 0), coalesce(x.sh_min, 0), 1) as sm
    from x
  ),
  z as (
    select y.*,
      /* extra minutes: worked beyond the shift; on an off day every minute worked */
      case when not y.ot_on then 0
           when y.wk then y.m_extra
           when y.lo is not null then y.m_worked + y.manual_ot
           else 0 end as ex,
      case
        when y.pt = 'daily' then
          case when y.st = 'paid_leave' then y.r
               when y.st = 'present' and y.man then y.r
               when not y.lc and y.fi is not null then y.r
               when y.lo is null or y.m_sched = 0 then 0
               else y.r * least((y.m_worked + y.m_relaxed + y.bu_min)::numeric / y.m_sched, 1) end
        when not y.started then 0
        when not y.wk then 0
        when y.st = 'paid_leave' then y.r
        when y.st = 'present' and y.man then y.r
        when not y.lc and y.fi is not null then y.r
        when y.is_today and y.lo is null then y.r          /* today, not closed: not cut yet */
        when y.st = 'missing_out' then y.r                  /* no check-out: not cut, flagged for review */
        when y.fi is null then 0                             /* absent */
        else y.r * least((y.m_worked + y.m_relaxed + y.bu_min)::numeric / y.sm, 1) end as base
    from y
  )
  select z.pt, round(z.r, 2), (z.pt = 'monthly' and z.started), z.wk,
    z.st, z.man, z.fi, z.lo,
    z.m_sched, z.m_worked, z.m_late, z.m_early, z.m_relaxed,
    case when z.wk then z.m_short else 0 end,
    z.ex, z.oc_choice, z.bu_min,
    round(z.base, 2),
    case when z.pt = 'monthly' and z.started and z.wk then round(z.r - z.base, 2) else 0 end,
    round(case
      when z.ex <= 0 then 0
      when z.pt = 'daily' and z.oc_choice = 'pay' then z.ex * z.r / z.sm * z.mult
      when z.pt = 'monthly' and z.started and coalesce(z.oc_choice, 'pay') = 'pay' then z.ex * z.r / z.sm * z.mult
      else 0 end, 2),
    z.w_paid
  from z;
$$;
revoke all on function public.att_staff_day(uuid, date) from public, anon, authenticated;

/* ---------- guards ---------- */

/* Any Karkhana employee with attendance (daily or salary). Cash pay checks daily separately. */
create or replace function public.kk_wage_desk_guard(p_employee_id uuid, p_date date)
returns void
language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v_today date := (now() at time zone 'Asia/Karachi')::date;
begin
  if not public.has_permission('wages.desk') then
    raise exception 'Not allowed';
  end if;
  if not exists (
    select 1 from public.employees e
    join public.att_employee_settings s on s.employee_id = e.id
    where e.id = p_employee_id and e.is_active
      and e.department_id in (select public.kk_wage_desk_dept_ids())
  ) then
    raise exception 'This person is not on the Karkhana wage desk.';
  end if;
  if p_date is null or p_date > v_today then
    raise exception 'You cannot change a future date.';
  end if;
  if p_date < v_today - 7 and not (public.has_permission('karkhana.admin') or public.has_permission('employees.manage')) then
    raise exception 'Changes older than 7 days can only be made by an admin.';
  end if;
end $$;
revoke all on function public.kk_wage_desk_guard(uuid, date) from public, anon, authenticated;

create or replace function public.kk_wage_desk_pay(p_employee_id uuid, p_date date, p_amount numeric, p_note text default null)
returns void
language plpgsql security definer set search_path to 'public'
as $$
begin
  perform public.kk_wage_desk_guard(p_employee_id, p_date);
  if (select pay_type from public.att_pay_on(p_employee_id, p_date)) <> 'daily' then
    raise exception 'This person is on salary on that day — daily cash pay does not apply.';
  end if;
  if p_amount is null or p_amount < 0 then
    raise exception 'Enter the cash amount paid.';
  end if;
  if p_amount > 100000 then
    raise exception 'That amount looks wrong for one day. Check it again.';
  end if;
  insert into public.att_wage_payments (employee_id, pay_date, amount, note, paid_by, updated_at)
  values (p_employee_id, p_date, round(p_amount, 0), nullif(trim(coalesce(p_note, '')), ''), auth.uid(), now())
  on conflict (employee_id, pay_date) do update
    set amount = excluded.amount, note = excluded.note, paid_by = excluded.paid_by, updated_at = now();
end $$;

/* ---------- salary list for a month ---------- */

create or replace function public.kk_salary_month(p_month date)
returns table(
  employee_id uuid, code text, name text, designation text, section text, phone text,
  salary numeric, day_rate numeric, working_days_setting integer,
  salary_from date, days_counted integer, present_days numeric, half_days integer, absent_days integer,
  late_min integer, early_min integer, short_min integer, review_days integer,
  cut numeric, extra_min integer, overtime_pay numeric, net numeric,
  advances numeric, deductions numeric, bonuses numeric, payable numeric,
  today_status text, today_in timestamptz, today_out timestamptz, bank_balance integer
)
language plpgsql security definer set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_last date;
  v_emp uuid;
  v_adj boolean := public.has_permission('employees.manage') or public.has_permission('karkhana.admin');
begin
  if not public.has_permission('wages.desk') then
    raise exception 'Not allowed';
  end if;
  if v_from > v_today then
    raise exception 'Pick this month or an earlier one.';
  end if;
  v_last := least(v_to, v_today);

  for v_emp in
    select e.id from public.employees e
    join public.att_employee_settings s on s.employee_id = e.id
    where e.is_active and e.department_id in (select public.kk_wage_desk_dept_ids())
      and (select pay_type from public.att_pay_on(e.id, v_last)) = 'monthly'
  loop
    perform public.att_recalculate_range_internal(v_from, v_last, v_emp);
  end loop;

  return query
  with emp as (
    select e.id, e.code, e.name, e.phone, e.department_id, e.designation_id, pv.amount as sal,
           s.working_days_per_month as wd
    from public.employees e
    join public.att_employee_settings s on s.employee_id = e.id
    cross join lateral public.att_pay_on(e.id, v_last) pv
    where e.is_active and e.department_id in (select public.kk_wage_desk_dept_ids())
      and pv.pay_type = 'monthly'
  ),
  days as (
    select emp.id as eid, g.d::date as d, sd.*
    from emp
    cross join generate_series(v_from, v_last, interval '1 day') g(d)
    cross join lateral public.att_staff_day(emp.id, g.d::date) sd
  ),
  agg as (
    select dd.eid,
      min(dd.d) filter (where dd.salary_day) as sal_from,
      count(*) filter (where dd.salary_day and dd.working and dd.d <= v_last)::int as counted,
      (count(*) filter (where dd.salary_day and dd.working and dd.status in ('present', 'in_progress', 'missing_out', 'paid_leave'))
        + 0.5 * count(*) filter (where dd.salary_day and dd.working and dd.status = 'half_day'))::numeric as pres,
      count(*) filter (where dd.salary_day and dd.working and dd.status = 'half_day')::int as half,
      count(*) filter (where dd.salary_day and dd.working and dd.first_in is null and not (dd.d = v_today))::int as absent,
      coalesce(sum(dd.late_min) filter (where dd.salary_day and dd.working), 0)::int as late,
      coalesce(sum(dd.early_min) filter (where dd.salary_day and dd.working), 0)::int as early,
      coalesce(sum(dd.short_min) filter (where dd.salary_day), 0)::int as short,
      count(*) filter (where dd.salary_day and dd.status = 'missing_out')::int as review,
      coalesce(sum(dd.cut_amount) filter (where dd.salary_day), 0) as day_cut,
      count(*) filter (where not dd.salary_day and dd.working)::int as pre_days,
      coalesce(sum(dd.extra_min) filter (where dd.salary_day), 0)::int as extra,
      coalesce(sum(dd.ot_amount) filter (where dd.salary_day), 0) as ot
    from days dd group by dd.eid
  )
  select emp.id, emp.code, emp.name, dg.name, dp.name, emp.phone,
    emp.sal, round(emp.sal / coalesce(nullif(emp.wd, 0), 30), 2), emp.wd,
    a.sal_from, a.counted, a.pres, a.half, a.absent,
    a.late, a.early, a.short, a.review,
    round(a.cut, 0), a.extra, round(a.ot, 0),
    greatest(round(emp.sal - a.cut + a.ot, 0), 0),
    case when v_adj then coalesce((select sum(j.amount) from public.att_adjustments j where j.employee_id = emp.id and j.kind = 'advance' and j.adj_date between v_from and v_to), 0) end,
    case when v_adj then coalesce((select sum(j.amount) from public.att_adjustments j where j.employee_id = emp.id and j.kind = 'deduction' and j.adj_date between v_from and v_to), 0) end,
    case when v_adj then coalesce((select sum(j.amount) from public.att_adjustments j where j.employee_id = emp.id and j.kind = 'bonus' and j.adj_date between v_from and v_to), 0) end,
    greatest(round(emp.sal - a.cut + a.ot, 0), 0)
      - coalesce((select sum(j.amount) from public.att_adjustments j where j.employee_id = emp.id and j.kind in ('advance', 'deduction') and j.adj_date between v_from and v_to), 0)
      + coalesce((select sum(j.amount) from public.att_adjustments j where j.employee_id = emp.id and j.kind = 'bonus' and j.adj_date between v_from and v_to), 0),
    t.status, t.first_in, t.last_out,
    public.att_time_bank_balance(emp.id)
  from emp
  join (select g.*, g.day_cut + g.pre_days * (select e2.sal / coalesce(nullif(e2.wd, 0), 30) from emp e2 where e2.id = g.eid) as cut
        from agg g) a on a.eid = emp.id
  left join public.designations dg on dg.id = emp.designation_id
  left join public.departments dp on dp.id = emp.department_id
  left join public.att_days t on t.employee_id = emp.id and t.att_date = v_today and v_to >= v_today
  order by emp.name;
end $$;

/* ---------- the month calendar for one person (daily or salary) ---------- */

create or replace function public.kk_staff_month(p_employee_id uuid, p_month date)
returns table(
  d date, pay_type text, rate numeric, salary_day boolean, working boolean,
  status text, first_in timestamptz, last_out timestamptz, punches text[],
  sched integer, worked integer, late_min integer, early_min integer, relaxed integer,
  short_min integer, extra_min integer, ot_choice text, bank_used integer,
  base_amount numeric, cut_amount numeric, ot_amount numeric, paid numeric
)
language plpgsql security definer set search_path to 'public'
as $$
#variable_conflict use_column
declare
  v_tz constant text := 'Asia/Karachi';
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  v_from date := date_trunc('month', p_month)::date;
  v_to date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_last date;
begin
  if not public.has_permission('wages.desk') then
    raise exception 'Not allowed';
  end if;
  if not exists (
    select 1 from public.employees e join public.att_employee_settings s on s.employee_id = e.id
    where e.id = p_employee_id and e.department_id in (select public.kk_wage_desk_dept_ids())
  ) then
    raise exception 'This person is not on the Karkhana wage desk.';
  end if;
  if v_from > v_today then
    raise exception 'Pick this month or an earlier one.';
  end if;
  v_last := least(v_to, v_today);
  perform public.att_recalculate_range_internal(v_from, v_last, p_employee_id);

  return query
  with dev as (
    select s.device_user_id from public.att_employee_settings s where s.employee_id = p_employee_id
  ),
  raw as (
    select (p.punched_at at time zone v_tz)::date as pd, p.punched_at as ts,
           lag(p.punched_at) over (order by p.punched_at) as prev
    from public.att_punches p
    where p.device_user_id = (select device_user_id from dev) and not p.ignored
      and p.punched_at >= v_from::timestamp at time zone v_tz
      and p.punched_at <  (v_last + 1)::timestamp at time zone v_tz
  ),
  pun as (
    select r.pd, array_agg(to_char(r.ts at time zone v_tz, 'HH24:MI') order by r.ts) as list
    from raw r where r.prev is null or r.ts - r.prev > interval '2 minutes'
    group by r.pd
  )
  select g.d::date, sd.pay_type, sd.rate, sd.salary_day, sd.working,
    sd.status, sd.first_in, sd.last_out, coalesce(pn.list, '{}'::text[]),
    sd.sched, sd.worked, sd.late_min, sd.early_min, sd.relaxed,
    sd.short_min, sd.extra_min, sd.ot_choice, sd.bank_used,
    sd.base_amount, sd.cut_amount, sd.ot_amount, sd.paid
  from generate_series(v_from, v_last, interval '1 day') g(d)
  cross join lateral public.att_staff_day(p_employee_id, g.d::date) sd
  left join pun pn on pn.pd = g.d::date
  order by g.d;
end $$;

/* ---------- switch Daily <-> Salary (admin only) ---------- */

create or replace function public.kk_staff_set_pay(p_employee_id uuid, p_pay_type text, p_amount numeric,
                                                   p_effective date, p_working_days integer default 30, p_note text default null)
returns void
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_today date := (now() at time zone 'Asia/Karachi')::date;
  v_type text := lower(trim(coalesce(p_pay_type, '')));
  v_old_type text; v_old_amt numeric;
begin
  if not (public.has_permission('karkhana.admin') or public.has_permission('employees.manage')) then
    raise exception 'Only an admin can change how someone is paid.';
  end if;
  if not exists (
    select 1 from public.employees e join public.att_employee_settings s on s.employee_id = e.id
    where e.id = p_employee_id and e.is_active and e.department_id in (select public.kk_wage_desk_dept_ids())
  ) then
    raise exception 'This person is not on the Karkhana wage desk.';
  end if;
  if v_type not in ('daily', 'monthly') then
    raise exception 'Choose Daily wages or Salary.';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then
    raise exception 'Enter the % amount.', case when v_type = 'daily' then 'daily wage' else 'monthly salary' end;
  end if;
  if p_effective is null or p_effective > v_today or p_effective < v_today - 31 then
    raise exception 'The start date must be within the last 31 days, not in the future.';
  end if;
  if v_type = 'monthly' and coalesce(p_working_days, 0) not between 20 and 31 then
    raise exception 'Working days per month must be between 20 and 31.';
  end if;
  if exists (select 1 from public.att_wage_payments w where w.employee_id = p_employee_id and w.pay_date >= p_effective)
     and v_type = 'monthly' then
    raise exception 'Daily cash was already paid on or after %. Pick a start date after the last paid day.', p_effective;
  end if;

  select lower(coalesce(e.pay_type, '')), coalesce(e.pay_amount, 0) into v_old_type, v_old_amt
  from public.employees e where e.id = p_employee_id;

  insert into public.att_pay_changes (employee_id, effective_date, from_type, from_amount, to_type, to_amount, note, changed_by)
  values (p_employee_id, p_effective, v_old_type, v_old_amt, v_type, round(p_amount, 2), nullif(trim(coalesce(p_note, '')), ''), auth.uid());

  update public.employees
     set pay_type = case when v_type = 'daily' then 'Daily' else 'Monthly' end,
         pay_amount = round(p_amount, 2), updated_at = now()
   where id = p_employee_id;

  if v_type = 'monthly' then
    update public.att_employee_settings set working_days_per_month = p_working_days, updated_at = now()
     where employee_id = p_employee_id;
  end if;
end $$;

/* Pay history for the profile (admin). */
create or replace function public.kk_staff_pay_history(p_employee_id uuid)
returns table(effective_date date, from_type text, from_amount numeric, to_type text, to_amount numeric, note text, changed_by_name text, changed_at timestamptz)
language plpgsql stable security definer set search_path to 'public'
as $$
begin
  if not public.has_permission('wages.desk') then
    raise exception 'Not allowed';
  end if;
  return query
  select c.effective_date, c.from_type, c.from_amount, c.to_type, c.to_amount, c.note, u.full_name, c.changed_at
  from public.att_pay_changes c left join public.app_users u on u.id = c.changed_by
  join public.employees e on e.id = c.employee_id
  where c.employee_id = p_employee_id and e.department_id in (select public.kk_wage_desk_dept_ids())
  order by c.effective_date desc, c.id desc;
end $$;

/* ---------- relaxation admin: salary staff too ---------- */

create or replace function public.kk_relax_admin()
returns jsonb
language plpgsql stable security definer set search_path to 'public'
as $$
begin
  if not (public.has_permission('karkhana.admin') or public.has_permission('employees.manage')) then
    raise exception 'Only an admin can set relaxation.';
  end if;
  return jsonb_build_object(
    'rules', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', r.id,
        'scope', case when r.department_id is not null then 'department' else 'employee' end,
        'target_id', coalesce(r.department_id, r.employee_id),
        'name', coalesce(d.name, e.name),
        'late', r.late_minutes, 'early', r.early_minutes, 'note', r.note)
        order by (r.department_id is null), coalesce(d.name, e.name))
      from public.att_relaxation r
      left join public.departments d on d.id = r.department_id
      left join public.employees e on e.id = r.employee_id
      where coalesce(r.department_id, e.department_id) in (select public.kk_wage_desk_dept_ids())
    ), '[]'::jsonb),
    'departments', coalesce((
      select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.sort_order nulls last, d.name)
      from public.departments d
      where d.id in (select public.kk_wage_desk_dept_ids()) and coalesce(d.is_active, true)
    ), '[]'::jsonb),
    'employees', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'code', e.code) order by e.name)
      from public.employees e
      join public.att_employee_settings s on s.employee_id = e.id
      where e.is_active and e.department_id in (select public.kk_wage_desk_dept_ids())
    ), '[]'::jsonb)
  );
end $$;

revoke all on function public.kk_salary_month(date) from public, anon;
revoke all on function public.kk_staff_month(uuid, date) from public, anon;
revoke all on function public.kk_staff_set_pay(uuid, text, numeric, date, integer, text) from public, anon;
revoke all on function public.kk_staff_pay_history(uuid) from public, anon;
grant execute on function public.kk_salary_month(date) to authenticated;
grant execute on function public.kk_staff_month(uuid, date) to authenticated;
grant execute on function public.kk_staff_set_pay(uuid, text, numeric, date, integer, text) to authenticated;
grant execute on function public.kk_staff_pay_history(uuid) to authenticated;

commit;
