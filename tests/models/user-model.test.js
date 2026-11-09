import assert from 'node:assert/strict';
import test from 'node:test';

process.env.NODE_ENV = 'test';

const { default: User } = await import('../../src/models/user-model.js');

test('User hashes a password before save and compares it securely', async () => {
  const user = new User({
    name: 'Test User',
    email: 'hash-test@example.test',
    password: 'SecurePass123!',
  });

  await User.schema.s.hooks.execPre('save', user);

  assert.notEqual(user.password, 'SecurePass123!');
  assert.equal(await user.comparePassword('SecurePass123!'), true);
  assert.equal(await user.comparePassword('WrongPass123!'), false);
});
