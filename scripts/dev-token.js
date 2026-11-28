#!/usr/bin/env node
'use strict';

/**
 * DEVELOPMENT ONLY. Makes a login token signed with JWT_SECRET from the root .env,
 * so you can test protected endpoints before Identity's login works.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const values = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return values;
}

const role = (process.argv[2] || 'PASSENGER').toUpperCase();
if (!['PASSENGER', 'ADMIN'].includes(role)) {
  console.error('Usage: node scripts/dev-token.js PASSENGER|ADMIN [userId]');
  process.exit(1);
}
const userId = process.argv[3] || crypto.randomUUID();

const env = readEnvFile(path.join(__dirname, '..', '.env'));
const secret = process.env.JWT_SECRET || env.JWT_SECRET;
if (!secret) {
  console.error('JWT_SECRET not found. Run "cp .env.example .env" in the repo root first.');
  process.exit(1);
}

const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const now = Math.floor(Date.now() / 1000);
const header = base64url({ alg: 'HS256', typ: 'JWT' });
const payload = base64url({ sub: userId, role, iat: now, exp: now + 8 * 60 * 60 });
const signature = crypto.createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');

console.log(`${header}.${payload}.${signature}`);
