CREATE TABLE IF NOT EXISTS listing_inquiries (
  id TEXT PRIMARY KEY,
  listing_id TEXT NOT NULL REFERENCES listings(id),
  buyer_id TEXT NOT NULL REFERENCES users(id),
  seller_id TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL CHECK (status IN ('PENDING', 'ACCEPTED', 'DECLINED')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (buyer_id <> seller_id),
  UNIQUE (listing_id, buyer_id)
);
CREATE INDEX IF NOT EXISTS listing_inquiries_buyer ON listing_inquiries(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS listing_inquiries_seller ON listing_inquiries(seller_id, created_at DESC);

CREATE TABLE IF NOT EXISTS listing_inquiry_messages (
  id TEXT PRIMARY KEY,
  inquiry_id TEXT NOT NULL REFERENCES listing_inquiries(id),
  sender_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listing_inquiry_messages_thread ON listing_inquiry_messages(inquiry_id, created_at, id);
