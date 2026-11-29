-- Checks after .github/scripts/restore-backup.sh loads a dump in replica mode, which skips foreign
-- key checks. Raises an error naming the constraint, never the rows, so the public log shows no data.
select public.refresh_autocomplete_cache();

do $$
declare
  fk record;
  orphans bigint;
begin
  for fk in
    select c.conname,
      c.conrelid::regclass as child,
      c.confrelid::regclass as parent,
      (select string_agg(format('c.%I', a.attname), ', ' order by k.ord)
         from unnest(c.conkey) with ordinality k(attnum, ord)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.attnum) as child_cols,
      (select string_agg(format('p.%I', a.attname), ', ' order by k.ord)
         from unnest(c.confkey) with ordinality k(attnum, ord)
         join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.attnum) as parent_cols
    from pg_constraint c
    join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname in ('auth', 'public')
  loop
    execute format(
      'select count(*) from %s c where (%s) is not null and not exists (select 1 from %s p where (%s) = (%s))',
      fk.child, fk.child_cols, fk.parent, fk.parent_cols, fk.child_cols
    ) into orphans;
    if orphans > 0 then
      raise exception 'foreign key % on % has % rows without a parent', fk.conname, fk.child, orphans;
    end if;
  end loop;

  if not exists (select 1 from auth.users) then raise exception 'no accounts after the restore'; end if;
  if not exists (select 1 from public.perfumes) then raise exception 'no perfumes after the restore'; end if;
end
$$;
