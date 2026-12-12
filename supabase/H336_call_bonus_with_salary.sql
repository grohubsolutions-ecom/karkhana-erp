/* H336 — 12 Dec 2026 (owner). ALREADY APPLIED to the live database as three migrations:
     hub_call_bonus_own_recovery_only
     hub_call_bonus_paid_with_salary
     hub_payable_call_bonus_columns
   This file is the record of what they do; do not run it again.

   1. OWN RECOVERY ONLY. A calling bonus is earned only where the agent's own
      answer on the call was Confirmed / Wants parcel. An order the office
      recovers after the agent's negative answer earns nobody a bonus, and a
      user with hub.calling.office_only never earns one.

   2. PAID WITH THE SALARY. online_call_bonus_payouts holds one row per parcel
      whose bonus was paid. The trigger on online_att_salary_status writes them
      when a month is marked paid (every earned, unpaid parcel of that person
      with earned_on up to the end of that month) and deletes them on Undo Paid.
      hub_call_bonus() shows only unpaid parcels, so the count starts again
      from 0 after the salary is paid.

   3. IN THE SALARY SHEET. hub_monthly_payable / my_monthly_payable include the
      bonus in gross and payable and return call_bonus + call_bonus_parcels so
      the screens can name it. hub_salary_mark_paid reports the bonus it paid.

   Helpers: hub_call_bonus_lines(), hub_call_bonus_for_salary(year, month). */
