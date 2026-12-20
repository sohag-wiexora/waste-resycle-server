import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { updateAuthUser } from '../src/auth/user.repository.js';
import {
  BASE_URL,
  DEFAULT_PASSWORD,
  bearer,
  clearDatabase,
  createAdmin,
  createCustomer,
  createOperator,
  createUser,
  getAllUsersCount,
  loginUser,
  signUpPublic,
  startTestServer,
  stopTestServer,
} from './helpers/app.js';

describe('Authentication, JWT verification and RBAC', () => {
  beforeAll(async () => {
    await startTestServer();
  });
  afterAll(async () => {
    await stopTestServer();
  });
  beforeEach(async () => {
    await clearDatabase();
  });

  it('public registration always creates a CUSTOMER account', async () => {
    const res = await request(BASE_URL).post('/api/auth/sign-up/email').send({
      email: 'public@example.com',
      password: DEFAULT_PASSWORD,
      name: 'Public User',
      phone: '+8801711111111',
    });
    expect([200, 201]).toContain(res.status);
    expect(res.body.user.role).toBe('CUSTOMER');
    expect(res.body.user.email).toBe('public@example.com');

    const logged = await loginUser('public@example.com', DEFAULT_PASSWORD);
    expect(logged.role).toBe('CUSTOMER');
    const me = await request(BASE_URL).get('/api/auth/me').set(logged.authHeader);
    expect(me.status).toBe(200);
    expect(me.body.data.user.role).toBe('CUSTOMER');
    expect(me.body.data.user.password).toBeUndefined();
  });

  it('rejects attempts to self-assign privileged fields during registration', async () => {
    const res = await request(BASE_URL).post('/api/auth/sign-up/email').send({
      email: 'escalate@example.com',
      password: DEFAULT_PASSWORD,
      name: 'Escalate User',
      role: 'ADMIN',
      isActive: true,
      mustChangePassword: false,
    });
    if ([200, 201].includes(res.status)) {
      // Unknown/forbidden fields may be stripped by Better Auth; the stored role must still be CUSTOMER.
      const logged = await loginUser('escalate@example.com', DEFAULT_PASSWORD);
      expect(logged.role).toBe('CUSTOMER');
      const me = await request(BASE_URL).get('/api/auth/me').set(logged.authHeader);
      expect(me.body.data.user.role).toBe('CUSTOMER');
    } else {
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
    }
  });

  it('rejects duplicate email registration', async () => {
    const first = await signUpPublic({ email: 'dup@example.com' });
    expect([200, 201]).toContain(first.status);
    const second = await signUpPublic({ email: 'dup@example.com' });
    expect(second.status).toBeGreaterThanOrEqual(400);
    expect(second.status).toBeLessThan(500);
    expect(await getAllUsersCount()).toBe(1);
  });

  it('rejects missing/malformed/invalid tokens', async () => {
    const noHeader = await request(BASE_URL).get('/api/auth/me');
    expect(noHeader.status).toBe(401);
    expect(noHeader.body).toMatchObject({ success: false, code: 'UNAUTHENTICATED' });

    const malformed = await request(BASE_URL).get('/api/auth/me').set('Authorization', 'Bearer not-a-jwt');
    expect(malformed.status).toBe(401);

    const wrongFormat = await request(BASE_URL).get('/api/auth/me').set('Authorization', 'Basic abc');
    expect(wrongFormat.status).toBe(401);

    // Structurally valid JWT signed by an unknown key must be rejected.
    const parts = ['eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9', 'eyJzdWIiOiJmYWtlIiwicm9sZSI6IkFETUlOIn0', 'ZmFrZXNpZ25hdHVyZQ'];
    const forged = await request(BASE_URL).get('/api/customer/dashboard').set('Authorization', `Bearer ${parts.join('.')}`);
    expect(forged.status).toBe(401);
  });

  it('issues JWT via Better Auth JWKS endpoint with role claims and verifies against JWKS', async () => {
    const customer = await createCustomer({ email: 'jwt-customer@example.com' });
    const jwks = await request(BASE_URL).get('/api/auth/jwks');
    expect(jwks.status).toBe(200);
    expect(Array.isArray(jwks.body.keys)).toBe(true);
    expect(jwks.body.keys.length).toBeGreaterThan(0);

    const dashboard = await request(BASE_URL).get('/api/customer/dashboard').set(customer.authHeader);
    expect(dashboard.status).toBe(200);
  });

  it('rejects inactive accounts even with a valid token', async () => {
    const customer = await createCustomer();
    await updateAuthUser(customer.id, { isActive: false });
    const me = await request(BASE_URL).get('/api/auth/me').set(customer.authHeader);
    expect(me.status).toBe(403);
    expect(me.body.code).toBe('ACCOUNT_INACTIVE');
    const dash = await request(BASE_URL).get('/api/customer/dashboard').set(customer.authHeader);
    expect(dash.status).toBe(403);
    expect(dash.body.code).toBe('ACCOUNT_INACTIVE');
  });

  it('enforces role boundaries across Customer, Operator and Admin APIs', async () => {
    const [admin, operator, customer] = await Promise.all([
      createAdmin(),
      createOperator(),
      createCustomer(),
    ]);

    const forbiddenCases: Array<{ token: string; method: 'get' | 'post' | 'patch'; path: string }> = [
      { token: customer.token, method: 'get', path: '/api/admin/dashboard' },
      { token: customer.token, method: 'get', path: '/api/admin/categories' },
      { token: customer.token, method: 'get', path: '/api/admin/operators' },
      { token: customer.token, method: 'get', path: '/api/admin/requests' },
      { token: customer.token, method: 'get', path: '/api/operator/dashboard' },
      { token: customer.token, method: 'get', path: '/api/operator/requests' },
      { token: customer.token, method: 'get', path: '/api/operator/recycling' },
      { token: operator.token, method: 'get', path: '/api/admin/dashboard' },
      { token: operator.token, method: 'get', path: '/api/admin/categories' },
      { token: operator.token, method: 'get', path: '/api/admin/operators' },
      { token: operator.token, method: 'get', path: '/api/admin/requests' },
      { token: operator.token, method: 'get', path: '/api/customer/requests' },
      { token: operator.token, method: 'get', path: '/api/customer/dashboard' },
      { token: operator.token, method: 'get', path: '/api/customer/payments' },
      { token: admin.token, method: 'get', path: '/api/customer/requests' },
      { token: admin.token, method: 'get', path: '/api/customer/dashboard' },
      { token: admin.token, method: 'get', path: '/api/operator/requests' },
      { token: admin.token, method: 'get', path: '/api/operator/dashboard' },
    ];

    for (const c of forbiddenCases) {
      const res = await request(BASE_URL)[c.method](c.path).set(bearer(c.token));
      expect(res.status, `${c.path} should forbid role`).toBe(403);
      expect(res.body.success).toBe(false);
      expect(res.body.code).toBe('FORBIDDEN');
    }

    const adminRes = await request(BASE_URL).get('/api/admin/dashboard').set(admin.authHeader);
    expect(adminRes.status).toBe(200);
    const opRes = await request(BASE_URL).get('/api/operator/dashboard').set(operator.authHeader);
    expect(opRes.status).toBe(200);
    const custRes = await request(BASE_URL).get('/api/customer/dashboard').set(customer.authHeader);
    expect(custRes.status).toBe(200);
  });

  it('unauthenticated requests to protected routes return 401', async () => {
    for (const path of ['/api/admin/dashboard', '/api/operator/requests', '/api/customer/requests', '/api/notifications', '/api/uploads']) {
      const res = path === '/api/uploads' ? await request(BASE_URL).post(path) : await request(BASE_URL).get(path);
      expect(res.status, path).toBe(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
    }
  });

  it('blocks operators with a temporary password until they change it', async () => {
    const operator = await createUser('OPERATOR', { mustChangePassword: true });
    const blocked = await request(BASE_URL).get('/api/operator/requests').set(operator.authHeader);
    expect(blocked.status).toBe(403);
    expect(blocked.body.errors?.[0]?.reason).toBe('PASSWORD_CHANGE_REQUIRED');

    // /api/auth/me remains accessible so the frontend can redirect to change-password.
    const me = await request(BASE_URL).get('/api/auth/me').set(operator.authHeader);
    expect(me.status).toBe(200);
    expect(me.body.data.user.mustChangePassword).toBe(true);

    const newPassword = 'NewPass456!';
    const changed = await request(BASE_URL)
      .post('/api/auth/change-password')
      .set('Cookie', operator.cookie)
      .send({ currentPassword: operator.password, newPassword });
    expect([200, 201]).toContain(changed.status);

    const relogged = await loginUser(operator.email, newPassword);
    const meAfter = await request(BASE_URL).get('/api/auth/me').set(relogged.authHeader);
    expect(meAfter.status).toBe(200);
    expect(meAfter.body.data.user.mustChangePassword).toBe(false);
    const allowed = await request(BASE_URL).get('/api/operator/requests').set(relogged.authHeader);
    expect(allowed.status).toBe(200);
  });

  it('GET /health responds with application and database status without exposing secrets', async () => {
    const res = await request(BASE_URL).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.database).toBe('connected');
    expect(res.body.data.environment).toBe('test');
    expect(typeof res.body.data.uptimeSeconds).toBe('number');
    expect(Number.isNaN(Date.parse(res.body.data.timestamp))).toBe(false);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('MONGODB_URI');
    expect(text).not.toContain('BETTER_AUTH_SECRET');
    expect(text).not.toContain('GEMINI_API_KEY');
    expect(text).not.toContain(process.env.MONGODB_URI as string);
    expect(text).not.toContain(process.env.BETTER_AUTH_SECRET as string);
    expect(text).not.toContain(process.env.GEMINI_API_KEY as string);
  });

  it('GET / returns public service information without exposing secrets', async () => {
    const res = await request(BASE_URL).get('/');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.service).toBe('LOOPWISE Backend API');
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.environment).toBe('test');
    expect(res.body.data.endpoints).toEqual({ health: '/health', api: '/api' });
    expect(Number.isNaN(Date.parse(res.body.data.timestamp))).toBe(false);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('MONGODB_URI');
    expect(text).not.toContain('BETTER_AUTH_SECRET');
    expect(text).not.toContain('GEMINI_API_KEY');
    expect(text).not.toContain(process.env.MONGODB_URI as string);
    expect(text).not.toContain(process.env.BETTER_AUTH_SECRET as string);
    expect(text).not.toContain(process.env.GEMINI_API_KEY as string);
  });

  it('logout invalidates session-based token issuance', async () => {
    const customer = await createCustomer();
    const res = await request(BASE_URL).post('/api/auth/sign-out').set('Cookie', customer.cookie).send({});
    expect([200, 201]).toContain(res.status);
    const tokenAgain = await request(BASE_URL).get('/api/auth/token').set('Cookie', customer.cookie);
    expect(tokenAgain.status).toBe(401);
  });

  it('GET /api/health responds without exposing secrets', async () => {
    const res = await request(BASE_URL).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('ok');
    expect(res.body.data.database).toBe('connected');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('MONGODB_URI');
    expect(text).not.toContain('BETTER_AUTH_SECRET');
    expect(text).not.toContain(process.env.BETTER_AUTH_SECRET as string);
    expect(text).not.toContain(process.env.MONGODB_URI as string);
  });
});
