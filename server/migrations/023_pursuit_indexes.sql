-- Indexes for what the pursuit tracker reads for every row it shows: the customer PO date and the
-- linked quotes and orders of a deal. Without them each pursuit would scan every order and quote.
-- Partial, because most orders and quotes are not linked to a deal.
CREATE INDEX sales_orders_deal_idx ON sales_orders (deal_id) WHERE deal_id IS NOT NULL;
CREATE INDEX quotes_deal_idx ON quotes (deal_id) WHERE deal_id IS NOT NULL;
