ALTER TABLE business_transactions DROP CONSTRAINT IF EXISTS business_transactions_transaction_type_check;
ALTER TABLE business_transactions ADD CONSTRAINT business_transactions_transaction_type_check
  CHECK (transaction_type IN ('sale','purchase','expense','income','customer_payment','supplier_payment','stock_adjustment','reversal'));
