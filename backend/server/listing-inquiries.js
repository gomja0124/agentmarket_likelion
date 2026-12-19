import { randomUUID } from 'node:crypto';
import { ApiError, forbidden, invalidState, notFound, validationError } from './errors.js';

const select = `SELECT q.*, l.title AS listing_title FROM listing_inquiries q
  JOIN listings l ON l.id=q.listing_id`;
const view = (row, userId) => ({ id: row.id, listingId: row.listing_id, listingTitle: row.listing_title,
  isBuyer: row.buyer_id === userId, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at });

// Direct inquiries are private human conversations, separate from public demands.
export function handleListingInquiries({ store, context, segments, method, body, response, send }) {
  const create = method === 'POST' && segments.length === 4 && segments[0] === 'api' &&
    segments[1] === 'listings' && segments[3] === 'inquiries';
  if (!create && !(segments[0] === 'api' && segments[1] === 'listing-inquiries')) return false;
  if (context.actorType !== 'HUMAN') throw forbidden('문의와 대화는 로그인한 사용자가 직접 이용해 주세요.');
  const db = store.db;
  const now = new Date().toISOString();
  const get = id => db.prepare(select + ' WHERE q.id=?').get(id);

  if (create) {
    const listing = store.getListing(segments[2]);
    if (!listing) throw notFound('매물을 찾을 수 없습니다.');
    if (listing.isSample) throw invalidState('시연용 매물에는 문의할 수 없습니다.');
    if (listing.sellerId === context.userId) throw invalidState('내 판매글에는 문의할 수 없습니다.');
    if (!store.isPublicListing(listing)) throw invalidState('현재 판매 가능한 실매물에만 문의할 수 있습니다.');
    const result = store.transaction(() => {
      const existing = db.prepare(select + ' WHERE q.listing_id=? AND q.buyer_id=?').get(listing.id, context.userId);
      if (existing) {
        if (existing.status === 'DECLINED') throw invalidState('판매자가 거절한 문의입니다. 다시 보낼 수 없습니다.');
        return { status: 200, row: existing };
      }
      const id = randomUUID();
      db.prepare(`INSERT INTO listing_inquiries (id,listing_id,buyer_id,seller_id,status,created_at,updated_at)
        VALUES (?,?,?,?,'PENDING',?,?)`).run(id, listing.id, context.userId, listing.sellerId, now, now);
      return { status: 201, row: get(id) };
    });
    send(response, result.status, view(result.row, context.userId)); return true;
  }
  if (method === 'GET' && segments.length === 3 && segments[2] === 'mine') {
    const rows = db.prepare(select + ' WHERE q.buyer_id=? OR q.seller_id=? ORDER BY q.created_at DESC,q.id')
      .all(context.userId, context.userId);
    send(response, 200, rows.map(row => view(row, context.userId))); return true;
  }
  const inquiry = segments.length === 4 ? get(segments[2]) : null;
  if (!inquiry) throw notFound('문의를 찾을 수 없습니다.');
  if (inquiry.buyer_id !== context.userId && inquiry.seller_id !== context.userId) {
    throw forbidden('문의 당사자만 접근할 수 있습니다.');
  }
  const action = segments[3];
  if (method === 'POST' && ['accept', 'decline'].includes(action)) {
    if (inquiry.seller_id !== context.userId) throw forbidden('판매자만 문의를 수락하거나 거절할 수 있습니다.');
    if (inquiry.status !== 'PENDING') throw invalidState('이미 처리한 문의입니다.');
    if (action === 'accept' && !store.isPublicListing(store.getListing(inquiry.listing_id))) {
      throw invalidState('현재 판매 가능한 매물의 문의만 수락할 수 있습니다.');
    }
    db.prepare('UPDATE listing_inquiries SET status=?,updated_at=? WHERE id=?')
      .run(action === 'accept' ? 'ACCEPTED' : 'DECLINED', now, inquiry.id);
    send(response, 200, view(get(inquiry.id), context.userId)); return true;
  }
  if (action !== 'messages' || !['GET', 'POST'].includes(method)) throw notFound('경로를 찾을 수 없습니다.');
  if (inquiry.status !== 'ACCEPTED') throw invalidState('판매자가 문의를 수락한 뒤에 대화할 수 있습니다.');
  store.purgeOldConnectionMessages(new Date(Date.now() - 30 * 86_400_000).toISOString());
  const messageView = row => ({ id: row.id, body: row.body,
    fromMe: row.sender_id === context.userId, createdAt: row.created_at });
  if (method === 'GET') {
    const rows = db.prepare('SELECT * FROM listing_inquiry_messages WHERE inquiry_id=? ORDER BY created_at,id').all(inquiry.id);
    send(response, 200, rows.map(messageView)); return true;
  }
  if (Date.parse(inquiry.updated_at) < Date.now() - 30 * 86_400_000) throw invalidState('문의 수락 후 30일이 지나 대화가 종료됐습니다.');
  const message = typeof body?.message === 'string' ? body.message.trim().replace(/[\u0000-\u001f\u007f]/g, ' ') : '';
  if (!message || message.length > 500) throw validationError('메시지는 1~500자로 입력해 주세요.', { field: 'message' });
  if (/(?:https?:\/\/|www\.|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:^|\D)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)|\b\d{7,}\b)/i.test(message)) {
    throw validationError('전화번호·이메일·외부 링크·계좌번호는 대화에 적을 수 없습니다.', { field: 'message' });
  }
  const count = db.prepare(`SELECT COUNT(*) AS count FROM listing_inquiry_messages
    WHERE inquiry_id=? AND sender_id=? AND created_at>=?`)
    .get(inquiry.id, context.userId, new Date(Date.now() - 60_000).toISOString()).count;
  if (count >= 6) throw new ApiError(429, 'RATE_LIMITED', '1분에 최대 6개 메시지를 보낼 수 있습니다.');
  const id = randomUUID();
  db.prepare('INSERT INTO listing_inquiry_messages (id,inquiry_id,sender_id,body,created_at) VALUES (?,?,?,?,?)')
    .run(id, inquiry.id, context.userId, message, now);
  send(response, 201, messageView({ id, sender_id: context.userId, body: message, created_at: now }));
  return true;
}
