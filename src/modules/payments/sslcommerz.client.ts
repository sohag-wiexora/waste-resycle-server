import { env } from '../../config/env.js';
import { serviceUnavailable } from '../../common/errors/AppError.js';

/**
 * Official SSLCommerz API client (v4 session API + validator server API).
 *
 * Sandbox host:  https://sandbox.sslcommerz.com
 * Live host:     https://securepay.sslcommerz.com
 * Session init:  POST {host}/gwprocess/v4/api.php
 * Validation:    GET  {host}/validator/api/validationserverAPI.php
 *
 * The client is exported as a mutable object so automated tests can stub
 * `initSession` / `validateTransaction` without contacting SSLCommerz.
 */

export interface SslcommerzInitParams {
  transactionId: string;
  amount: string; // decimal string, e.g. "120.50"
  currency: string;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  city: string;
  productName: string;
}

export interface SslcommerzInitResult {
  gatewayPageUrl: string;
  sessionKey?: string;
}

export interface SslcommerzValidationResult {
  validationStatus: string;
  transactionId?: string;
  validationId?: string;
  amount?: string;
  currency?: string;
  storeId?: string;
  sessionKey?: string;
  bankTransactionId?: string;
  cardType?: string;
  riskLevel?: string;
}

function gatewayHost(): string {
  return env.SSLCOMMERZ_IS_LIVE ? 'https://securepay.sslcommerz.com' : 'https://sandbox.sslcommerz.com';
}

function requireCredentials(): { storeId: string; storePassword: string } {
  if (!env.sslcommerzEnabled || !env.SSLCOMMERZ_STORE_ID || !env.SSLCOMMERZ_STORE_PASSWORD) {
    throw serviceUnavailable('Payment gateway is not configured on the server');
  }
  return { storeId: env.SSLCOMMERZ_STORE_ID, storePassword: env.SSLCOMMERZ_STORE_PASSWORD };
}

async function parseJsonResponse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`SSLCommerz returned a non-JSON response (HTTP ${res.status})`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`SSLCommerz returned an unexpected response (HTTP ${res.status})`);
  }
  return parsed as Record<string, unknown>;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export const sslcommerzClient = {
  isConfigured(): boolean {
    return env.sslcommerzEnabled;
  },

  gatewayHost,

  async initSession(params: SslcommerzInitParams): Promise<SslcommerzInitResult> {
    const { storeId, storePassword } = requireCredentials();
    const form = new URLSearchParams({
      store_id: storeId,
      store_passwd: storePassword,
      total_amount: params.amount,
      currency: params.currency,
      tran_id: params.transactionId,
      success_url: params.successUrl,
      fail_url: params.failUrl,
      cancel_url: params.cancelUrl,
      ipn_url: params.ipnUrl,
      cus_name: params.customerName,
      cus_email: params.customerEmail,
      cus_phone: params.customerPhone,
      cus_add1: params.address,
      cus_city: params.city,
      cus_country: 'Bangladesh',
      shipping_method: 'NO',
      product_name: params.productName,
      product_category: 'Waste Collection',
      product_profile: 'general',
      num_of_item: '1',
    });

    const res = await fetch(`${gatewayHost()}/gwprocess/v4/api.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: form.toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      throw new Error(`SSLCommerz session API returned HTTP ${res.status}`);
    }
    const data = await parseJsonResponse(res);
    const status = asString(data.status);
    const gatewayPageUrl = asString(data.GatewayPageURL);
    if (status !== 'SUCCESS' || !gatewayPageUrl || !/^https?:\/\//i.test(gatewayPageUrl)) {
      const reason = asString(data.failedreason) ?? 'Session creation was not successful';
      throw new Error(`SSLCommerz session creation failed: ${reason}`);
    }
    return {
      gatewayPageUrl,
      sessionKey: asString(data.sessionkey),
    };
  },

  async validateTransaction(validationId: string): Promise<SslcommerzValidationResult> {
    const { storeId, storePassword } = requireCredentials();
    if (!validationId) throw new Error('validationId is required');
    const query = new URLSearchParams({
      val_id: validationId,
      store_id: storeId,
      store_passwd: storePassword,
      format: 'json',
    });
    const res = await fetch(
      `${gatewayHost()}/validator/api/validationserverAPI.php?${query.toString()}`,
      {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      throw new Error(`SSLCommerz validation API returned HTTP ${res.status}`);
    }
    const data = await parseJsonResponse(res);
    return {
      validationStatus: asString(data.status) ?? '',
      transactionId: asString(data.tran_id),
      validationId: asString(data.val_id) ?? validationId,
      amount: asString(data.amount),
      currency: asString(data.currency),
      storeId: asString(data.store_id),
      sessionKey: asString(data.sessionkey),
      bankTransactionId: asString(data.bank_tran_id),
      cardType: asString(data.card_type),
      riskLevel: asString(data.risk_level),
    };
  },
};
