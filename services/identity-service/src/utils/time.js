'use strict';

// UTC format
function toIsoUtc(value) {
  return new Date(value).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

module.exports = { toIsoUtc };
