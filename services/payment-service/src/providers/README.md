# providers/ (payment-service only)

The payment provider adapter. The rest of the service uses only `index.js`, which picks the provider from `config.paymentProvider`.

| File to create | Used when | What it does |
|---|---|---|
| `index.js` | Always | Exports the provider chosen by `PAYMENT_PROVIDER` |
| `mock.provider.js` | `PAYMENT_PROVIDER=mock` | Local and demo payments. Always labelled `MOCK`, and the QR string starts with `MOCK-KHQR`. |
| `bakong.provider.js` | `PAYMENT_PROVIDER=bakong` | Real Bakong: KHQR SDK plus the Open API "check transaction by MD5" call |

Both providers must export the same interface (contract `04_Payment_Service.md`, "Adapter"):

```text
name: 'MOCK' | 'BAKONG'
createQr({ amount, currency, billNumber, expiresAt }) -> { qrString, md5 }
checkStatus(md5) -> { result: 'PAID' | 'NOT_FOUND' | 'FAILED', amount, currency, transactionHash, paidAt }
```

Official Bakong documents (National Bank of Cambodia):
- [Bakong / KHQR documentation](https://bakong.nbc.gov.kh/en/)
- [QR Payment Integration guide (PDF)](https://bakong.nbc.gov.kh/en/download/QR%20Payment%20Integration.pdf)
- [Open API, SIT (testing)](https://sit-api-bakong.nbc.org.kh/) · [Open API, production](https://api-bakong.nbc.org.kh/)
