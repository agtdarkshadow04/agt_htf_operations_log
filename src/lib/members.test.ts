import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MEMBER_ROLES, isMemberRole, roleAtLeast } from './api';
import { displayNameError, iamCredentialError, memberUsernameError, newPasswordError, normalizeMemberUsername } from './validation';

describe('member roles and rules (#6, MEM-1, MEM-3, IAM-6)', () => {
  it('orders the roles Traveller < Archivist < Manager (#44)', () => {
    assert.deepEqual([...MEMBER_ROLES], ['Traveller', 'Archivist', 'Manager']);
    assert.equal(roleAtLeast('Manager', 'Archivist'), true);
    assert.equal(roleAtLeast('Archivist', 'Manager'), false);
    assert.equal(isMemberRole('Manager'), true);
    assert.equal(roleAtLeast('Archivist', 'Traveller'), true);
    assert.equal(roleAtLeast('Archivist', 'Archivist'), true);
    assert.equal(roleAtLeast('Traveller', 'Archivist'), false);
    assert.equal(isMemberRole('Admin'), false);
  });

  it('checks local usernames after trimming and lowercasing', () => {
    assert.equal(normalizeMemberUsername('  Igor.Gravemind '), 'igor.gravemind');
    assert.equal(memberUsernameError(' Valid_Name-1.x '), null);
    assert.equal(memberUsernameError('ab')?.code, 'too_short');
    assert.equal(memberUsernameError('a'.repeat(65))?.code, 'too_long');
    assert.equal(memberUsernameError('has space')?.code, 'invalid_format');
    assert.equal(memberUsernameError('')?.code, 'required');
  });

  it('checks passwords and Traveller names', () => {
    assert.equal(newPasswordError('x'.repeat(11))?.code, 'too_short');
    assert.equal(newPasswordError('x'.repeat(12)), null);
    assert.equal(newPasswordError('x'.repeat(1025))?.code, 'too_long');
    assert.equal(displayNameError(' AGTDarkShadow04 '), null);
    assert.equal(displayNameError('=cmd')?.code, 'starts_with_equals');
    assert.equal(displayNameError('x'.repeat(101))?.code, 'too_long');
  });

  it('accepts any AGT credential of 1–42 code points without control characters, untrimmed', () => {
    assert.equal(iamCredentialError(' q"uo,te+s\\ok ', 'password'), null);
    assert.equal(iamCredentialError('🚀'.repeat(42), 'travellerName'), null);
    assert.equal(iamCredentialError('🚀'.repeat(43), 'travellerName')?.code, 'too_long');
    assert.equal(iamCredentialError('a\rb', 'travellerName')?.code, 'invalid_format');
    assert.equal(iamCredentialError('', 'password')?.code, 'required');
  });
});
