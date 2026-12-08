-- Bingwa Wa Magari Used — Vehicle & Business Management System (VMS)
-- Complete Relational Database Schema (PostgreSQL / MySQL compatible)
-- Aligned with src/types/app.ts (Single Yard, Deal Pipeline, Buy-In & Consignment,
-- Daily/Flexible Lipa Polepole, Yard Operations, Boss Profit, Vaulted Documents, Recycle Bin).

CREATE TABLE offices (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  address TEXT NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  radius_meters INT NOT NULL DEFAULT 50,
  daily_check_in_code VARCHAR(32),
  allow_authorized_pc_terminal BOOLEAN DEFAULT TRUE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE roles (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  department VARCHAR(120) NOT NULL,
  description TEXT,
  is_core BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE permissions (
  id VARCHAR(64) PRIMARY KEY,
  label VARCHAR(120) NOT NULL,
  description TEXT
);

CREATE TABLE role_permissions (
  role_id VARCHAR(64) REFERENCES roles(id) ON DELETE CASCADE,
  permission_id VARCHAR(64) REFERENCES permissions(id) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE users (
  id VARCHAR(64) PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  username VARCHAR(80) UNIQUE,
  desk_label VARCHAR(80),
  email VARCHAR(160) UNIQUE NOT NULL,
  phone VARCHAR(40),
  password_hash TEXT NOT NULL,
  role_id VARCHAR(64) REFERENCES roles(id),
  office_id VARCHAR(64) REFERENCES offices(id),
  status VARCHAR(20) NOT NULL DEFAULT 'Active',
  joined_date DATE NOT NULL,
  revoked_date DATE,
  revoked_reason TEXT,
  password_reset_requested_at TIMESTAMP,
  leave_status VARCHAR(30),
  leave_until_date DATE,
  warnings_json TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE customers (
  id VARCHAR(64) PRIMARY KEY,
  full_name VARCHAR(160) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  alt_phone VARCHAR(40),
  email VARCHAR(160),
  address TEXT,
  national_id VARCHAR(64),
  assigned_staff_id VARCHAR(64) REFERENCES users(id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE vehicles (
  id VARCHAR(64) PRIMARY KEY,
  make_model VARCHAR(160) NOT NULL,
  year INT NOT NULL,
  reg_number VARCHAR(40) UNIQUE NOT NULL,
  chassis_no VARCHAR(80) NOT NULL,
  engine_number VARCHAR(80),
  color VARCHAR(60),
  mileage_km INT DEFAULT 0,
  fuel_type VARCHAR(30),
  transmission VARCHAR(30),
  office_id VARCHAR(64) REFERENCES offices(id),
  buying_price_tzs BIGINT NOT NULL DEFAULT 0,
  selling_price_tzs BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(40) NOT NULL DEFAULT 'Available',
  source_type VARCHAR(60) DEFAULT 'Showroom Stock',
  import_origin VARCHAR(120),
  vessel_or_bl_no VARCHAR(120),
  eta_date DATE,
  import_lead_time_days VARCHAR(40),
  clearing_stage VARCHAR(40),
  is_consignment BOOLEAN DEFAULT FALSE,
  consignment_owner_name VARCHAR(160),
  consignment_owner_phone VARCHAR(40),
  consignment_agreed_payout_tzs BIGINT DEFAULT 0,
  consignment_payout_status VARCHAR(40),
  consignment_paid_date DATE,
  local_purchase_verification_json TEXT,
  docs_json TEXT,
  pdi_checklist_json TEXT,
  posted_online_json TEXT,
  key_holder_name VARCHAR(160),
  key_holder_staff_id VARCHAR(64) REFERENCES users(id),
  key_updated_at VARCHAR(40),
  assigned_sales_id VARCHAR(64) REFERENCES users(id),
  photo_vault_ref TEXT,
  notes TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE vehicle_status_history (
  id VARCHAR(64) PRIMARY KEY,
  vehicle_id VARCHAR(64) REFERENCES vehicles(id) ON DELETE CASCADE,
  previous_status VARCHAR(40),
  new_status VARCHAR(40) NOT NULL,
  changed_by_staff_id VARCHAR(64) REFERENCES users(id),
  changed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE deal_files (
  id VARCHAR(64) PRIMARY KEY,
  created_at_date DATE NOT NULL,
  created_at_time VARCHAR(10) NOT NULL,
  office_id VARCHAR(64) REFERENCES offices(id),
  deal_direction VARCHAR(30) NOT NULL DEFAULT 'Client Buying',
  buy_in_arrangement VARCHAR(50),
  client_name VARCHAR(160) NOT NULL,
  client_phone VARCHAR(40) NOT NULL,
  visit_purpose VARCHAR(80) NOT NULL,
  reception_notes TEXT,
  received_by_staff_id VARCHAR(64) REFERENCES users(id),
  assigned_sales_staff_id VARCHAR(64) REFERENCES users(id),
  assigned_desk_label VARCHAR(80),
  inspector_staff_id VARCHAR(64) REFERENCES users(id),
  assigned_inspector_label VARCHAR(80),
  accountant_staff_id VARCHAR(64) REFERENCES users(id),
  selected_vehicle_id VARCHAR(64) REFERENCES vehicles(id),
  selected_vehicle_label VARCHAR(180),
  selected_reg_number VARCHAR(40),
  agreed_price_tzs BIGINT,
  payment_type VARCHAR(30),
  payment_frequency VARCHAR(20),
  deposit_paid_tzs BIGINT DEFAULT 0,
  repayment_months INT DEFAULT 1,
  payment_method VARCHAR(40),
  payment_reference VARCHAR(120),
  customer_nida VARCHAR(64),
  broker_name VARCHAR(160),
  broker_phone VARCHAR(40),
  broker_commission_tzs BIGINT DEFAULT 0,
  repair_cost_tzs BIGINT DEFAULT 0,
  sales_commission_tzs BIGINT DEFAULT 0,
  inspector_fee_tzs BIGINT DEFAULT 0,
  other_expenses_tzs BIGINT DEFAULT 0,
  boss_profit_tzs BIGINT,
  boss_profit_note TEXT,
  linked_sale_id VARCHAR(64),
  linked_purchased_vehicle_id VARCHAR(64) REFERENCES vehicles(id),
  deal_outcome VARCHAR(20) DEFAULT 'Pending',
  deal_failure_reason TEXT,
  stage VARCHAR(40) NOT NULL DEFAULT 'At Sales Desk',
  verification_json TEXT,
  history_json TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE sales (
  id VARCHAR(64) PRIMARY KEY,
  vehicle_id VARCHAR(64) REFERENCES vehicles(id),
  vehicle_label VARCHAR(180),
  reg_number VARCHAR(40),
  customer_id VARCHAR(64) REFERENCES customers(id),
  customer_name VARCHAR(160) NOT NULL,
  customer_phone VARCHAR(40) NOT NULL,
  customer_nida VARCHAR(64),
  sales_staff_id VARCHAR(64) REFERENCES users(id),
  original_sales_staff_id VARCHAR(64) REFERENCES users(id),
  inspector_staff_id VARCHAR(64) REFERENCES users(id),
  deal_file_id VARCHAR(64) REFERENCES deal_files(id),
  office_id VARCHAR(64) REFERENCES offices(id),
  payment_type VARCHAR(30) NOT NULL,
  payment_frequency VARCHAR(20) DEFAULT 'Monthly',
  total_price_tzs BIGINT NOT NULL,
  deposit_tzs BIGINT NOT NULL DEFAULT 0,
  monthly_installment_tzs BIGINT DEFAULT 0,
  daily_installment_tzs BIGINT DEFAULT 0,
  total_months INT DEFAULT 1,
  next_due_date DATE,
  guarantor_name VARCHAR(160),
  guarantor_phone VARCHAR(40),
  card_held_status VARCHAR(40) NOT NULL DEFAULT 'Released',
  approval_status VARCHAR(30) NOT NULL DEFAULT 'Pending Approval',
  repair_services_cost_tzs BIGINT DEFAULT 0,
  sales_commission_tzs BIGINT DEFAULT 0,
  inspector_fee_tzs BIGINT DEFAULT 0,
  broker_name VARCHAR(160),
  broker_phone VARCHAR(40),
  broker_commission_pct DOUBLE PRECISION,
  broker_commission_tzs BIGINT DEFAULT 0,
  other_deal_expenses_tzs BIGINT DEFAULT 0,
  boss_profit_tzs BIGINT,
  boss_profit_note TEXT,
  boss_profit_updated_at VARCHAR(40),
  receipt_vault_ref TEXT,
  nida_vault_ref TEXT,
  contract_vault_ref TEXT,
  reg_card_vault_ref TEXT,
  contract_json TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE payments (
  id VARCHAR(64) PRIMARY KEY,
  sale_id VARCHAR(64) REFERENCES sales(id) ON DELETE CASCADE,
  amount_tzs BIGINT NOT NULL,
  method VARCHAR(40) NOT NULL,
  reference VARCHAR(120),
  recorded_by_staff_id VARCHAR(64) REFERENCES users(id),
  paid_date DATE NOT NULL,
  paid_time VARCHAR(10) NOT NULL,
  paid_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE expense_categories (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(80) UNIQUE NOT NULL
);

CREATE TABLE expenses (
  id VARCHAR(64) PRIMARY KEY,
  office_id VARCHAR(64) REFERENCES offices(id),
  recorded_by_staff_id VARCHAR(64) REFERENCES users(id),
  category VARCHAR(80) NOT NULL,
  description TEXT NOT NULL,
  amount_tzs BIGINT NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Pending',
  approved_by_staff_id VARCHAR(64) REFERENCES users(id),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE garage_jobs (
  id VARCHAR(64) PRIMARY KEY,
  vehicle_id VARCHAR(64) REFERENCES vehicles(id) ON DELETE CASCADE,
  office_id VARCHAR(64) REFERENCES offices(id),
  garage_name VARCHAR(160) NOT NULL,
  issue_description TEXT NOT NULL,
  estimated_cost_tzs BIGINT NOT NULL DEFAULT 0,
  status VARCHAR(30) NOT NULL DEFAULT 'Pending Approval',
  job_date DATE NOT NULL,
  requested_by_staff_id VARCHAR(64) REFERENCES users(id),
  linked_expense_id VARCHAR(64) REFERENCES expenses(id),
  previous_vehicle_status VARCHAR(40),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE leads (
  id VARCHAR(64) PRIMARY KEY,
  sales_staff_id VARCHAR(64) REFERENCES users(id),
  office_id VARCHAR(64) REFERENCES offices(id),
  client_name VARCHAR(160) NOT NULL,
  client_phone VARCHAR(40),
  interested_vehicle VARCHAR(160),
  budget_tzs BIGINT DEFAULT 0,
  follow_up_date DATE,
  status VARCHAR(30) NOT NULL DEFAULT 'New',
  test_drive_outcome VARCHAR(80),
  notes TEXT,
  created_at_date DATE NOT NULL
);

CREATE TABLE appointments (
  id VARCHAR(64) PRIMARY KEY,
  appt_date DATE NOT NULL,
  appt_time VARCHAR(10) NOT NULL,
  office_id VARCHAR(64) REFERENCES offices(id),
  client_name VARCHAR(160) NOT NULL,
  client_phone VARCHAR(40),
  purpose TEXT NOT NULL,
  vehicle_reg VARCHAR(40),
  assigned_staff_id VARCHAR(64) REFERENCES users(id),
  created_by_staff_id VARCHAR(64) REFERENCES users(id),
  status VARCHAR(30) NOT NULL DEFAULT 'Scheduled'
);

CREATE TABLE visitors (
  id VARCHAR(64) PRIMARY KEY,
  visit_date DATE NOT NULL,
  time_in VARCHAR(10) NOT NULL,
  office_id VARCHAR(64) REFERENCES offices(id),
  visitor_name VARCHAR(160) NOT NULL,
  phone VARCHAR(40),
  category VARCHAR(40) NOT NULL,
  purpose TEXT,
  meeting_with_staff_id VARCHAR(64) REFERENCES users(id),
  recorded_by_staff_id VARCHAR(64) REFERENCES users(id)
);

CREATE TABLE after_sales_logs (
  id VARCHAR(64) PRIMARY KEY,
  sale_id VARCHAR(64) REFERENCES sales(id) ON DELETE CASCADE,
  customer_name VARCHAR(160) NOT NULL,
  reg_number VARCHAR(40),
  log_date DATE NOT NULL,
  recorded_by_staff_id VARCHAR(64) REFERENCES users(id),
  feedback TEXT NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'Satisfied'
);

CREATE TABLE it_tickets (
  id VARCHAR(64) PRIMARY KEY,
  ticket_date DATE NOT NULL,
  created_by_staff_id VARCHAR(64) REFERENCES users(id),
  office_id VARCHAR(64) REFERENCES offices(id),
  device_or_topic VARCHAR(180) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'Open',
  note TEXT
);

CREATE TABLE it_assets (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(160) NOT NULL,
  category VARCHAR(60) NOT NULL,
  serial_or_tag VARCHAR(80) UNIQUE NOT NULL,
  office_id VARCHAR(64) REFERENCES offices(id),
  condition VARCHAR(30) NOT NULL DEFAULT 'Working',
  last_checked_date DATE NOT NULL
);

CREATE TABLE document_vault (
  id VARCHAR(80) PRIMARY KEY,
  file_name VARCHAR(255) NOT NULL,
  mime_type VARCHAR(120) NOT NULL,
  encoding VARCHAR(16) NOT NULL DEFAULT 'raw',
  payload_bytes BYTEA NOT NULL,
  original_size_bytes BIGINT NOT NULL DEFAULT 0,
  stored_size_bytes BIGINT NOT NULL DEFAULT 0,
  saved_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE documents (
  id VARCHAR(64) PRIMARY KEY,
  vehicle_id VARCHAR(64) REFERENCES vehicles(id) ON DELETE CASCADE,
  customer_id VARCHAR(64) REFERENCES customers(id) ON DELETE CASCADE,
  vault_id VARCHAR(80) REFERENCES document_vault(id),
  doc_type VARCHAR(60) NOT NULL,
  file_name VARCHAR(255) NOT NULL,
  uploaded_by_staff_id VARCHAR(64) REFERENCES users(id),
  uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE tasks (
  id VARCHAR(64) PRIMARY KEY,
  title VARCHAR(200) NOT NULL,
  category VARCHAR(60),
  office_id VARCHAR(64) REFERENCES offices(id),
  assigned_to_staff_id VARCHAR(64) REFERENCES users(id),
  created_by_staff_id VARCHAR(64) REFERENCES users(id),
  due_date DATE,
  status VARCHAR(30) NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE notifications (
  id VARCHAR(64) PRIMARY KEY,
  target_staff_id VARCHAR(64) REFERENCES users(id),
  title VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  tone VARCHAR(20) NOT NULL DEFAULT 'info',
  is_read BOOLEAN DEFAULT FALSE,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE activity_logs (
  id VARCHAR(64) PRIMARY KEY,
  staff_id VARCHAR(64) REFERENCES users(id),
  office_id VARCHAR(64) REFERENCES offices(id),
  category VARCHAR(40) NOT NULL,
  action VARCHAR(255) NOT NULL,
  details TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE approvals (
  id VARCHAR(64) PRIMARY KEY,
  entity_type VARCHAR(40) NOT NULL,
  entity_id VARCHAR(64) NOT NULL,
  status VARCHAR(30) NOT NULL,
  reviewed_by_staff_id VARCHAR(64) REFERENCES users(id),
  reviewed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE system_settings (
  setting_key VARCHAR(80) PRIMARY KEY,
  setting_value TEXT NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) REFERENCES users(id),
  activity_type VARCHAR(60) NOT NULL,
  record_ref VARCHAR(120),
  previous_value TEXT,
  new_value TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE attendance (
  id VARCHAR(64) PRIMARY KEY,
  staff_id VARCHAR(64) REFERENCES users(id),
  office_id VARCHAR(64) REFERENCES offices(id),
  attendance_date DATE NOT NULL,
  check_in_time VARCHAR(10) NOT NULL,
  check_out_time VARCHAR(10),
  distance_meters INT DEFAULT 0,
  verification_method VARCHAR(60),
  status VARCHAR(20) NOT NULL
);

CREATE TABLE recycle_bin (
  id VARCHAR(64) PRIMARY KEY,
  record_type VARCHAR(40) NOT NULL,
  record_id VARCHAR(64) NOT NULL,
  label VARCHAR(200) NOT NULL,
  details TEXT,
  deleted_by_staff_id VARCHAR(64) REFERENCES users(id),
  deleted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  reason TEXT NOT NULL,
  payload_json TEXT NOT NULL
);
