ALTER TABLE job_executions ADD COLUMN worker_lease timestamptz,
  ADD COLUMN worker_available timestamptz, ADD COLUMN worker_attempts integer NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX terrain_processing_idx ON domain_records (updated_at, id)
  WHERE kind = 'terrain_dataset' AND deleted_at IS NULL AND data->>'state' = 'processing';
--> statement-breakpoint
CREATE UNIQUE INDEX farm_record_org_field_uidx ON farm_records(user_id, id);
--> statement-breakpoint
CREATE TABLE sensor_devices (
  id text PRIMARY KEY, organization_id text NOT NULL, field_id text NOT NULL,
  name text NOT NULL, key_hash text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz,
  UNIQUE (organization_id, field_id, id),
  FOREIGN KEY (organization_id, field_id) REFERENCES farm_records(user_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE sensor_readings (
  device_id text NOT NULL, event_id text NOT NULL, organization_id text NOT NULL, field_id text NOT NULL,
  measured_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
  values jsonb NOT NULL, checksum text NOT NULL, PRIMARY KEY (device_id, event_id),
  FOREIGN KEY (organization_id, field_id, device_id) REFERENCES sensor_devices(organization_id, field_id, id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX sensor_readings_time_idx ON sensor_readings(organization_id, field_id, measured_at DESC, device_id, event_id);
--> statement-breakpoint
REVOKE ALL ON sensor_devices, sensor_readings FROM PUBLIC;
--> statement-breakpoint
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON sensor_devices, sensor_readings FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON sensor_devices, sensor_readings FROM authenticated;
  END IF;
END $$;
