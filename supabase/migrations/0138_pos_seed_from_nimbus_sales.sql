-- 0138_pos_seed_from_nimbus_sales.sql
--
-- A STARTING PRODUCT LIST, so the till can be tried before the real product
-- files are loaded. Every barcode a shop sold through Nimbus in the last 180
-- days becomes a product, with the name, department and prices from its most
-- recent sale. Marked source = 'nimbus_sales' so the real files, which arrive
-- as source = 'file', can be told apart from this guess. Stock is NOT seeded:
-- sales history says nothing about what is on the shelf.
--
-- Safe to run more than once: an existing barcode is left exactly as it is.

insert into pos_products (catalog, barcode, name, department, size, color, cost_price, retail_price, source)
select distinct on (catalog, barcode)
       catalog, barcode, name, department, size, color, cost_price, retail_price, 'nimbus_sales'
from (
  select case when b.code = 'FC_DHA' then 'FC_DHA' when b.code = 'FC_PARAGON' then 'FC_PG' else 'TS' end as catalog,
         btrim(s.item_code) as barcode, btrim(s.item_name) as name,
         nullif(btrim(s.department), '') as department, nullif(btrim(s.size), '') as size,
         nullif(btrim(s.color), '') as color,
         greatest(coalesce(s.cost_price, 0), 0) as cost_price,
         greatest(coalesce(s.retail_price, 0), 0) as retail_price,
         s.sale_date, s.id
    from retail_sale_lines s
    join retail_branches b on b.id = s.branch_id
   where b.chain in ('Topshop', 'Fashion Collection')
     and s.sale_date > current_date - 180
     and nullif(btrim(s.item_code), '') is not null
     and nullif(btrim(s.item_name), '') is not null
     and coalesce(s.retail_price, 0) > 0
) q
order by catalog, barcode, sale_date desc, id desc
on conflict (catalog, barcode) do nothing;

-- The per-piece commission each list already carries. Top Shop and Fashion
-- Collection sheets stay separate: the master sheet prices Top Shop and FC
-- Paragon, FC DHA has its own.
update pos_products p set commission = m.commission
  from retail_commission_master m
 where p.catalog in ('TS', 'FC_PG') and p.barcode = m.item_code
   and coalesce(m.commission, 0) > 0 and p.commission = 0;

update pos_products p set commission = m.commission
  from retail_fc_dha_comm m
 where p.catalog = 'FC_DHA' and p.barcode = m.item_code
   and coalesce(m.commission, 0) > 0 and p.commission = 0;
