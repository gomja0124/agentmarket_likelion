import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { Store } from './database.js';
import { ApiError, forbidden, invalidState, notFound, validationError } from './errors.js';
import { browseInventory } from './browse.js';
import { comparisonPage, exampleCandidates, examplePage, getExample } from './example-catalog.js';
import { matchListings } from './matching.js';
import { listingAdvice } from './listing-advice.js';
import { handleListingInquiries } from './listing-inquiries.js';
import { purchaseRequestResponse } from './purchase-api.js';
import { demandFromRequest, matchDemand, patchDemand, publicDemandView } from './reverse-market.js';
import { authConfigFromEnv, authenticate, issueToken, requireScope, requiredScope, SCOPES } from './auth.js';
import {
  CATEGORIES, CONDITIONS, LISTING_CAPACITIES, listingCapacity, listingMissing, normalizeListingDraft,
  normalizePurchaseRequest, purchaseRequestMissing, requestIdFrom,
} from './validation.js';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const now = () => new Date().toISOString();

const MAX_BODY_BYTES = 1_500_000;
const MAX_DRAIN_BYTES = 8_000_000;

/**
 * 본문을 읽는다. 제한을 넘으면 413을 돌려줄 수 있도록 소켓을 바로 끊지 않고 남은 본문을 비운다.
 * (끊어버리면 클라이언트는 413 대신 ECONNRESET을 본다.) 비정상적으로 큰 본문만 MAX_DRAIN_BYTES에서 끊는다.
 */
function parseJsonBody(request, response) {
  return new Promise((resolve, reject) => {
    let body = '';
    let received = 0;
    let overflow = false;
    request.on('data', chunk => {
      received += chunk.length;
      if (overflow) {
        if (received > MAX_DRAIN_BYTES) request.destroy(new ApiError(413, 'PAYLOAD_TOO_LARGE', '요청 본문이 너무 큽니다.'));
        return;
      }
      if (received > MAX_BODY_BYTES) {
        overflow = true;
        body = '';
        response.setHeader('Connection', 'close');
        return;
      }
      body += chunk;
    });
    request.on('end', () => {
      if (overflow) return reject(new ApiError(413, 'PAYLOAD_TOO_LARGE', `요청 본문이 너무 큽니다. 최대 ${MAX_BODY_BYTES} bytes.`));
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); }
      catch { reject(new ApiError(400, 'INVALID_JSON', 'JSON 요청 본문을 확인해 주세요.')); }
    });
    request.on('error', reject);
  });
}

function send(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function humanOnly(context, action) {
  if (context.actorType === 'AGENT') throw forbidden(`Agent는 ${action}할 수 없습니다. 사람의 승인이 필요합니다.`);
}

function requireOwner(actualId, context, message = '본인 소유의 데이터만 사용할 수 있습니다.') {
  if (actualId !== context.userId) throw forbidden(message);
}

function connectionView(connection, userId) {
  if (connection.buyerId !== userId) {
    const { buyerId, ...safe } = connection;
    return safe;
  }
  return connection;
}

function runCommand(store, context, request, body, { actionType, targetType, targetId, operation }, run) {
  const requestId = requestIdFrom(request, body);
  if (context.actorType === 'AGENT' && !requestId) {
    throw validationError('Agent 쓰기 요청에는 requestId 또는 Idempotency-Key가 필요합니다.', { field: 'requestId' });
  }
  const operationKey = `${request.method} ${operation}`;
  if (requestId) {
    const previous = store.getIdempotentResponse(context.userId, requestId, operationKey);
    if (previous?.deleted) throw invalidState('이미 삭제한 항목입니다. 새 요청으로 시작해 주세요.');
    if (previous) return previous;
  }

  try {
    return store.transaction(() => {
      const result = run();
      if (context.actorType === 'AGENT') {
        store.recordAgentAction({ id: randomUUID(), userId: context.userId, actionType, targetType,
          targetId: typeof targetId === 'function' ? targetId(result) : targetId,
          requestId, createdAt: now() });
        context.auditRecorded = true;
      }
      if (requestId) store.saveIdempotentResponse(context.userId, requestId, operationKey, result, now());
      return result;
    });
  } catch (error) {
    if (context.actorType === 'AGENT') {
      context.auditRecorded = true;
      store.recordAgentAction({ id: randomUUID(), userId: context.userId, actionType, targetType,
        targetId: typeof targetId === 'function' ? null : targetId,
        status: 'FAILED', requestId, createdAt: now() });
    }
    throw error;
  }
}

function failedActionFor(path) {
  if (path.includes('/listing-drafts') && path.endsWith('/publish')) return ['PUBLISH_LISTING', 'ListingDraft'];
  if (path.startsWith('/api/listings/') && path.endsWith('/drafts')) return ['CREATE_LISTING_DRAFT', 'ListingDraft'];
  if (path === '/api/listing-drafts') return ['CREATE_LISTING_DRAFT', 'ListingDraft'];
  if (path.startsWith('/api/listing-drafts/')) return ['UPDATE_LISTING_DRAFT', 'ListingDraft'];
  if (path.endsWith('/deactivate')) return ['DEACTIVATE_LISTING', 'Listing'];
  if (path.endsWith('/reactivate')) return ['REACTIVATE_LISTING', 'Listing'];
  if (path.endsWith('/sold')) return ['MARK_LISTING_SOLD', 'Listing'];
  if (path === '/api/purchase-requests') return ['CREATE_PURCHASE_REQUEST_DRAFT', 'PurchaseRequest'];
  if (path.endsWith('/confirm')) return ['CONFIRM_PURCHASE_REQUEST', 'PurchaseRequest'];
  if (path.endsWith('/search')) return ['SEARCH_LISTINGS', 'PurchaseRequest'];
  if (path.startsWith('/api/purchase-requests/')) return ['UPDATE_PURCHASE_REQUEST_DRAFT', 'PurchaseRequest'];
  return ['API_COMMAND', 'Unknown'];
}

function categorySchema(category) {
  if (!CATEGORIES.includes(category)) throw validationError('category는 PHONE 또는 TABLET이어야 합니다.', { field: 'category', allowed: CATEGORIES });
  return {
    category,
    requiredFields: ['category', 'model', 'priceKrw'],
    listingStorageOptionsGb: LISTING_CAPACITIES,
    optionalFields: ['title', 'description', 'brand', 'storageGb', 'condition', 'accessories', 'images'],
    questionHints: ['정확한 모델명은 무엇인가요?', '판매 가격은 얼마인가요?', '저장 용량과 제품 상태, 구성품을 알고 있나요?'],
    purchaseRequiredFields: ['category', 'maxBudgetKrw'],
    purchaseOptionalFields: ['modelQuery', 'storageGb', 'conditionPreferences'],
    purchaseQuestionHints: ['최대 예산은 얼마인가요?', '원하는 모델 또는 모델군이 있나요?', '최소 저장 용량은 몇 GB인가요?'],
  };
}

export function createApiServer({
  dbPath, seed = true, requireVerifiedListings, store = new Store({ dbPath, seed, requireVerifiedListings }),
  auth = authConfigFromEnv(), corsOrigin = process.env.AGENT_MARKET_CORS_ORIGIN || '*',
  mcpStep2Enabled = process.env.AGENT_MARKET_ENABLE_STEP2 === '1',
} = {}) {
  const server = createServer(async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', corsOrigin);
    if (corsOrigin !== '*') response.setHeader('Vary', 'Origin');
    response.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,DELETE,OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Idempotency-Key,X-User-Id,X-Actor-Type,X-Web-Secret');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    if (request.method === 'OPTIONS') { response.writeHead(204); response.end(); return; }

    let context;
    let body = {};
    let requestPath = '';
    try {
      const url = new URL(request.url, 'http://localhost');
      const path = url.pathname.replace(/\/$/, '') || '/';
      requestPath = path;
      const segments = path.split('/').filter(Boolean).map(segment => decodeURIComponent(segment));
      const method = request.method;

      // health는 인증 없이 열어둔다(배포 환경 readiness 확인용).
      if (method === 'GET' && segments.join('/') === 'api/health') {
        send(response, 200, { status: 'ok', database: 'sqlite', step: mcpStep2Enabled ? 2 : 1,
          mcpStep2Enabled, authMode: auth.mode }); return;
      }

      context = authenticate(request, store, auth, now());
      requireScope(context, requiredScope(method, path));
      if (['POST', 'PATCH', 'PUT'].includes(method)) body = await parseJsonBody(request, response);

      if (handleListingInquiries({ store, context, segments, method, body, response, send })) return;

      if (method === 'GET' && segments.join('/') === 'api/me') {
        send(response, 200, {
          userId: context.userId, actorType: context.actorType,
          scopes: context.scopes ?? SCOPES, tokenId: context.tokenId ?? null, tokenName: context.tokenName ?? null,
          nickname: store.getUser(context.userId)?.nickname ?? null,
        }); return;
      }
      if (segments.join('/') === 'api/agent-tokens' && method === 'GET') {
        humanOnly(context, 'Agent 토큰을 조회');
        send(response, 200, store.listAgentTokens(context.userId)); return;
      }
      if (segments.join('/') === 'api/agent-tokens' && method === 'POST') {
        humanOnly(context, 'Agent 토큰을 발급');
        send(response, 201, issueToken(store, context.userId, body, now())); return;
      }
      if (method === 'DELETE' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'agent-tokens') {
        humanOnly(context, 'Agent 토큰을 폐기');
        const token = store.getAgentToken(segments[2]);
        if (!token) throw notFound('Agent 토큰을 찾을 수 없습니다.');
        requireOwner(token.userId, context);
        send(response, 200, store.revokeAgentToken(token.id, now())); return;
      }
      if (method === 'GET' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'categories' && segments[3] === 'schema') {
        send(response, 200, categorySchema(segments[2].toUpperCase())); return;
      }
      if (method === 'POST' && path === '/api/listings/browse') {
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw validationError('검색 조건을 확인해 주세요.');
        if (body.examplesOnly === true) { send(response, 200, examplePage(body)); return; }
        const includeSamples = auth.mode === 'demo' || body.includeSamples === true;
        const inventory = store.listListings({ includeSamples, withImages: false });
        const comparison = auth.mode === 'strict' && context.actorType === 'AGENT' && body.includeExamples === true;
        const page = comparison ? comparisonPage(inventory, body) : browseInventory(inventory, body);
        for (const item of page.listings) {
          if (item.isExample) continue;
          if (context.actorType === 'HUMAN') item.images = store.getListing(item.id).images.slice(0, 1);
          else delete item.images;
        }
        send(response, 200, page); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/listings') {
        const requestedStatus = url.searchParams.get('status') || 'ACTIVE';
        if (requestedStatus !== 'ACTIVE') throw validationError('공개 매물 목록에서는 ACTIVE 상태만 조회할 수 있습니다.', { field: 'status' });
        const includeSamples = auth.mode === 'demo' || url.searchParams.get('includeSamples') === 'true';
        send(response, 200, store.listListings({ status: 'ACTIVE', query: url.searchParams.get('q') || '', includeSamples })); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/listings/mine') {
        send(response, 200, store.listListingsBySeller(context.userId)); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/listing-drafts/mine') {
        send(response, 200, store.listDraftsBySeller(context.userId)); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/listing-advice') {
        const input = Object.fromEntries(['category', 'model', 'storageGb', 'condition', 'priceKrw']
          .map(key => [key, url.searchParams.get(key)]));
        input.hasPhoto = url.searchParams.get('hasPhoto') === 'true';
        input.hasDescription = url.searchParams.get('hasDescription') === 'true';
        input.hasBatteryDetails = url.searchParams.get('hasBatteryDetails') === 'true';
        const includeSamples = url.searchParams.get('includeSamples') === 'true';
        send(response, 200, listingAdvice(store.listListings({ includeSamples }), input)); return;
      }
      if (method === 'DELETE' && segments.length === 3 && segments[0] === 'api' &&
          ['purchase-requests', 'public-demands'].includes(segments[1])) {
        humanOnly(context, '구매 조건이나 구해요를 삭제');
        const deletingRequest = segments[1] === 'purchase-requests';
        const removed = store.transaction(() => {
          const id = segments[2];
          const item = deletingRequest ? store.getPurchaseRequest(id) : store.getPublicDemand(id);
          if (!item) throw notFound(deletingRequest ? '구매 조건을 찾을 수 없습니다.' : '구해요를 찾을 수 없습니다.');
          requireOwner(item.buyerId, context);
          const demand = deletingRequest ? store.getPublicDemandByRequest(id) : item;
          // Confirm the exact linked row, including when another tab replaced it.
          if (deletingRequest && (demand?.id ?? null) !== url.searchParams.get('linkedDemandId')) {
            throw invalidState('연결된 구해요를 확인한 뒤 다시 삭제해 주세요.');
          }
          if (demand) {
            requireOwner(demand.buyerId, context);
            store.deletePublicDemand(demand);
          }
          if (deletingRequest) store.deletePurchaseRequest(item);
          return { deleted: true, purchaseRequestId: deletingRequest ? id : null, publicDemandId: demand?.id ?? null };
        });
        send(response, 200, removed); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/purchase-requests/mine') {
        send(response, 200, store.listRequestsByBuyer(context.userId).map(purchaseRequestResponse)); return;
      }
      if (method === 'GET' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'purchase-requests') {
        const value = store.getPurchaseRequest(segments[2]);
        if (!value) throw notFound('구매 조건을 찾을 수 없습니다.');
        requireOwner(value.buyerId, context);
        send(response, 200, purchaseRequestResponse(value)); return;
      }
      if (method === 'GET' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'listings') {
        const example = getExample(segments[2]);
        if (example) { send(response, 200, example); return; }
        const listing = store.getListing(segments[2]);
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        if (!store.isPublicListing(listing) && listing.sellerId !== context.userId) throw notFound('매물을 찾을 수 없습니다.');
        send(response, 200, listing); return;
      }

      if (method === 'POST' && segments.join('/') === 'api/listing-drafts') {
        const draft = runCommand(store, context, request, body, {
          actionType: 'CREATE_LISTING_DRAFT', targetType: 'ListingDraft', operation: path,
          targetId: result => result.id,
        }, () => {
          const value = normalizeListingDraft(body, { userId: context.userId, actorType: context.actorType, now: now(), id: randomUUID() });
          if (value.sourceListingId) {
            const source = store.getListing(value.sourceListingId);
            if (!source) throw notFound('수정할 매물을 찾을 수 없습니다.');
            requireOwner(source.sellerId, context);
          }
          return store.saveDraft(value);
        });
        send(response, 201, draft); return;
      }
      if (method === 'PATCH' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'listing-drafts') {
        const draftId = segments[2];
        const existing = store.getDraft(draftId);
        if (!existing) throw notFound('판매 초안을 찾을 수 없습니다.');
        requireOwner(existing.sellerId, context);
        if (existing.status === 'PUBLISHED') throw invalidState('게시된 초안은 수정할 수 없습니다. 새 초안에서 수정해 주세요.');
        const updated = runCommand(store, context, request, body, {
          actionType: 'UPDATE_LISTING_DRAFT', targetType: 'ListingDraft', targetId: draftId, operation: path,
        }, () => store.saveDraft(normalizeListingDraft(body, { existing, userId: context.userId, actorType: context.actorType, now: now(), id: draftId })));
        send(response, 200, updated); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listings' && segments[3] === 'drafts') {
        const source = store.getListing(segments[2]);
        if (!source) throw notFound('수정할 매물을 찾을 수 없습니다.');
        requireOwner(source.sellerId, context);
        if (source.status !== 'ACTIVE') throw invalidState('비활성 매물은 새 초안을 만들 수 없습니다.');
        const draft = runCommand(store, context, request, body, {
          actionType: 'CREATE_LISTING_DRAFT', targetType: 'ListingDraft', operation: path,
          targetId: result => result.id,
        }, () => store.saveDraft(normalizeListingDraft({ ...source, ...body, sourceListingId: source.id },
          { userId: context.userId, actorType: context.actorType, now: now(), id: randomUUID() })));
        send(response, 201, draft); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listing-drafts' && segments[3] === 'publish') {
        humanOnly(context, '판매글을 게시');
        const draftId = segments[2];
        const draft = store.getDraft(draftId);
        if (!draft) throw notFound('판매 초안을 찾을 수 없습니다.');
        requireOwner(draft.sellerId, context);
        if (draft.status === 'PUBLISHED') throw invalidState('게시된 초안은 다시 게시할 수 없습니다.');
        listingCapacity(draft.storageGb);
        const missing = listingMissing(draft);
        if (missing.length) throw validationError('게시 전에 필수 정보를 입력해 주세요.', { missingFields: missing });
        if (draft.status !== 'READY_FOR_REVIEW') throw invalidState('검토 가능한 초안만 게시할 수 있습니다.');
        if (draft.sourceListingId) {
          const source = store.getListing(draft.sourceListingId);
          if (!source) throw notFound('수정할 매물을 찾을 수 없습니다.');
          requireOwner(source.sellerId, context);
          if (source.status !== 'ACTIVE') throw invalidState('수정 원본 매물이 더 이상 활성 상태가 아닙니다.');
        }
        const listing = runCommand(store, context, request, body, {
          actionType: 'PUBLISH_LISTING', targetType: 'Listing', targetId: () => null, operation: path,
        }, () => {
          const published = store.publishDraft(draft, randomUUID(), now());
          store.expirePublicDemands(now());
          store.notifyMatchesForListing(published, now());
          return published;
        });
        send(response, 201, listing); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listings' && segments[3] === 'deactivate') {
        humanOnly(context, '매물을 비활성화');
        const listing = store.getListing(segments[2]);
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        requireOwner(listing.sellerId, context);
        if (listing.status !== 'ACTIVE') throw invalidState('활성 매물만 비활성화할 수 있습니다.');
        const updated = runCommand(store, context, request, body, {
          actionType: 'DEACTIVATE_LISTING', targetType: 'Listing', targetId: listing.id, operation: path,
        }, () => store.deactivateListing(listing.id, now()));
        send(response, 200, updated); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listings' && segments[3] === 'reactivate') {
        humanOnly(context, '매물을 다시 활성화');
        const listing = store.getListing(segments[2]);
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        requireOwner(listing.sellerId, context);
        if (listing.status !== 'INACTIVE') throw invalidState('비활성 매물만 다시 활성화할 수 있습니다.');
        if (listing.soldAt) throw invalidState('판매 완료한 매물은 다시 활성화할 수 없습니다. 새 판매글을 작성해 주세요.');
        const updated = runCommand(store, context, request, body, {
          actionType: 'REACTIVATE_LISTING', targetType: 'Listing', targetId: listing.id, operation: path,
        }, () => {
          const value = store.reactivateListing(listing.id, now());
          store.expirePublicDemands(now());
          store.notifyMatchesForListing(value, now());
          return value;
        });
        send(response, 200, updated); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listings' && segments[3] === 'sold') {
        humanOnly(context, '매물 판매 완료 처리');
        const listing = store.getListing(segments[2]);
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        requireOwner(listing.sellerId, context);
        if (listing.status !== 'ACTIVE') throw invalidState('활성 매물만 판매 완료 처리할 수 있습니다.');
        const updated = runCommand(store, context, request, body, {
          actionType: 'MARK_LISTING_SOLD', targetType: 'Listing', targetId: listing.id, operation: path,
        }, () => store.markListingSold(listing.id, now()));
        send(response, 200, updated); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listings' && segments[3] === 'verify') {
        humanOnly(context, '실매물 정보를 확인');
        const listing = store.getListing(segments[2]);
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        requireOwner(listing.sellerId, context);
        if (listing.isSample) throw validationError('시연용 매물은 실매물로 확인할 수 없습니다.');
        if (listing.status !== 'ACTIVE' || listing.soldAt) throw invalidState('판매 가능한 활성 매물만 확인할 수 있습니다.');
        if (![body?.ownedBySeller, body?.photosAreOfItem, body?.conditionAccurate, body?.availableForSale].every(value => value === true)) {
          throw validationError('소유·사진·상태·판매 가능 여부를 모두 직접 확인해 주세요.');
        }
        if (!listing.images.some(image => /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(image))) {
          throw validationError('직접 촬영한 기기 사진을 첨부해 주세요.');
        }
        if (!listing.condition || !listing.storageGb || (listing.description || '').trim().length < 10) {
          throw validationError('상태, 용량, 10자 이상의 설명을 입력한 뒤 확인해 주세요.');
        }
        listingCapacity(listing.storageGb);
        const updated = store.transaction(() => {
          const value = store.confirmListingAvailability(listing.id, now());
          store.expirePublicDemands(now());
          store.notifyMatchesForListing(value, now());
          return value;
        });
        send(response, 200, updated); return;
      }

      if (method === 'POST' && segments.join('/') === 'api/purchase-requests') {
        const purchaseRequest = runCommand(store, context, request, body, {
          actionType: 'CREATE_PURCHASE_REQUEST_DRAFT', targetType: 'PurchaseRequest', operation: path,
          targetId: result => result.id,
        }, () => purchaseRequestResponse(store.savePurchaseRequest(normalizePurchaseRequest(body, { userId: context.userId, actorType: context.actorType, now: now(), id: randomUUID() }))));
        send(response, 201, purchaseRequest); return;
      }
      if (method === 'PATCH' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'purchase-requests') {
        const requestId = segments[2];
        const existing = store.getPurchaseRequest(requestId);
        if (!existing) throw notFound('구매 조건을 찾을 수 없습니다.');
        requireOwner(existing.buyerId, context);
        const updated = runCommand(store, context, request, body, {
          actionType: 'UPDATE_PURCHASE_REQUEST_DRAFT', targetType: 'PurchaseRequest', targetId: requestId, operation: path,
        }, () => purchaseRequestResponse(store.savePurchaseRequest(normalizePurchaseRequest(body, { existing, userId: context.userId, actorType: context.actorType, now: now(), id: requestId }))));
        send(response, 200, updated); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'purchase-requests' && segments[3] === 'confirm') {
        const requestId = segments[2];
        const purchaseRequest = store.getPurchaseRequest(requestId);
        if (!purchaseRequest) throw notFound('구매 조건을 찾을 수 없습니다.');
        requireOwner(purchaseRequest.buyerId, context);
        if (purchaseRequest.status !== 'DRAFT') throw invalidState('DRAFT 상태의 구매 조건만 확정할 수 있습니다.');
        if (context.actorType === 'AGENT') {
          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            throw validationError('구매자의 검색 요청과 최신 조건을 전달해 주세요.');
          }
          if (typeof body.expectedUpdatedAt !== 'string' || body.expectedUpdatedAt !== purchaseRequest.updatedAt) {
            throw invalidState('구매 조건이 변경되었거나 최신 초안이 아닙니다. 다시 조회해 사용자에게 확인받으세요.');
          }
          const userSearchRequest = body.userSearchRequest;
          if (typeof userSearchRequest !== 'string' || userSearchRequest.length > 500 ||
              /(?:하지\s*마|하지\s*않|주지\s*마|말아|말고|안\s*해|보류)/.test(userSearchRequest) ||
              !/(찾아\s*(줘|주세요|봐)|검색\s*(해|해줘|해주세요|하자)|매칭\s*(해|해줘)|\bsearch\s+(for|now)\b|\bfind\s+me\b)/i.test(userSearchRequest)) {
            throw validationError('구매자가 대화에서 명시적으로 검색을 요청한 문장을 전달해 주세요.', { field: 'userSearchRequest' });
          }
        }
        const missing = purchaseRequestMissing(purchaseRequest);
        if (missing.length) throw validationError('확정 전에 필수 구매 조건을 입력해 주세요.', { missingFields: missing });
        const confirmed = runCommand(store, context, request, body, {
          actionType: 'CONFIRM_PURCHASE_REQUEST', targetType: 'PurchaseRequest', targetId: requestId, operation: path,
        }, () => purchaseRequestResponse(store.confirmPurchaseRequest(requestId, now())));
        send(response, 200, confirmed); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'purchase-requests' && segments[3] === 'search') {
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => key !== 'requestId')) {
          throw validationError('검색은 저장된 확정 조건만 사용합니다. 조건 변경은 PATCH API를 사용해 주세요.');
        }
        const requestId = segments[2];
        const purchaseRequest = store.getPurchaseRequest(requestId);
        if (!purchaseRequest) throw notFound('구매 조건을 찾을 수 없습니다.');
        requireOwner(purchaseRequest.buyerId, context);
        if (purchaseRequest.status !== 'CONFIRMED') throw invalidState('구매자가 Web 또는 Agent 대화에서 조건을 확정한 뒤 검색할 수 있습니다.');
        const results = runCommand(store, context, request, body, {
          actionType: 'SEARCH_LISTINGS', targetType: 'PurchaseRequest', targetId: requestId, operation: path + url.search,
        }, () => {
          const includeSamples = auth.mode === 'demo' || url.searchParams.get('includeSamples') === 'true';
          const values = matchListings(store.activeListingsForSearch({ includeSamples }), purchaseRequest);
          store.insertSearchResults(values);
          return values;
        });
        if (auth.mode === 'strict' && context.actorType === 'AGENT' && url.searchParams.get('includeExamples') === 'true') {
          // Only enrich the response to an authorized, confirmed search.
          send(response, 200, [...results, ...exampleCandidates(purchaseRequest)]); return;
        }
        send(response, 200, results); return;
      }

      // Step 2: private purchase conditions become public only after explicit human approval.
      if (path.startsWith('/api/public-demands') || path.startsWith('/api/connection-requests') || path.startsWith('/api/notifications') || path.endsWith('/public-demand') || path.endsWith('/public-demands')) {
        store.expirePublicDemands(now());
      }
      if (method === 'GET' && segments.join('/') === 'api/public-demands/mine') {
        send(response, 200, store.listPublicDemandsByBuyer(context.userId)); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'purchase-requests' && segments[3] === 'public-demand') {
        const purchaseRequest = store.getPurchaseRequest(segments[2]);
        if (!purchaseRequest) throw notFound('구매 조건을 찾을 수 없습니다.');
        requireOwner(purchaseRequest.buyerId, context);
        if (purchaseRequest.status !== 'CONFIRMED') throw invalidState('확정된 구매 조건에서만 공개 수요 초안을 만들 수 있습니다.');
        const demand = runCommand(store, context, request, body, {
          actionType: 'CREATE_PUBLIC_DEMAND_DRAFT', targetType: 'PublicDemand', operation: path,
          targetId: result => result.id,
        }, () => {
          if (store.getPublicDemandByRequest(purchaseRequest.id)) throw invalidState('이 구매 조건의 공개 수요 초안이 이미 있습니다.');
          return store.savePublicDemand(demandFromRequest(purchaseRequest, randomUUID(), now()));
        });
        send(response, 201, demand); return;
      }
      if (method === 'GET' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'public-demands') {
        const demand = store.getPublicDemand(segments[2]);
        const relevant = demand?.status === 'ACTIVE' && store.listListingsBySeller(context.userId)
          .some(listing => listing.status === 'ACTIVE' && matchDemand(listing, demand).matchStatus !== 'EXCLUDED');
        if (!demand || (demand.buyerId !== context.userId && !relevant)) throw notFound('공개 수요를 찾을 수 없습니다.');
        send(response, 200, demand.buyerId === context.userId ? demand : publicDemandView(demand)); return;
      }
      if (method === 'PATCH' && segments.length === 3 && segments[0] === 'api' && segments[1] === 'public-demands') {
        const demand = store.getPublicDemand(segments[2]);
        if (!demand) throw notFound('공개 수요를 찾을 수 없습니다.');
        requireOwner(demand.buyerId, context);
        if (['CLOSED', 'EXPIRED'].includes(demand.status)) throw invalidState('종료되거나 만료된 수요는 수정할 수 없습니다.');
        if (demand.status !== 'DRAFT') humanOnly(context, '공개 수요를 수정');
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw validationError('요청 본문은 JSON 객체여야 합니다.');
        const { requestId, ...changes } = body;
        const updated = runCommand(store, context, request, body, {
          actionType: 'UPDATE_PUBLIC_DEMAND', targetType: 'PublicDemand', targetId: demand.id, operation: path,
        }, () => {
          const value = store.savePublicDemand(patchDemand(demand, changes, now()));
          if (value.status === 'ACTIVE') store.notifyMatchesForDemand(value, now());
          return value;
        });
        send(response, 200, updated); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'public-demands') {
        humanOnly(context, '공개 수요 상태를 변경');
        const demand = store.getPublicDemand(segments[2]);
        if (!demand) throw notFound('공개 수요를 찾을 수 없습니다.');
        requireOwner(demand.buyerId, context);
        const action = segments[3];
        const transitions = { publish: ['DRAFT', 'ACTIVE'], pause: ['ACTIVE', 'PAUSED'], resume: ['PAUSED', 'ACTIVE'], close: ['ACTIVE', 'CLOSED'] };
        const transition = transitions[action];
        if (!transition) throw notFound('요청한 API 경로를 찾을 수 없습니다.');
        if (demand.status !== transition[0] && !(action === 'close' && demand.status === 'PAUSED')) {
          throw invalidState('현재 공개 수요 상태에서 허용되지 않는 변경입니다.');
        }
        if (action === 'publish' && store.getPurchaseRequest(demand.purchaseRequestId)?.status !== 'CONFIRMED') {
          throw invalidState('구매 조건을 다시 확정한 뒤 공개해 주세요.');
        }
        if (['publish', 'resume'].includes(action) && demand.expiresAt && Date.parse(demand.expiresAt) < Date.parse(now()) + 86_400_000) {
          throw validationError('공개 종료일을 최소 24시간 뒤로 변경해 주세요.', { field: 'expiresAt' });
        }
        const updated = store.transaction(() => {
          const value = store.savePublicDemand({ ...demand, status: transition[1], updatedAt: now() });
          if (value.status === 'ACTIVE') store.notifyMatchesForDemand(value, now());
          return value;
        });
        send(response, 200, updated); return;
      }
      if (method === 'GET' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'listings' && segments[3] === 'public-demands') {
        const listing = store.getListing(segments[2]);
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        requireOwner(listing.sellerId, context);
        if (!store.isPublicListing(listing)) throw invalidState('판매 정보를 확인한 활성 매물에서만 공개 수요를 탐색할 수 있습니다.');
        send(response, 200, store.matchingDemandsForListing(listing).map(({ demand, match }) => ({
          demand: publicDemandView(demand), ...match,
        }))); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/connection-requests/mine') {
        send(response, 200, store.listConnectionRequests(context.userId).map(value => connectionView(value, context.userId))); return;
      }
      if (segments.length === 4 && segments[0] === 'api' && segments[1] === 'connection-requests' && segments[3] === 'messages' && ['GET', 'POST'].includes(method)) {
        humanOnly(context, '거래 대화를 조회하거나 전송');
        const connection = store.getConnectionRequest(segments[2]);
        if (!connection) throw notFound('연결을 찾을 수 없습니다.');
        if (connection.buyerId !== context.userId && connection.sellerId !== context.userId) throw forbidden('연결 당사자만 대화를 볼 수 있습니다.');
        if (connection.status !== 'ACCEPTED') throw invalidState('구매자가 연결을 수락한 뒤에만 대화할 수 있습니다.');
        const at = now();
        store.purgeOldConnectionMessages(new Date(Date.now() - 30 * 86_400_000).toISOString());
        const view = message => ({ id: message.id, fromMe: message.senderId === context.userId,
          body: message.body, createdAt: message.createdAt });
        if (method === 'GET') { send(response, 200, store.listConnectionMessages(connection.id).map(view)); return; }
        if (Date.parse(connection.updatedAt) < Date.now() - 30 * 86_400_000) {
          throw invalidState('연결 수락 후 30일이 지나 대화가 종료됐습니다.');
        }
        const message = typeof body?.message === 'string' ? body.message.trim().replace(/[\u0000-\u001f\u007f]/g, ' ') : '';
        if (!message || message.length > 500) throw validationError('메시지는 1~500자로 입력해 주세요.', { field: 'message' });
        if (/(?:https?:\/\/|www\.|[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|(?:^|\D)0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)|\b\d{7,}\b)/i.test(message)) {
          throw validationError('전화번호·이메일·외부 링크·계좌번호는 대화에 적을 수 없습니다.', { field: 'message' });
        }
        const minuteAgo = new Date(Date.now() - 60_000).toISOString();
        if (store.countRecentConnectionMessages(connection.id, context.userId, minuteAgo) >= 6) {
          throw new ApiError(429, 'RATE_LIMITED', '1분에 최대 6개 메시지를 보낼 수 있습니다.');
        }
        const saved = store.addConnectionMessage({ id: randomUUID(), connectionId: connection.id,
          senderId: context.userId, body: message, at });
        send(response, 201, view(saved)); return;
      }
      if (method === 'POST' && segments.join('/') === 'api/connection-requests') {
        humanOnly(context, '연결을 요청');
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw validationError('요청 본문이 올바르지 않습니다.');
        const { publicDemandId, listingId } = body;
        const demand = store.getPublicDemand(publicDemandId);
        const listing = store.getListing(listingId);
        if (!demand || demand.status !== 'ACTIVE') throw notFound('활성 공개 수요를 찾을 수 없습니다.');
        if (!listing) throw notFound('매물을 찾을 수 없습니다.');
        requireOwner(listing.sellerId, context);
        if (!store.isPublicListing(listing)) throw invalidState('판매 정보를 확인한 활성 매물만 연결 요청에 사용할 수 있습니다.');
        if (demand.buyerId === context.userId) throw invalidState('본인의 수요에는 연결 요청할 수 없습니다.');
        if (matchDemand(listing, demand).matchStatus !== 'MATCH') throw invalidState('조건이 충족된 매물만 연결 요청할 수 있습니다.');
        if (store.getConnectionForPair(demand.id, listing.id)) throw invalidState('이미 연결 요청한 매물과 수요입니다.');
        const connection = store.transaction(() => {
          const value = store.createConnectionRequest({ id: randomUUID(), demand, listing, now: now() });
          store.addNotification({ userId: demand.buyerId, type: 'CONNECTION_REQUEST', publicDemandId: demand.id,
            listingId: listing.id, connectionRequestId: value.id, now: now() });
          return value;
        });
        send(response, 201, connectionView(connection, context.userId)); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'connection-requests') {
        humanOnly(context, '연결 요청을 처리');
        const connection = store.getConnectionRequest(segments[2]);
        if (!connection) throw notFound('연결 요청을 찾을 수 없습니다.');
        requireOwner(connection.buyerId, context);
        if (connection.status !== 'PENDING') throw invalidState('대기 중인 연결 요청만 처리할 수 있습니다.');
        if (!['accept', 'decline'].includes(segments[3])) throw notFound('요청한 API 경로를 찾을 수 없습니다.');
        const status = segments[3] === 'accept' ? 'ACCEPTED' : 'DECLINED';
        const updated = store.transaction(() => {
          const value = store.updateConnectionRequest(connection.id, status, now());
          store.addNotification({ userId: connection.sellerId, type: status === 'ACCEPTED' ? 'CONNECTION_ACCEPTED' : 'CONNECTION_DECLINED',
            publicDemandId: connection.publicDemandId, listingId: connection.listingId,
            connectionRequestId: connection.id, now: now() });
          return value;
        });
        send(response, 200, updated); return;
      }
      if (method === 'GET' && segments.join('/') === 'api/notifications/mine') {
        send(response, 200, store.listNotifications(context.userId)); return;
      }
      if (method === 'POST' && segments.length === 4 && segments[0] === 'api' && segments[1] === 'notifications' && segments[3] === 'read') {
        const updated = store.markNotificationRead(segments[2], context.userId, now());
        if (!updated) throw notFound('알림을 찾을 수 없습니다.');
        send(response, 200, updated); return;
      }

      throw notFound('요청한 API 경로를 찾을 수 없습니다.');
    } catch (error) {
      if (context?.actorType === 'AGENT' && !context.auditRecorded && ['POST', 'PATCH'].includes(request.method) && requestPath.startsWith('/api/')) {
        const [actionType, targetType] = failedActionFor(requestPath);
        const segments = requestPath.split('/').filter(Boolean);
        const targetId = ['listing-drafts', 'purchase-requests', 'listings'].includes(segments[1]) ? segments[2] : null;
        try {
          store.recordAgentAction({ id: randomUUID(), userId: context.userId, actionType, targetType,
            targetId: uuidPattern.test(targetId || '') ? targetId : null, status: 'FAILED',
            requestId: requestIdFrom(request, body), createdAt: now() });
        } catch { /* Keep the original API error if audit persistence itself fails. */ }
      }
      const apiError = error instanceof ApiError ? error : new ApiError(500, 'INTERNAL_ERROR', '요청을 처리하지 못했습니다.');
      send(response, apiError.status, {
        code: apiError.code,
        message: apiError.message,
        ...(apiError.details ? { details: apiError.details } : {}),
      });
    }
  });
  server.store = store;
  return server;
}
