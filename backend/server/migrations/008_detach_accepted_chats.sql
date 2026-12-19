-- Run once for the original NOT NULL schema, inside a checked transaction.
-- Only accepted conversations may outlive their original public demand.
CREATE TABLE connection_requests_new (
  id TEXT PRIMARY KEY,
  public_demand_id TEXT REFERENCES public_demands(id) ON DELETE SET NULL,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  seller_id TEXT NOT NULL REFERENCES users(id),
  buyer_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (public_demand_id IS NOT NULL OR status = 'ACCEPTED'),
  UNIQUE (public_demand_id, listing_id)
);
INSERT INTO connection_requests_new
  SELECT id, public_demand_id, listing_id, seller_id, buyer_id, status, created_at, updated_at
  FROM connection_requests;
DROP TABLE connection_requests;
ALTER TABLE connection_requests_new RENAME TO connection_requests;
CREATE INDEX connection_requests_buyer ON connection_requests(buyer_id, created_at DESC);
CREATE INDEX connection_requests_seller ON connection_requests(seller_id, created_at DESC);
