/**
 * Dual-rail monetization helper for ActionLens Pro endpoints:
 *  - x402 HTTP-402 v2 micropayments (Base Sepolia / Base Mainnet USDC)
 *  - Owner-ready Pro API Key + optional Stripe Metered Billing event reporting
 */

export const DEFAULT_FACILITATOR_URL = 'https://x402.org/facilitator';
export const DEFAULT_NETWORK = 'eip155:84532'; // Base Sepolia
export const DEFAULT_USDC_ASSET = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';
export const DEFAULT_PAY_TO = '0x000000000000000000000000000000000000dEaD';
export const PRO_BATCH_PRICE_ATOMIC = '5000'; // $0.005 USDC (6 decimals)

export function encodeBase64Json(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function decodeBase64Json(str) {
  const bin = atob(str.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function buildProBatchChallenge(origin, env = {}) {
  const network = env?.PAYGATE_NETWORK || DEFAULT_NETWORK;
  const asset = env?.PAYGATE_ASSET || DEFAULT_USDC_ASSET;
  const payTo = env?.PAYGATE_PAY_TO || DEFAULT_PAY_TO;
  const payload = {
    x402Version: 2,
    error: 'Payment required',
    resource: {
      url: `${origin}/api/v1/pro/batch-audit`,
      description: 'Batch GitHub Actions security audit (up to 20 workflows + aggregated SARIF 2.1.0)',
      mimeType: 'application/json',
    },
    accepts: [
      {
        scheme: 'exact',
        network,
        amount: PRO_BATCH_PRICE_ATOMIC,
        asset,
        payTo,
        maxTimeoutSeconds: 60,
        extra: { name: 'USDC', version: '2' },
      },
    ],
  };
  return { payload, headerValue: encodeBase64Json(payload) };
}

export function buildWellKnownX402(origin, env = {}) {
  const challenge = buildProBatchChallenge(origin, env);
  return {
    x402Version: 2,
    service: 'actionlens',
    facilitator: env?.PAYGATE_FACILITATOR_URL || DEFAULT_FACILITATOR_URL,
    resources: [
      {
        method: 'POST',
        path: '/api/v1/pro/batch-audit',
        url: `${origin}/api/v1/pro/batch-audit`,
        description: challenge.payload.resource.description,
        accepts: challenge.payload.accepts,
      },
    ],
  };
}

export async function verifyProPayment(request, env = {}, origin, fetchImpl = fetch) {
  const auth = request.headers.get('Authorization') || '';
  if (auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (env?.ACTIONLENS_PRO_API_KEY && token === env.ACTIONLENS_PRO_API_KEY) {
      if (env?.STRIPE_SECRET_KEY && env?.STRIPE_CUSTOMER_ID) {
        const body = `event_name=actionlens_batch_audit&payload[stripe_customer_id]=${encodeURIComponent(env.STRIPE_CUSTOMER_ID)}&payload[value]=1`;
        await fetchImpl('https://api.stripe.com/v1/billing/meter_events', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body,
        }).catch(() => null);
      }
      return { ok: true, rail: 'api-key' };
    }
    return { ok: false, status: 401, error: 'Invalid Pro API key.' };
  }

  const challenge = buildProBatchChallenge(origin, env);
  const sigHeader =
    request.headers.get('PAYMENT-SIGNATURE') || request.headers.get('X-PAYMENT');
  if (!sigHeader) {
    return { ok: false, status: 402, error: 'Payment Required', challenge };
  }

  let paymentPayload;
  try {
    paymentPayload = decodeBase64Json(sigHeader);
  } catch {
    return { ok: false, status: 402, error: 'Malformed PAYMENT-SIGNATURE header.', challenge };
  }

  const facilitatorUrl = (env?.PAYGATE_FACILITATOR_URL || DEFAULT_FACILITATOR_URL).replace(/\/+$/, '');
  const requirements = challenge.payload.accepts[0];
  try {
    const vRes = await fetchImpl(`${facilitatorUrl}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        x402Version: paymentPayload.x402Version || 2,
        paymentPayload,
        paymentRequirements: requirements,
      }),
    });
    const vData = await vRes.json().catch(() => ({}));
    if (!vRes.ok || !vData.isValid) {
      return {
        ok: false,
        status: 402,
        error: vData.invalidReason || 'x402 payment verification failed.',
        challenge,
      };
    }

    const sRes = await fetchImpl(`${facilitatorUrl}/settle`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        x402Version: paymentPayload.x402Version || 2,
        paymentPayload,
        paymentRequirements: requirements,
      }),
    });
    const sData = await sRes.json().catch(() => ({}));
    if (!sRes.ok || !sData.success) {
      return {
        ok: false,
        status: 402,
        error: sData.errorReason || 'x402 payment settlement failed.',
        challenge,
      };
    }
    return {
      ok: true,
      rail: 'x402',
      payer: vData.payer || null,
      responseHeader: encodeBase64Json(sData),
    };
  } catch {
    return { ok: false, status: 502, error: 'x402 facilitator unreachable.' };
  }
}
