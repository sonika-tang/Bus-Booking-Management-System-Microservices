'use strict';
// The rest of the service uses only this file. PAYMENT_PROVIDER is validated in config/index.js.

const config = require('../config');

module.exports = config.paymentProvider === 'bakong' ? require('./bakong.provider') : require('./mock.provider');
