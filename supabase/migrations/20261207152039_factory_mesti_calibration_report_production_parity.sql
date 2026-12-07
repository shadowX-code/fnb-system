-- Restore the Production report clauses displaced by the Calibration migration.
-- Keep the new Calibration projection and the rest of the shared definition intact.
do $migration$
declare
  definition text := pg_catalog.pg_get_functiondef('feedx_integrations.mesti_rows(date,date)'::regprocedure);
  edit record;
begin
  if strpos(definition, 'feedx_integrations.mesti_calibration_cycle(') = 0 then
    raise exception 'Apply the Calibration workflow migration before reconciling the MeSTI report.';
  end if;

  for edit in
    select * from (values
      ('Cleaning status',
        $before$when status='unsatisfactory' or verification_result='unsatisfactory' then 'evidence_issues'$before$,
        $after$when status='unsatisfactory' then 'evidence_issues'$after$),
      ('Food Processing Batch No.',
        $before$'production_id',id,'production_no',production_no,'batch_no',batch_no$before$,
        $after$'production_id',id,'batch_no',batch_no$after$),
      ('Finished Product Storage Batch No.',
        $before$'production_id',id,'production_no',production_no,'batch_balance_count'$before$,
        $after$'production_id',id,'batch_no',batch_no,'batch_balance_count'$after$)
    ) as edits(label, before_clause, after_clause)
  loop
    if cardinality(string_to_array(definition, edit.before_clause)) <> 2 then
      raise exception 'Unexpected MeSTI report definition for %. Re-audit before applying.', edit.label;
    end if;
    definition := replace(definition, edit.before_clause, edit.after_clause);
  end loop;

  execute definition;
end
$migration$;
