do $$
declare
  sales jsonb := '{"open":0,"closed":{"a":true}}';
  lag jsonb := '{"id":"a","kind":"lag"}';
  batch jsonb;
  checked jsonb;
begin
  select jsonb_build_object('openCount',85,'incidents',jsonb_agg(lag)) into batch from generate_series(1,20);
  assert watchdog_private.paper_checked(batch,sales)='{"openCount":0,"incidents":[]}';
  assert watchdog_private.paper_checked(batch,sales||'{"open":1}')='{"openCount":1,"incidents":[]}';
  assert watchdog_private.paper_checked(batch,'{"open":0,"closed":{}}')=batch;
  checked := watchdog_private.paper_checked('{"openCount":2,"incidents":[{"id":"a","kind":"lag"},{"id":"a","kind":"exit"},{"id":"a","kind":"mail"},{"id":"ab","kind":"lag"}]}',sales);
  assert checked='{"openCount":1,"incidents":[{"id":"a","kind":"mail"},{"id":"ab","kind":"lag"}]}';
  assert watchdog_private.paper_checked(checked,sales)=checked;
end $$;
