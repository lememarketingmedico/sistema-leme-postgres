import test from 'node:test';
import assert from 'node:assert/strict';
import { explainGoogleError as explain } from './google-errors.js';

const perf = 'https://businessprofileperformance.googleapis.com/v1/locations/1:x';
test('Google: cada recusa vira uma orientação diferente', () => {
  const cases = [
    ['expired', { status: 400, body: { error: 'invalid_grant', error_description: 'Bad Request' } }],
    ['client', { status: 401, body: { error: 'invalid_client', error_description: 'The provided client secret is invalid.' } }],
    ['api_disabled', { url: perf, status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'Business Profile Performance API has not been used in project 123456789 before or it is disabled.', details: [{ reason: 'SERVICE_DISABLED', metadata: { service: 'businessprofileperformance.googleapis.com' } }] } } }],
    ['scope', { url: perf, status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'Request had insufficient authentication scopes.' } } }],
    ['quota_zero', { url: perf, status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded', details: [{ reason: 'RATE_LIMIT_EXCEEDED', metadata: { quota_limit_value: '0' } }] } } }],
    ['quota', { url: perf, status: 429, body: { error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded', details: [{ reason: 'RATE_LIMIT_EXCEEDED', metadata: { quota_limit_value: '300' } }] } } }],
    ['forbidden', { url: perf, status: 403, body: { error: { status: 'PERMISSION_DENIED', message: 'The caller does not have permission' } } }],
    ['not_found', { url: perf, status: 404, body: { error: { status: 'NOT_FOUND', message: 'Requested entity was not found.' } } }],
    ['other', { url: perf, status: 400, body: { error: { status: 'INVALID_ARGUMENT', message: 'Request contains an invalid argument.' } } }],
    ['google_down', { url: perf, status: 503, body: {} }]
  ];
  for (const [kind, input] of cases) assert.equal(explain(input).kind, kind, kind);
});
test('Google: diz qual API e qual projeto, e mantém o texto original', () => {
  const { message } = explain({ url: perf, status: 403, body: { error: { message: 'Business Profile Performance API has not been used in project 123456789 before or it is disabled.' } } });
  assert.match(message, /Business Profile Performance API está desativada/); assert.match(message, /projeto 123456789/); assert.match(message, /\(403\)/);
});
