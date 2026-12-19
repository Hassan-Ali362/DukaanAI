CREATE TABLE IF NOT EXISTS businesses (
  id text PRIMARY KEY,
  name text NOT NULL,
  currency char(3) NOT NULL DEFAULT 'PKR' CHECK (currency = 'PKR'),
  timezone text NOT NULL DEFAULT 'Asia/Karachi',
  preferred_language text NOT NULL DEFAULT 'auto',
  default_payment_type text NOT NULL DEFAULT 'cash' CHECK (default_payment_type IN ('cash','credit')),
  allow_negative_stock boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS users (
  id text PRIMARY KEY,
  phone_hash text UNIQUE,
  display_name text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS business_memberships (
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  user_id text NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  role text NOT NULL CHECK (role IN ('owner','manager','staff','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,user_id)
);
CREATE TABLE IF NOT EXISTS whatsapp_integrations (
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  phone_number_id text NOT NULL UNIQUE,
  provider text NOT NULL DEFAULT 'meta-cloud-api' CHECK (provider IN ('meta-cloud-api','mock')),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,phone_number_id)
);

CREATE TABLE IF NOT EXISTS products (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  name text NOT NULL,
  normalized_name text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('kg','g','l','ml','piece','packet','carton')),
  sell_price numeric(14,2) CHECK (sell_price IS NULL OR sell_price > 0),
  cost_price numeric(14,2) CHECK (cost_price IS NULL OR cost_price >= 0),
  minimum_stock numeric(14,3) NOT NULL DEFAULT 0 CHECK (minimum_stock >= 0),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,normalized_name),
  UNIQUE (business_id,id)
);
CREATE INDEX IF NOT EXISTS products_business_active_idx ON products(business_id,active);
CREATE TABLE IF NOT EXISTS product_aliases (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  product_id text NOT NULL,
  alias text NOT NULL,
  normalized_alias text NOT NULL,
  language text,
  FOREIGN KEY (business_id,product_id) REFERENCES products(business_id,id) ON DELETE RESTRICT,
  UNIQUE (business_id,normalized_alias)
);
CREATE INDEX IF NOT EXISTS product_aliases_product_idx ON product_aliases(business_id,product_id);
CREATE TABLE IF NOT EXISTS inventory (
  business_id text NOT NULL,
  product_id text NOT NULL,
  quantity numeric(14,3) NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id,product_id),
  FOREIGN KEY (business_id,product_id) REFERENCES products(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  product_id text NOT NULL,
  transaction_id text,
  movement_type text NOT NULL CHECK (movement_type IN ('opening','purchase','sale','adjustment_in','adjustment_out','reversal')),
  quantity_delta numeric(14,3) NOT NULL CHECK (quantity_delta <> 0),
  unit text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,product_id) REFERENCES products(business_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS stock_movement_history_idx ON stock_movements(business_id,product_id,created_at DESC);

CREATE TABLE IF NOT EXISTS customers (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  name text NOT NULL,
  normalized_name text NOT NULL,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,id)
);
CREATE INDEX IF NOT EXISTS customers_name_idx ON customers(business_id,normalized_name);
CREATE TABLE IF NOT EXISTS suppliers (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  name text NOT NULL,
  normalized_name text NOT NULL,
  phone text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,id)
);
CREATE INDEX IF NOT EXISTS suppliers_name_idx ON suppliers(business_id,normalized_name);

CREATE TABLE IF NOT EXISTS business_transactions (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  transaction_type text NOT NULL CHECK (transaction_type IN ('sale','purchase','expense','income','customer_payment','supplier_payment','stock_adjustment','reversal')),
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','reversed')),
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  idempotency_key text NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,idempotency_key),
  UNIQUE (business_id,id)
);
CREATE INDEX IF NOT EXISTS transactions_recent_idx ON business_transactions(business_id,created_at DESC);
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='stock_movements_transaction_fk') THEN
    ALTER TABLE stock_movements ADD CONSTRAINT stock_movements_transaction_fk
      FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT;
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS sales (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  transaction_id text NOT NULL UNIQUE,
  customer_id text,
  payment_type text NOT NULL CHECK (payment_type IN ('cash','credit','partial')),
  discount numeric(14,2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,id),
  FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,customer_id) REFERENCES customers(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS sale_items (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  sale_id text NOT NULL,
  product_id text NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL,
  base_quantity numeric(14,3) NOT NULL CHECK (base_quantity > 0),
  unit_price numeric(14,2) NOT NULL CHECK (unit_price > 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total > 0),
  cost_snapshot numeric(14,2),
  FOREIGN KEY (business_id,sale_id) REFERENCES sales(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,product_id) REFERENCES products(business_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS sale_items_product_idx ON sale_items(business_id,product_id);

CREATE TABLE IF NOT EXISTS purchases (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  transaction_id text NOT NULL UNIQUE,
  supplier_id text,
  payment_type text NOT NULL CHECK (payment_type IN ('cash','credit','partial')),
  paid_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (business_id,id),
  FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,supplier_id) REFERENCES suppliers(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS purchase_items (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  purchase_id text NOT NULL,
  product_id text NOT NULL,
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit text NOT NULL,
  base_quantity numeric(14,3) NOT NULL CHECK (base_quantity > 0),
  unit_cost numeric(14,2) NOT NULL CHECK (unit_cost > 0),
  line_total numeric(14,2) NOT NULL CHECK (line_total > 0),
  FOREIGN KEY (business_id,purchase_id) REFERENCES purchases(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,product_id) REFERENCES products(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS expenses (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  transaction_id text NOT NULL UNIQUE,
  category text NOT NULL,
  description text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS incomes (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  transaction_id text NOT NULL UNIQUE,
  category text NOT NULL,
  description text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT
);
CREATE TABLE IF NOT EXISTS payments (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  transaction_id text NOT NULL UNIQUE,
  party_type text NOT NULL CHECK (party_type IN ('customer','supplier')),
  party_id text NOT NULL,
  customer_id text,
  supplier_id text,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  direction text NOT NULL CHECK (direction IN ('received','paid')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((party_type='customer' AND customer_id=party_id AND supplier_id IS NULL) OR (party_type='supplier' AND supplier_id=party_id AND customer_id IS NULL)),
  FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,customer_id) REFERENCES customers(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,supplier_id) REFERENCES suppliers(business_id,id) ON DELETE RESTRICT
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  transaction_id text NOT NULL,
  source_type text NOT NULL,
  description text NOT NULL,
  reversal_of text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (business_id,transaction_id) REFERENCES business_transactions(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,reversal_of) REFERENCES journal_entries(business_id,id) ON DELETE RESTRICT,
  UNIQUE (business_id,reversal_of),
  UNIQUE (business_id,id)
);
CREATE TABLE IF NOT EXISTS ledger_postings (
  id text PRIMARY KEY,
  business_id text NOT NULL,
  journal_entry_id text NOT NULL,
  account_code text NOT NULL CHECK (account_code IN ('cash','accounts_receivable','accounts_payable','inventory','sales_revenue','cost_of_goods_sold','expense','other_income','owner_equity')),
  debit numeric(14,2) NOT NULL DEFAULT 0 CHECK (debit >= 0),
  credit numeric(14,2) NOT NULL DEFAULT 0 CHECK (credit >= 0),
  customer_id text,
  supplier_id text,
  CHECK ((debit > 0 AND credit = 0) OR (credit > 0 AND debit = 0)),
  CHECK (customer_id IS NULL OR account_code = 'accounts_receivable'),
  CHECK (supplier_id IS NULL OR account_code = 'accounts_payable'),
  FOREIGN KEY (business_id,journal_entry_id) REFERENCES journal_entries(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,customer_id) REFERENCES customers(business_id,id) ON DELETE RESTRICT,
  FOREIGN KEY (business_id,supplier_id) REFERENCES suppliers(business_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS ledger_customer_balance_idx ON ledger_postings(business_id,customer_id,account_code);
CREATE INDEX IF NOT EXISTS ledger_supplier_balance_idx ON ledger_postings(business_id,supplier_id,account_code);
CREATE INDEX IF NOT EXISTS ledger_account_idx ON ledger_postings(business_id,account_code);
CREATE OR REPLACE VIEW customer_ledger AS
SELECT business_id,customer_id, sum(debit-credit)::numeric(14,2) AS balance
FROM ledger_postings WHERE customer_id IS NOT NULL GROUP BY business_id,customer_id;
CREATE OR REPLACE VIEW supplier_ledger AS
SELECT business_id,supplier_id, sum(credit-debit)::numeric(14,2) AS balance
FROM ledger_postings WHERE supplier_id IS NOT NULL GROUP BY business_id,supplier_id;

CREATE TABLE IF NOT EXISTS audit_logs (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  actor_type text NOT NULL,
  actor_id text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_business_time_idx ON audit_logs(business_id,created_at DESC);
CREATE TABLE IF NOT EXISTS conversations (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  sender_hash text NOT NULL,
  preferred_language text NOT NULL DEFAULT 'auto',
  last_message_at timestamptz,
  UNIQUE (business_id,sender_hash),
  UNIQUE (business_id,id)
);
CREATE TABLE IF NOT EXISTS conversation_states (
  conversation_id text PRIMARY KEY REFERENCES conversations(id) ON DELETE RESTRICT,
  pending_intent jsonb,
  last_question text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS whatsapp_messages (
  id text PRIMARY KEY,
  business_id text NOT NULL REFERENCES businesses(id) ON DELETE RESTRICT,
  conversation_id text,
  provider_message_id text NOT NULL,
  direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
  message_type text NOT NULL CHECK (message_type IN ('text','audio','status')),
  sender text,
  text_body text,
  media_id text,
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','processing','processed','failed','sent','delivered','read')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  raw_payload jsonb,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE (business_id,provider_message_id),
  FOREIGN KEY (business_id,conversation_id) REFERENCES conversations(business_id,id) ON DELETE RESTRICT
);
CREATE INDEX IF NOT EXISTS wa_messages_queue_idx ON whatsapp_messages(status,created_at) WHERE direction='inbound';
CREATE INDEX IF NOT EXISTS wa_messages_conversation_idx ON whatsapp_messages(business_id,conversation_id,created_at DESC);
CREATE TABLE IF NOT EXISTS webhook_events (
  provider_event_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION reject_financial_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'financial and audit history is append only';
END;
$$;
CREATE OR REPLACE FUNCTION protect_transaction_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN RAISE EXCEPTION 'transaction history is append only'; END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id OR
     NEW.transaction_type IS DISTINCT FROM OLD.transaction_type OR NEW.amount IS DISTINCT FROM OLD.amount OR
     NEW.idempotency_key IS DISTINCT FROM OLD.idempotency_key OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'transaction financial fields are immutable';
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (OLD.status='posted' AND NEW.status='reversed') THEN
    RAISE EXCEPTION 'invalid transaction status transition';
  END IF;
  IF NEW.result IS DISTINCT FROM OLD.result AND NOT (OLD.result IS NULL AND NEW.result IS NOT NULL) THEN
    RAISE EXCEPTION 'transaction result is immutable once recorded';
  END IF;
  RETURN NEW;
END;
$$;
CREATE OR REPLACE FUNCTION reject_row_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION '% is append only', TG_TABLE_NAME; END;
$$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='immutable_ledger_postings') THEN
    CREATE TRIGGER immutable_ledger_postings BEFORE UPDATE OR DELETE ON ledger_postings
    FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='immutable_journal_entries') THEN
    CREATE TRIGGER immutable_journal_entries BEFORE UPDATE OR DELETE ON journal_entries
    FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='immutable_audit_logs') THEN
    CREATE TRIGGER immutable_audit_logs BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION reject_financial_history_mutation();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='protect_transactions') THEN
    CREATE TRIGGER protect_transactions BEFORE UPDATE OR DELETE ON business_transactions FOR EACH ROW EXECUTE FUNCTION protect_transaction_history();
  END IF;
END $$;
DO $$ DECLARE table_name text; BEGIN
  FOREACH table_name IN ARRAY ARRAY['stock_movements','sales','sale_items','purchases','purchase_items','expenses','incomes','payments'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='immutable_'||table_name) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON %I FOR EACH ROW EXECUTE FUNCTION reject_row_mutation()', 'immutable_'||table_name, table_name);
    END IF;
  END LOOP;
END $$;
