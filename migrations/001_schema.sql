CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin','operator','viewer')),
  is_active INTEGER NOT NULL DEFAULT 1,
  password_hash TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS entities (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  legal_name TEXT NOT NULL,
  company_number TEXT NOT NULL,
  vat_number TEXT,
  registered_office TEXT NOT NULL,
  display_name TEXT NOT NULL,
  brand_json TEXT NOT NULL,
  sending_domain TEXT NOT NULL,
  from_address TEXT NOT NULL,
  reply_to TEXT,
  email_signature_html TEXT NOT NULL,
  email_signature_text TEXT NOT NULL,
  domain_verified INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  intro_email_text TEXT,
  domain_verify_token TEXT,
  domain_verified_at TEXT,
  domain_verify_code_hash TEXT,
  domain_verify_code_expires TEXT,
  smtp_host TEXT,
  smtp_port INTEGER,
  smtp_user TEXT,
  smtp_pass TEXT,
  smtp_provider TEXT
);

CREATE TABLE IF NOT EXISTS user_entity_access (
  user_id TEXT NOT NULL REFERENCES users(id),
  entity_id TEXT NOT NULL REFERENCES entities(id),
  PRIMARY KEY (user_id, entity_id)
);

CREATE TABLE IF NOT EXISTS entity_assets (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  kind TEXT NOT NULL CHECK (kind IN ('front_cover','back_cover','logo','email_header')),
  name TEXT,
  storage_ref TEXT NOT NULL,
  mime TEXT,
  page_size TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS email_templates (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  template_type TEXT NOT NULL CHECK (template_type IN (
    'invitation','resend','reminder','turn_notification',
    'declined_notice','voided_notice','completion',
    'dd_request','dd_review'
  )),
  subject TEXT NOT NULL,
  body_html TEXT NOT NULL,
  body_text TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL,
  UNIQUE (entity_id, template_type)
);

CREATE TABLE IF NOT EXISTS templates (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities(id),
  name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  default_front_cover TEXT REFERENCES entity_assets(id),
  default_back_cover TEXT REFERENCES entity_assets(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  industry TEXT,
  description TEXT,
  is_master INTEGER NOT NULL DEFAULT 0,
  party_shape TEXT,
  contract_type TEXT,
  docx_ref TEXT
);

CREATE TABLE IF NOT EXISTS template_versions (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id),
  version_no INTEGER NOT NULL,
  content_hash TEXT NOT NULL,
  storage_ref TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  UNIQUE (template_id, content_hash)
);

CREATE TABLE IF NOT EXISTS template_roles (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id),
  role_key TEXT NOT NULL CHECK (role_key IN ('company','agency','supplier','spv')),
  label TEXT,
  signing_order INTEGER NOT NULL,
  evidence_required INTEGER NOT NULL DEFAULT 0,
  UNIQUE (template_id, role_key)
);

CREATE TABLE IF NOT EXISTS evidence_requirements (
  id TEXT PRIMARY KEY,
  role_id TEXT NOT NULL REFERENCES template_roles(id),
  requirement_key TEXT NOT NULL,
  label TEXT NOT NULL,
  description TEXT,
  accepted_mimes TEXT NOT NULL,
  max_size_bytes INTEGER,
  verify_method TEXT NOT NULL CHECK (verify_method IN (
    'upload','companies_house_api','hmrc_vat_api'
  )),
  is_required INTEGER NOT NULL DEFAULT 1,
  UNIQUE (role_id, requirement_key)
);

CREATE TABLE IF NOT EXISTS template_fields (
  id TEXT PRIMARY KEY,
  template_id TEXT NOT NULL REFERENCES templates(id),
  role_id TEXT NOT NULL REFERENCES template_roles(id),
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL CHECK (field_type IN (
    'text','date','checkbox','signature','initials','attachment'
  )),
  required INTEGER NOT NULL DEFAULT 1,
  page INTEGER NOT NULL DEFAULT 0,
  x DOUBLE PRECISION NOT NULL,
  y DOUBLE PRECISION NOT NULL,
  w DOUBLE PRECISION NOT NULL,
  h DOUBLE PRECISION NOT NULL,
  validation_json TEXT
);

CREATE TABLE IF NOT EXISTS envelopes (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  template_version_id TEXT REFERENCES template_versions(id),
  front_cover_id TEXT REFERENCES entity_assets(id),
  back_cover_id TEXT REFERENCES entity_assets(id),
  baked_document_id TEXT,
  baked_hash TEXT,
  status TEXT NOT NULL CHECK (status IN (
    'draft','baking','ready','in_progress',
    'completed','declined','voided','expired'
  )),
  signing_mode TEXT NOT NULL DEFAULT 'sequential',
  reminder_frequency TEXT NOT NULL DEFAULT 'none' CHECK (reminder_frequency IN (
    'none','daily','every_3_days','weekly'
  )),
  max_auto_reminders INTEGER NOT NULL DEFAULT 5,
  external_client_ref TEXT,
  title TEXT,
  bake_error TEXT,
  expires_at TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL,
  completed_at TEXT,
  void_reason TEXT,
  prepared_on TEXT,
  issued_at TEXT,
  industry TEXT,
  template_id TEXT,
  logo_asset_id TEXT,
  appendix_ids_json TEXT,
  contract_page_offset INTEGER DEFAULT 0,
  party_shape TEXT,
  contract_type TEXT,
  dd_compiled_at TEXT,
  dd_validated_at TEXT,
  dd_validated_by TEXT,
  dd_signed_name TEXT,
  dd_signed_ip TEXT,
  dd_signature_ref TEXT,
  dd_storage_ref TEXT,
  dd_sha256 TEXT,
  dd_back_pages INTEGER,
  dd_cert_page INTEGER,
  dd_cert_top DOUBLE PRECISION,
  baked_dd_sha256 TEXT,
  baked_clean_ref TEXT,
  is_sample INTEGER NOT NULL DEFAULT 0,
  word_contract INTEGER NOT NULL DEFAULT 0,
  contractor_fee TEXT,
  payment_models TEXT,
  pack_template_id TEXT,
  pack_json TEXT,
  dd_pack_build TEXT,
  dd_review_frequency TEXT,
  dd_worker_json TEXT
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  kind TEXT NOT NULL CHECK (kind IN ('snapshot','baked','completed','certificate')),
  storage_ref TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  size_bytes INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS envelope_parties (
  id TEXT PRIMARY KEY,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  role_id TEXT NOT NULL REFERENCES template_roles(id),
  company_name TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  signer_email TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN (
    'pending','notified','viewed','in_progress','completed','declined'
  )),
  order_index INTEGER NOT NULL,
  declined_reason TEXT,
  completed_at TEXT,
  dd_submitted_at TEXT,
  signer_role TEXT,
  is_sample INTEGER NOT NULL DEFAULT 0,
  company_number TEXT NOT NULL DEFAULT '',
  directory_party_id TEXT,
  registered_office TEXT NOT NULL DEFAULT '',
  signed_on TEXT
);

CREATE TABLE IF NOT EXISTS party_access_tokens (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES envelope_parties(id),
  token_hash TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS field_values (
  id TEXT PRIMARY KEY,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  field_id TEXT NOT NULL,
  party_id TEXT NOT NULL REFERENCES envelope_parties(id),
  value TEXT,
  value_hash TEXT,
  captured_at TEXT,
  captured_ip TEXT,
  UNIQUE (envelope_id, field_id)
);

CREATE TABLE IF NOT EXISTS signatures (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES envelope_parties(id),
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  method TEXT NOT NULL CHECK (method IN ('drawn','typed','uploaded')),
  signature_asset_ref TEXT,
  document_hash TEXT NOT NULL,
  consent_text TEXT NOT NULL,
  consent_given_at TEXT NOT NULL,
  signed_at TEXT NOT NULL,
  ip TEXT NOT NULL,
  user_agent TEXT NOT NULL,
  signature_font TEXT
);

CREATE TABLE IF NOT EXISTS evidence_files (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES envelope_parties(id),
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  requirement_id TEXT NOT NULL REFERENCES evidence_requirements(id),
  review_status TEXT NOT NULL DEFAULT 'uploaded' CHECK (review_status IN (
    'uploaded','accepted','rejected'
  )),
  rejected_reason TEXT,
  original_name TEXT,
  mime TEXT,
  size_bytes INTEGER,
  storage_ref TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  uploaded_at TEXT NOT NULL,
  uploaded_ip TEXT,
  retention_expires_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS verification_results (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES envelope_parties(id),
  requirement_id TEXT NOT NULL REFERENCES evidence_requirements(id),
  provider TEXT,
  query_value TEXT,
  result TEXT NOT NULL CHECK (result IN ('verified','not_found','mismatch')),
  response_snapshot TEXT,
  checked_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  envelope_id TEXT REFERENCES envelopes(id),
  party_id TEXT REFERENCES envelope_parties(id),
  actor TEXT,
  event_type TEXT NOT NULL,
  metadata_json TEXT,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL,
  prev_hash TEXT NOT NULL,
  row_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_endpoints (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities(id),
  url TEXT NOT NULL,
  secret TEXT NOT NULL,
  events_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  endpoint_id TEXT NOT NULL REFERENCES webhook_endpoints(id),
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  event_type TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_status INTEGER,
  delivered_at TEXT,
  next_retry_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS outbound_emails (
  id TEXT PRIMARY KEY,
  envelope_id TEXT,
  party_id TEXT,
  template_type TEXT,
  to_address TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_html TEXT NOT NULL,
  body_text TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  attachments_json TEXT
);

CREATE TABLE IF NOT EXISTS compliance_company (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL DEFAULT '',
  legal_name TEXT NOT NULL DEFAULT '',
  company_number TEXT NOT NULL DEFAULT '',
  registered_office TEXT NOT NULL DEFAULT '',
  from_address TEXT NOT NULL DEFAULT '',
  intro_email_text TEXT NOT NULL DEFAULT '',
  email_signature_html TEXT NOT NULL DEFAULT '',
  email_signature_text TEXT NOT NULL DEFAULT '',
  smtp_host TEXT,
  smtp_port INTEGER,
  smtp_user TEXT,
  smtp_pass TEXT,
  smtp_provider TEXT,
  updated_at TEXT
);

CREATE TABLE IF NOT EXISTS appendices (
  id TEXT PRIMARY KEY,
  entity_id TEXT REFERENCES entities(id),
  industry TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  storage_ref TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  party_shape TEXT,
  contract_types TEXT
);

CREATE TABLE IF NOT EXISTS pack_templates (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  contract_type TEXT NOT NULL,
  file_name TEXT,
  docx_ref TEXT NOT NULL,
  preview_ref TEXT,
  outline_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS word_pack_files (
  id TEXT PRIMARY KEY,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  field_key TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  storage_ref TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS document_covers (
  id TEXT PRIMARY KEY,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  document TEXT NOT NULL CHECK (document IN ('contract','pack')),
  contract_type TEXT NOT NULL CHECK (contract_type IN ('three_lower','three_higher','four')),
  side TEXT NOT NULL CHECK (side IN ('front','back')),
  file_name TEXT,
  docx_ref TEXT NOT NULL,
  preview_ref TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS company_name_changes (
  id TEXT PRIMARY KEY,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  role_key TEXT NOT NULL,
  previous_name TEXT NOT NULL,
  new_name TEXT NOT NULL,
  sort_index INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS pack_files (
  id TEXT PRIMARY KEY,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  role_key TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('dd','appendix')),
  requirement_key TEXT NOT NULL,
  name_change_id TEXT,
  original_name TEXT,
  mime TEXT,
  size_bytes INTEGER,
  storage_ref TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  uploaded_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS dd_flags (
  envelope_id TEXT NOT NULL,
  role_key TEXT NOT NULL,
  flag_key TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (envelope_id, role_key, flag_key)
);

CREATE TABLE IF NOT EXISTS appendix_fields (
  id TEXT PRIMARY KEY,
  appendix_id TEXT NOT NULL REFERENCES appendices(id),
  role_key TEXT NOT NULL CHECK (role_key IN ('company','agency','supplier','spv')),
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL CHECK (field_type IN (
    'text','date','checkbox','signature','initials','attachment'
  )),
  required INTEGER NOT NULL DEFAULT 1,
  page INTEGER NOT NULL DEFAULT 0,
  x DOUBLE PRECISION NOT NULL,
  y DOUBLE PRECISION NOT NULL,
  w DOUBLE PRECISION NOT NULL,
  h DOUBLE PRECISION NOT NULL
);

CREATE TABLE IF NOT EXISTS directory_parties (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('broker','contractor','client','supplier')),
  company_name TEXT NOT NULL,
  signer_name TEXT NOT NULL,
  signer_role TEXT NOT NULL CHECK (signer_role IN ('director','authorised_signatory')),
  signer_email TEXT NOT NULL,
  entity_id TEXT REFERENCES entities(id),
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL DEFAULT 0,
  company_number TEXT NOT NULL DEFAULT '',
  signature_ref TEXT,
  signature_method TEXT,
  signature_text TEXT,
  signature_saved_at TEXT,
  registered_office TEXT NOT NULL DEFAULT '',
  normal_name TEXT NOT NULL DEFAULT '',
  paye_reference TEXT NOT NULL DEFAULT '',
  insurance_json TEXT
);

CREATE TABLE IF NOT EXISTS library_templates (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  entity_id TEXT NOT NULL REFERENCES entities(id),
  template_id TEXT NOT NULL REFERENCES templates(id),
  broker_party_id TEXT NOT NULL REFERENCES directory_parties(id),
  contractor_party_id TEXT NOT NULL REFERENCES directory_parties(id),
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS party_registry (
  party_id TEXT PRIMARY KEY REFERENCES directory_parties(id),
  company_number TEXT NOT NULL,
  legal_name TEXT,
  status TEXT,
  incorporated_on TEXT,
  registered_office TEXT,
  company_type TEXT,
  profile_json TEXT,
  officers_json TEXT,
  psc_json TEXT,
  sanctions_json TEXT,
  fetched_at TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS party_files (
  id TEXT PRIMARY KEY,
  party_id TEXT NOT NULL REFERENCES directory_parties(id),
  source TEXT NOT NULL CHECK (source IN ('companies_house','upload')),
  requirement_key TEXT NOT NULL,
  label TEXT NOT NULL,
  original_name TEXT,
  mime TEXT,
  storage_ref TEXT NOT NULL,
  file_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  source_ref TEXT
);

CREATE TABLE IF NOT EXISTS envelope_doc_checks (
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  doc_key TEXT NOT NULL,
  received_on TEXT,
  checked_on TEXT,
  checked_by TEXT,
  PRIMARY KEY (envelope_id, doc_key)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS envelope_pep_checks (
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  role_key TEXT NOT NULL,
  person_key TEXT NOT NULL,
  result TEXT NOT NULL DEFAULT 'clear' CHECK (result IN ('clear','flag')),
  approved_by TEXT,
  approved_on TEXT,
  PRIMARY KEY (envelope_id, role_key, person_key)
);

CREATE TABLE IF NOT EXISTS envelope_fields (
  id TEXT NOT NULL,
  envelope_id TEXT NOT NULL REFERENCES envelopes(id),
  role_id TEXT NOT NULL REFERENCES template_roles(id),
  source TEXT NOT NULL CHECK (source IN ('master','appendix')),
  appendix_id TEXT,
  field_key TEXT NOT NULL,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL CHECK (field_type IN (
    'text','date','checkbox','signature','initials','attachment'
  )),
  required INTEGER NOT NULL DEFAULT 1,
  page INTEGER NOT NULL DEFAULT 0,
  x DOUBLE PRECISION NOT NULL,
  y DOUBLE PRECISION NOT NULL,
  w DOUBLE PRECISION NOT NULL,
  h DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (envelope_id, id)
);

CREATE TABLE IF NOT EXISTS stored_files (
  storage_ref TEXT PRIMARY KEY,
  bytes BYTEA NOT NULL,
  created_at TEXT NOT NULL
);
