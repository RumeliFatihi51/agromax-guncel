CREATE FUNCTION field_learning.capture_decision_event_source() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$
DECLARE
  document jsonb;
  facts jsonb;
  revision_key text;
  available_at timestamptz;
  sampling jsonb;
  input_geometry text;
  raw_document text;
BEGIN
  IF current_setting('agromax.restore_mode',true)='true' THEN RETURN NEW; END IF;
  IF NEW.kind='analysis' THEN
    SELECT result,md5(result),coalesce(finished_at,created_at)::timestamptz,geometry_hash
      INTO raw_document,revision_key,available_at,input_geometry
      FROM farm_analysis_jobs
      WHERE user_id=NEW.org_id AND field_id=NEW.field_id AND id=NEW.source
        AND state='completed' AND result IS NOT NULL;
    IF raw_document IS NULL THEN RETURN NEW; END IF;
    BEGIN
      document := raw_document::jsonb;
    EXCEPTION WHEN invalid_text_representation THEN
      document := '{"invalidPublication":true}'::jsonb;
    END;
    SELECT coalesce(jsonb_agg(p.item ORDER BY p.ordinality), '[]'::jsonb)
      INTO sampling FROM (
        SELECT ordinality,jsonb_strip_nulls(jsonb_build_object(
          'day',left(coalesce(sample->>'from',sample->>'date'),10),
          'ndvi',sample #> '{stats,NDVI,coverage}',
          'ndviMean',sample #> '{stats,NDVI,mean}')) AS item
        FROM jsonb_array_elements(CASE jsonb_typeof(document->'observations')
          WHEN 'array' THEN document->'observations' ELSE '[]'::jsonb END) WITH ORDINALITY AS points(sample,ordinality)
        ORDER BY ordinality DESC LIMIT 60
      ) AS p;
    facts := jsonb_build_object('provider',left(document->>'provider',100),'method',left(document->>'method',120),
      'metres',document->'resolution','sample',document->'demo'='true'::jsonb,
      'status',CASE WHEN document->'invalidPublication'='true'::jsonb THEN 'invalid_publication' ELSE NULL END,
      'observations',sampling,
      'observationCount',CASE jsonb_typeof(document->'observations') WHEN 'array'
        THEN jsonb_array_length(document->'observations') ELSE NULL END);
  ELSIF NEW.kind='weather' THEN
    SELECT body,md5(body::text),fetched_at,geometry_version
      INTO document,revision_key,available_at,input_geometry
      FROM observation_cache
      WHERE organization_id=NEW.org_id AND field_id=NEW.field_id AND key=NEW.source AND provider='nasa-power';
    IF document IS NULL THEN RETURN NEW; END IF;
    SELECT coalesce(jsonb_agg(p.item ORDER BY p.ordinality),'[]'::jsonb)
      INTO sampling FROM (
        SELECT ordinality,jsonb_strip_nulls(jsonb_build_object(
          'day',left(sample->>'date',10),'rain',sample #> '{values,PRECTOTCORR}')) AS item
        FROM jsonb_array_elements(CASE jsonb_typeof(document->'observations')
          WHEN 'array' THEN document->'observations' ELSE '[]'::jsonb END) WITH ORDINALITY AS points(sample,ordinality)
        ORDER BY ordinality DESC LIMIT 60
      ) AS p;
    facts := jsonb_build_object('provider','nasa-power','method',left(document->>'methodVersion',120),
      'observations',sampling,'observationCount',CASE jsonb_typeof(document->'observations') WHEN 'array'
        THEN jsonb_array_length(document->'observations') ELSE NULL END);
  ELSIF NEW.kind='dataset' OR NEW.kind='correction' THEN
    SELECT jsonb_build_object('metadata',metadata,'season',season,'kind',kind,'rowCount',jsonb_array_length(rows)),
      digest,created_at,geometry_version INTO document,revision_key,available_at,input_geometry
      FROM terra_brain.datasets WHERE (org_id,field_id,id)=(NEW.org_id,NEW.field_id,
        CASE WHEN NEW.kind='correction' THEN NEW.payload->>'after' ELSE NEW.source END);
    IF document IS NULL THEN RETURN NEW; END IF;
    facts := jsonb_build_object('provider',left(document #>> '{metadata,source}',100),
      'method',left(coalesce(document #>> '{metadata,normalizationMethod}',document #>> '{metadata,measurementMethod}'),120),
      'origin',left(document #>> '{metadata,origin}',80),'sample',document #> '{metadata,synthetic}',
      'observed',left(document #>> '{metadata,observedOn}',10),'season',document->'season','category',document->'kind',
      'rowCount',document->'rowCount');
    IF NEW.kind='correction' THEN
      SELECT published_at INTO available_at FROM field_learning.source_corrections
        WHERE (org_id,field_id,id)=(NEW.org_id,NEW.field_id,NEW.source);
    END IF;
  ELSIF NEW.kind='discovery' AND NEW.payload->>'category'='assessment' THEN
    SELECT jsonb_build_object('method',r.method,'study',r.case_id,'status',r.result->>'status','sample',c.synthetic),
      r.result_digest,r.cutoff_at,c.geometry INTO document,revision_key,available_at,input_geometry
      FROM field_learning.discovery_reviews r JOIN field_learning.discovery_cases c
        ON (c.org_id,c.field_id,c.id)=(r.org_id,r.field_id,r.case_id)
      WHERE (r.org_id,r.field_id,r.id)=(NEW.org_id,NEW.field_id,NEW.source);
    IF document IS NULL THEN RETURN NEW; END IF;
    facts := document;
  ELSIF NEW.kind='pilot' THEN
    SELECT jsonb_build_object('season',season,'sample',synthetic,'status',manifest #>> '{review,status}',
           'hasForecast',result->'forecast' IS NOT NULL AND result->'forecast'<>'null'::jsonb),
      digest,issued_at,geometry INTO document,revision_key,available_at,input_geometry
      FROM field_learning.pilot_reports WHERE (org_id,field_id,id)=(NEW.org_id,NEW.field_id,NEW.source);
    IF document IS NULL THEN RETURN NEW; END IF;
    facts := document;
  ELSE
    RETURN NEW;
  END IF;
  NEW.payload := NEW.payload || jsonb_build_object('sourceEvidence',jsonb_strip_nulls(
    jsonb_build_object('version','decision-source-evidence-v1','geometry',input_geometry,'revision',revision_key,
      'availableAt',to_char(available_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) || facts
  ));
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER capture_decision_event_source BEFORE INSERT ON field_learning.platform_events
 FOR EACH ROW EXECUTE FUNCTION field_learning.capture_decision_event_source();
