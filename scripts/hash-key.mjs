#!/usr/bin/env node
import crypto from 'node:crypto';

const authSalt = process.env.AUTH_SALT;
const key = process.argv[2];

if (!authSalt || authSalt.length < 16) {
  console.error('Error: AUTH_SALT environment variable must be at least 16 characters');
  process.exit(1);
}

if (!key || typeof key !== 'string' || key.length < 16) {
  console.error('Error: access key argument must be at least 16 characters');
  process.exit(1);
}

const hash = crypto.createHash('sha256').update(authSalt + key).digest('hex');
console.log(hash);
