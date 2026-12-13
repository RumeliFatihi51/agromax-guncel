// A growing-season record was available when the spatial evidence was produced.
// Keep identical source and crop cohorts for retrospective cases and future shadow visits.
export const regionSeasonJoin = `cross join lateral (
  select case when count(*)=1 then min(season.value->>'crop') else null end as crop
  from jsonb_array_elements(coalesce(r.manifest->'seasons','[]'::jsonb)) season(value)
  where season.value->>'start' <= s.manifest #>> '{frames,2,day}'
    and (season.value->>'end' is null or season.value->>'end' >= s.manifest #>> '{frames,2,day}')
    and nullif(trim(season.value->>'crop'),'') is not null
) region_season`;

export const regionCohortSql = `concat(s.manifest->>'provider','/',s.manifest->>'method','/',
  s.manifest->>'resolution','/',lower(trim(region_season.crop)))`;
